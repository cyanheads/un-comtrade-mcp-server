/**
 * @fileoverview Tests for goods reporter rankings.
 * @module tests/tools/get-top-reporters.tool.test
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTopReportersTool } from '@/mcp-server/tools/definitions/get-top-reporters.tool.js';
import {
  ComtradeDataService,
  getComtradeDataService,
  initComtradeDataService,
  periodFailureError,
} from '@/services/comtrade-data/comtrade-data-service.js';
import { initComtradeMetaService } from '@/services/comtrade-meta/comtrade-meta-service.js';
import {
  getComtradeReferenceService,
  initComtradeReferenceService,
} from '@/services/comtrade-reference/comtrade-reference-service.js';
import type { CountryEntry } from '@/services/comtrade-reference/types.js';
import { runToolContract } from '../run-tool-contract.js';

const META_FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'comtrade-meta');
const PREVIEW_FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'comtrade-preview');
const readMetaFixture = (name: string) => readFileSync(join(META_FIXTURES, name), 'utf8');
const readPreviewFixture = (name: string) => readFileSync(join(PREVIEW_FIXTURES, name), 'utf8');

const settings = vi.hoisted(() => ({
  apiBaseUrl: 'https://comtradeapi.un.org',
  subscriptionKey: '',
}));
vi.mock('@/config/server-config.js', () => ({ getServerConfig: () => settings }));

const config = {} as Parameters<typeof initComtradeDataService>[0];
const storage = {} as Parameters<typeof initComtradeDataService>[1];
const args = { flow_code: 'X', period: '2023', cmd_code: '1201' };
const areas: CountryEntry[] = [
  { id: 0, name: 'World', isGroup: true, validAsReporter: false },
  { id: 76, name: 'Brazil', isGroup: false, validAsReporter: true },
  { id: 97, name: 'European Union', isGroup: true, validAsReporter: true },
  { id: 158, name: 'Taiwan, Province of China', isGroup: false, validAsReporter: false },
  { id: 490, name: 'Other Asia, nes', isGroup: true, validAsReporter: true },
  { id: 600, name: 'Paraguay', isGroup: false, validAsReporter: true },
  { id: 842, name: 'USA', isGroup: false, validAsReporter: true },
  { id: 975, name: 'ASEAN', isGroup: true, validAsReporter: true },
];

function aggregate(reporterCode: number, primaryValue?: number) {
  return {
    reporterCode,
    primaryValue,
    partnerCode: 0,
    period: 2023,
    flowCode: 'X',
    cmdCode: '1201',
    cmdDesc: 'Soya beans',
    classificationCode: 'H6',
    motCode: 0,
    customsCode: 'C00',
    partner2Code: 0,
  };
}

function stubTrade(data: object[]) {
  const fetch = vi.fn().mockImplementation(async () => Response.json({ count: data.length, data }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

beforeEach(() => {
  settings.subscriptionKey = '';
  const reference = initComtradeReferenceService(config, storage);
  vi.spyOn(reference, 'getCountryByCode').mockImplementation((code) =>
    areas.find((area) => area.id === code),
  );
  initComtradeDataService(config, storage);
  initComtradeMetaService(config, storage);
});

afterEach(() => {
  getComtradeDataService().dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps the aggregate per reporter and preserves zero and missing values on explicit World queries', async () => {
  const fetch = stubTrade([aggregate(76, 0), aggregate(490), { ...aggregate(76, 99), motCode: 3 }]);
  const result = await getComtradeDataService().fetchTradeData({
    flowCode: 'X',
    period: '2023',
    partnerCode: 0,
    classificationCode: 'HS',
    cmdCode: '1201',
    freqCode: 'A',
  });
  expect(fetch).toHaveBeenCalledOnce();
  const url = new URL(String(fetch.mock.calls[0]?.[0]));
  expect(url.pathname).toBe('/public/v1/preview/C/A/HS');
  expect(url.searchParams.has('reporterCode')).toBe(false);
  expect(url.searchParams.get('partnerCode')).toBe('0');
  expect(result.records.map((row) => [row.reporterCode, row.primaryValue])).toEqual([
    [76, 0],
    [490, undefined],
  ]);
});

async function runRanking(input: z.input<typeof getTopReportersTool.input> = args) {
  const result = await runToolContract(getTopReportersTool, input);
  expect(result.isError).not.toBe(true);
  return {
    output: getTopReportersTool.output.parse(result.structuredContent),
    text: result.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n'),
  };
}

it('excludes overlapping groups, keeps 490, collapses duplicates, and ranks before limiting', async () => {
  const fetch = stubTrade([
    aggregate(0, 9999),
    aggregate(97, 999),
    aggregate(975, 999),
    aggregate(490, 10),
    aggregate(842, 40),
    aggregate(76, 40),
    aggregate(76, 40),
    aggregate(600, 0),
    { ...aggregate(76, 300), motCode: 3 },
  ]);
  const { output, text } = await runRanking({ ...args, limit: 3 });
  expect(
    fetch.mock.calls.filter(([input]) => String(input).includes('/public/v1/preview/')),
  ).toHaveLength(1);
  expect(output).toMatchObject({
    period: '2023',
    classification: 'HS',
    cmdCode: '1201',
    flowCode: 'X',
    partnerCode: 0,
    totalReporters: 4,
    totalValueUsd: 90,
    truncated: false,
    reporters: [
      {
        reporterCode: 76,
        reporterDesc: 'Brazil',
        primaryValueUsd: 40,
        rank: 1,
        sharePercent: 44.44,
        classificationCode: 'H6',
      },
      {
        reporterCode: 842,
        reporterDesc: 'USA',
        primaryValueUsd: 40,
        rank: 2,
        sharePercent: 44.44,
        classificationCode: 'H6',
      },
      {
        reporterCode: 490,
        reporterDesc: 'Other Asia, nes',
        primaryValueUsd: 10,
        rank: 3,
        sharePercent: 11.11,
        classificationCode: 'H6',
      },
    ],
  });
  expect(text).toContain('2023 | HS 1201 | flowCode: X | partnerCode: 0');
  expect(text).toContain('**Retrieved reporting areas:** 4 | **Upstream truncated:** false');
  expect(text).toContain('**Total value of retrieved reporting areas:** 90 USD');
  expect(text).toContain(
    '**Other Asia, nes** (code 490)\n- Value: 10 USD\n- Rank: 3\n- Share: 11.11%',
  );
  expect(text).toContain(output.coverageNotice);
  expect(text).toContain('Mirror trade is a separate view');
  expect(text).not.toContain('Paraguay');
});

it('withholds ranking when unknown or partner-only identities may affect eligibility', async () => {
  stubTrade([
    aggregate(76, 10),
    aggregate(158, 20),
    { ...aggregate(999, 30), reporterDesc: 'Unlisted area' },
  ]);
  const { output, text } = await runRanking();
  expect(output.totalValueUsd).toBe(60);
  expect(output.reporters).toEqual([
    {
      reporterCode: 999,
      reporterDesc: 'Unlisted area',
      primaryValueUsd: 30,
      classificationCode: 'H6',
      referenceCaveat: 'This code is absent from UN Comtrade reporter and partner reference data.',
    },
    {
      reporterCode: 158,
      reporterDesc: 'Taiwan, Province of China',
      primaryValueUsd: 20,
      classificationCode: 'H6',
      referenceCaveat: 'This code is listed as a partner only in UN Comtrade reference data.',
    },
    { reporterCode: 76, reporterDesc: 'Brazil', primaryValueUsd: 10, classificationCode: 'H6' },
  ]);
  expect(text).toContain('**Unlisted area** (code 999)');
  expect(text).toContain('listed as a partner only');
  expect(text).toContain('Ranks and shares are withheld.');
  expect(text).not.toContain('- Rank:');
});

it('keeps conflicting and missing values unresolved even when a later duplicate agrees with the first', async () => {
  stubTrade([
    aggregate(76, 99),
    aggregate(842),
    aggregate(76, 77),
    aggregate(76, 99),
    aggregate(490, 0),
  ]);
  const { output, text } = await runRanking();
  expect(output.totalValueUsd).toBeUndefined();
  expect(output.reporters).toEqual([
    {
      reporterCode: 490,
      reporterDesc: 'Other Asia, nes',
      primaryValueUsd: 0,
      classificationCode: 'H6',
    },
    { reporterCode: 76, reporterDesc: 'Brazil', classificationCode: 'H6' },
    { reporterCode: 842, reporterDesc: 'USA', classificationCode: 'H6' },
  ]);
  expect(text).toContain('**Other Asia, nes** (code 490)\n- Value: 0 USD');
  expect(text).toContain('missing or conflicting trade values');
  expect(text).not.toContain('99 USD');
  expect(text).not.toContain('Total value');
  expect(text).not.toContain('- Share:');
});

it('preserves a measured total of zero and omits shares', async () => {
  stubTrade([aggregate(76, 0)]);
  const { output, text } = await runRanking({ ...args, limit: 99 });
  expect(output.totalValueUsd).toBe(0);
  expect(output.reporters).toEqual([
    {
      reporterCode: 76,
      reporterDesc: 'Brazil',
      primaryValueUsd: 0,
      rank: 1,
      classificationCode: 'H6',
    },
  ]);
  expect(text).toContain('**Total value of retrieved reporting areas:** 0 USD');
  expect(text).not.toContain('- Share:');
});

it('withholds ranks and shares when raw preview reached its cap before filtering', async () => {
  stubTrade([aggregate(76, 40), ...Array.from({ length: 499 }, () => aggregate(97, 900))]);
  const { output, text } = await runRanking();
  expect(output).toMatchObject({
    totalReporters: 1,
    totalValueUsd: 40,
    truncated: true,
    reporters: [{ reporterCode: 76, primaryValueUsd: 40 }],
  });
  expect(output.reporters[0]).not.toHaveProperty('rank');
  expect(output.reporters[0]).not.toHaveProperty('sharePercent');
  expect(text).toContain('public preview response reached 500 records');
  expect(text).toContain('**Total value of retrieved reporting areas:** 40 USD');
  expect(text).not.toContain('- Rank:');
});

it('serves a monthly bilateral SITC ranking and filters nonmatching trade dimensions', async () => {
  const match = {
    ...aggregate(76, 40),
    partnerCode: 276,
    period: 202301,
    classificationCode: 'S4',
    cmdCode: '071',
    cmdDesc: 'Coffee',
  };
  const fetch = stubTrade([
    match,
    { ...match, reporterCode: 842, period: 202302 },
    { ...match, reporterCode: 842, partnerCode: 0 },
    { ...match, reporterCode: 842, flowCode: 'M' },
    { ...match, reporterCode: 842, cmdCode: '072' },
    { ...match, reporterCode: 842, classificationCode: 'S3' },
  ]);
  const { output, text } = await runRanking({
    flow_code: ' x ',
    period: ' 202301 ',
    classification: 's4',
    cmd_code: '071',
    partner_code: 276,
  });
  expect(fetch).toHaveBeenCalledOnce();
  const url = new URL(String(fetch.mock.calls[0]?.[0]));
  expect(url.pathname).toBe('/public/v1/preview/C/M/S4');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    flowCode: 'X',
    period: '202301',
    partnerCode: '276',
    cmdCode: '071',
  });
  expect(output.reporters).toEqual([
    {
      reporterCode: 76,
      reporterDesc: 'Brazil',
      primaryValueUsd: 40,
      rank: 1,
      sharePercent: 100,
      classificationCode: 'S4',
    },
  ]);
  expect(text).toContain('202301 | S4 071 | flowCode: X | partnerCode: 276');
});

it('accepts explicit revisions returned for an SS as-reported query', async () => {
  const historical = { ...aggregate(76, 40), period: 1985, cmdCode: 'TOTAL' };
  const fetch = stubTrade([
    { ...historical, classificationCode: 'S1' },
    { ...historical, reporterCode: 842, classificationCode: 'S2' },
    { ...historical, reporterCode: 600, classificationCode: 'H0' },
  ]);
  const { output, text } = await runRanking({
    flow_code: 'X',
    period: '1985',
    classification: 'SS',
  });
  expect(new URL(String(fetch.mock.calls[0]?.[0])).pathname).toBe('/public/v1/preview/C/A/SS');
  expect(output.reporters.map(({ reporterCode, rank }) => [reporterCode, rank])).toEqual([
    [76, 1],
    [842, 2],
  ]);
  expect(text).toContain('1985 | SS TOTAL');
  expect(text).toContain('**USA** (code 842)\n- Value: 40 USD\n- Rank: 2\n- Share: 50%');
});

it('retains usable trade values when a row omits classification, with uncertain ranking coverage', async () => {
  stubTrade([{ ...aggregate(76, 40), classificationCode: null }]);
  const { output, text } = await runRanking();
  expect(output.totalValueUsd).toBe(40);
  expect(output.reporters).toEqual([
    { reporterCode: 76, reporterDesc: 'Brazil', primaryValueUsd: 40 },
  ]);
  expect(output.coverageNotice).toContain('lack a classification code');
  expect(text).toContain(output.coverageNotice);
  expect(text).not.toContain('- Rank:');
});

it('returns an empty ranking for no matching classification or period and applies a blank TOTAL default', async () => {
  settings.subscriptionKey = 'fixture-key';
  const fetch = stubTrade([
    { ...aggregate(76, 333), cmdCode: 'TOTAL', classificationCode: 'H5' },
    { ...aggregate(76, 333), cmdCode: 'TOTAL', period: 2022 },
  ]);
  const { output, text } = await runRanking({ ...args, classification: 'H6', cmd_code: '' });
  const url = new URL(String(fetch.mock.calls[0]?.[0]));
  expect(url.pathname).toBe('/data/v1/get/C/A/H6');
  expect(url.searchParams.get('cmdCode')).toBe('TOTAL');
  expect(output).toMatchObject({ reporters: [], totalReporters: 0, truncated: false });
  expect(output.totalValueUsd).toBeUndefined();
  expect(text).toContain(
    'No matching reporting areas were returned. Use comtrade_get_data_availability',
  );
  expect(text).not.toContain('Total value');
});

it('omits partner counterpart hints on non-empty rankings', async () => {
  stubTrade([{ ...aggregate(76, 40), partnerCode: 840 }]);
  const nonEmpty = await runRanking({ ...args, partner_code: 840 });
  expect(nonEmpty.output.totalReporters).toBe(1);
  expect(nonEmpty.output.coverageNotice).not.toContain('Retry with partner_code');
  expect(nonEmpty.text).not.toContain('Retry with partner_code');
});

it('omits partner counterpart hints on truncated empty rankings', async () => {
  stubTrade(Array.from({ length: 500 }, () => ({ ...aggregate(97, 900), partnerCode: 840 })));
  const truncatedEmpty = await runRanking({ ...args, partner_code: 840 });
  expect(truncatedEmpty.output).toMatchObject({
    reporters: [],
    totalReporters: 0,
    truncated: true,
  });
  expect(truncatedEmpty.output.coverageNotice).not.toContain('Retry with partner_code');
  expect(truncatedEmpty.text).not.toContain('Retry with partner_code');
});

it('leads coverageNotice with the partner counterpart hint on untruncated empty rankings', async () => {
  stubTrade([]);
  const lookup = vi.spyOn(getComtradeReferenceService(), 'getReporterStatus').mockReturnValue({
    referenceStatus: 'partner_only',
    name: 'United States of America',
    suggestedReporterCode: 842,
    suggestionBasis: 'iso3',
    suggestedReporterName: 'USA',
  });
  const { output, text } = await runRanking({
    flow_code: 'X',
    period: '2023',
    partner_code: 840,
    cmd_code: '283691',
  });
  expect(lookup).toHaveBeenCalledWith(840, ['2023'], 'partner');
  const hint =
    'Partner 840 (United States of America) shares its ISO-3 identity with 842 (USA). Retry with partner_code 842.';
  expect(output.coverageNotice.startsWith(hint)).toBe(true);
  expect(output.coverageNotice.indexOf(hint)).toBeLessThan(
    output.coverageNotice.indexOf('comtrade_get_data_availability'),
  );
  expect(text).toContain(hint);
});

it('leads coverageNotice with period-validity partner hint for expired partner 356 in 2023', async () => {
  stubTrade([]);
  vi.spyOn(getComtradeReferenceService(), 'getReporterStatus').mockReturnValue({
    referenceStatus: 'reporter',
    name: 'India (...1974)',
    suggestedReporterCode: 699,
    suggestionBasis: 'iso3',
    suggestedReporterName: 'India',
  });
  const { output, text } = await runRanking({ ...args, partner_code: 356 });
  const hint =
    'Partner 356 (India (...1974)) is not valid for the requested period in UN Comtrade reference data; 699 (India) shares its ISO-3 identity. Retry with partner_code 699.';
  expect(output.coverageNotice.startsWith(hint)).toBe(true);
  expect(text).toContain(hint);
});

it.each([
  { cmd_code: 'AG2' },
  { cmd_code: 'AG3', classification: 'S4' },
  { cmd_code: '1201,1202' },
  { cmd_code: '071' },
  { period: '202313' },
  { period: ['2023', '2024'] },
  { flow_code: 'RX' },
  { limit: 0 },
  { partner_code: -1 },
  { reporter_code: 76 },
  { offset: 100 },
])('rejects invalid input before sending a request (%o)', async (invalid) => {
  const fetch = stubTrade([]);
  const result = await runToolContract(getTopReportersTool, {
    ...args,
    ...invalid,
  } as unknown as z.input<typeof getTopReportersTool.input>);
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.InvalidParams },
  });
  expect(result.content.length).toBeGreaterThan(0);
  expect(fetch).not.toHaveBeenCalled();
});

it('reports the authenticated-access constraint for explicit HS editions on both surfaces', async () => {
  const fetch = stubTrade([]);
  const result = await runToolContract(getTopReportersTool, { ...args, classification: 'H6' });
  expect(result.isError).toBe(true);
  const hint =
    'Use classification HS for as-reported data, or configure COMTRADE_SUBSCRIPTION_KEY to request an explicit edition.';
  expect(result.structuredContent).toMatchObject({
    error: { data: { reason: 'keyless_hs_edition_unsupported', recovery: { hint } } },
  });
  expect(JSON.stringify(result.content)).toContain(hint);
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  [400, '{}', 'upstream_validation'],
  [200, '<html>Invalid response</html>', 'invalid_upstream_response'],
] as const)(
  'preserves upstream HTTP %i failure reasons and guidance',
  async (status, body, reason) => {
    const fetch = vi.fn().mockImplementation(async () => new Response(body, { status }));
    vi.stubGlobal('fetch', fetch);
    const result = await runToolContract(getTopReportersTool, args);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason, recovery: { hint: expect.any(String) } } },
    });
    expect(JSON.stringify(result.content)).toContain(reason);
    expect(fetch).toHaveBeenCalledOnce();
  },
);

it.each([
  [429, 'rate_limited', 'Wait 120 seconds, then retry.'],
  [503, 'upstream_unavailable', 'Wait 120 seconds and retry the same call.'],
] as const)(
  'maps HTTP %i and its stated wait through the single-period contract',
  async (status, reason, hint) => {
    const fetch = vi
      .fn()
      .mockImplementation(
        async () => new Response('{}', { status, headers: { 'Retry-After': '120' } }),
      );
    vi.stubGlobal('fetch', fetch);
    const result = await runToolContract(getTopReportersTool, args);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason, recovery: { hint }, retryAfter: 120 } },
    });
    expect(JSON.stringify(result.content)).toContain(hint);
    expect(JSON.stringify(result)).not.toContain('fewer periods');
    expect(fetch).toHaveBeenCalledOnce();
  },
);

it('adapts the shared deadline error to a single period on both surfaces', async () => {
  vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockRejectedValue(
    periodFailureError([{ period: '2023', reason: 'deadline_exceeded' }]),
  );
  const result = await runToolContract(getTopReportersTool, args);
  const hint = 'Retry the ranking in a few seconds after the time budget expires.';
  expect(result.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.Timeout,
      data: { reason: 'deadline_exceeded', recovery: { hint } },
    },
  });
  expect(JSON.stringify(result.content)).toContain(hint);
  expect(JSON.stringify(result)).not.toContain('fewer periods');
});

it('propagates cancellation during a real service request', async () => {
  const controller = new AbortController();
  const started = Promise.withResolvers<void>();
  const fetch = vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
        started.resolve();
      }),
  );
  vi.stubGlobal('fetch', fetch);
  const pending = runToolContract(getTopReportersTool, args, {
    context: { signal: controller.signal },
  });
  await started.promise;
  controller.abort();
  const result = await pending;
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.RequestCancelled },
  });
  expect(JSON.stringify(result.content).toLowerCase()).toMatch(/abort|cancel/);
  expect(fetch).toHaveBeenCalledOnce();
});

it('preserves the final failure after multiple preview attempts', async () => {
  vi.useFakeTimers();
  const fetch = vi.fn().mockImplementation(async () => new Response('{}', { status: 503 }));
  vi.stubGlobal('fetch', fetch);
  const pending = runToolContract(getTopReportersTool, args);
  await vi.runAllTimersAsync();
  const result = await pending;
  const hint = 'Wait a minute and retry the same call.';
  expect(fetch.mock.calls.length).toBeGreaterThan(2);
  expect(result.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'upstream_unavailable', recovery: { hint } },
    },
  });
  expect(JSON.stringify(result.content)).toContain(hint);
});

describe('HS edition coverage and !truncated fold-in (#88)', () => {
  const HS_CATALOG_ROWS: Record<string, { id: string; text: string }[]> = {
    'H0.json': [
      { id: '090111', text: 'Coffee' },
      { id: '010119', text: 'Horses, live' },
      { id: '854140', text: 'Photosensitive semiconductor devices' },
    ],
    'H1.json': [
      { id: '090111', text: 'Coffee' },
      { id: '010119', text: 'Horses, live' },
      { id: '854140', text: 'Photosensitive semiconductor devices' },
    ],
    'H2.json': [
      { id: '090111', text: 'Coffee' },
      { id: '854140', text: 'Photosensitive semiconductor devices' },
    ],
    'H3.json': [
      { id: '090111', text: 'Coffee' },
      { id: '854140', text: 'Photosensitive semiconductor devices' },
    ],
    'H4.json': [
      { id: '090111', text: 'Coffee' },
      { id: '854140', text: 'Photosensitive semiconductor devices' },
    ],
    'H5.json': [
      { id: '090111', text: 'Coffee' },
      { id: '854140', text: 'Photosensitive semiconductor devices' },
    ],
    'H6.json': [
      { id: '090111', text: 'Coffee' },
      { id: '854143', text: 'Photovoltaic cells assembled in modules' },
    ],
  };

  function stubRouted(options: {
    preview: string | object;
    getDA?: string | object | (() => Promise<Response>);
    failCatalog?: string;
    hangCatalog?: boolean;
    onCatalogStart?: () => void;
  }) {
    const calls = { preview: 0, getDA: 0, catalogs: 0, getDAUrls: [] as URL[] };
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input));
      if (
        url.pathname.startsWith('/public/v1/preview/') ||
        url.pathname.startsWith('/data/v1/get/')
      ) {
        calls.preview++;
        return typeof options.preview === 'string'
          ? new Response(options.preview, { headers: { 'content-type': 'application/json' } })
          : Response.json(options.preview);
      }
      if (url.pathname.startsWith('/public/v1/getDA/')) {
        calls.getDA++;
        calls.getDAUrls.push(url);
        if (typeof options.getDA === 'function') return options.getDA();
        if (typeof options.getDA === 'string') {
          return new Response(options.getDA, { headers: { 'content-type': 'application/json' } });
        }
        return Response.json(options.getDA ?? { data: [] });
      }
      if (url.pathname.startsWith('/files/v1/app/reference/')) {
        const file = url.pathname.split('/').at(-1) ?? '';
        if (file === 'QuantityUnits.json') {
          return Response.json({
            results: [
              { qtyCode: 5, qtyAbbr: 'u', qtyDescription: 'Number of items' },
              { qtyCode: 8, qtyAbbr: 'kg', qtyDescription: 'Weight in kilograms' },
            ],
          });
        }
        calls.catalogs++;
        if (options.hangCatalog) {
          options.onCatalogStart?.();
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
              once: true,
            });
          });
        }
        if (options.failCatalog === file) return new Response('not found', { status: 404 });
        const rows = HS_CATALOG_ROWS[file];
        if (rows) return Response.json({ results: rows });
      }
      throw new Error(`Unexpected fetch ${url.pathname}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    return { calls, fetchMock };
  }

  it('excludes all retrieved and aggregate reporters from SITC guidance before limit, retaining 490', async () => {
    const { calls } = stubRouted({
      preview: { count: 2, data: [aggregate(76, 40), aggregate(842, 10)] },
      getDA: {
        data: [97, 975, 490, 842].map((reporterCode) => ({
          reporterCode,
          period: 2023,
          classificationCode: 'S3',
          isOriginalClassification: true,
        })),
      },
    });
    const { output, text } = await runRanking({ ...args, limit: 1 });
    expect(output.coverageNotice).toContain('Other Asia, nes (490)');
    expect(output.coverageNotice).not.toMatch(/USA|European Union|ASEAN/);
    expect(text).toContain('S3 (original)');
    expect(calls.getDA).toBe(5);
  });

  it('does not falsely assert no matching reporting areas when a truncated 500-row slice filters to 0 (!truncated fold-in)', async () => {
    stubRouted({
      preview: {
        count: 500,
        data: Array.from({ length: 500 }, () => aggregate(97, 900)),
      },
    });
    const { output, text } = await runRanking({ ...args, cmd_code: '090111' });
    expect(output).toMatchObject({ reporters: [], totalReporters: 0, truncated: true });
    expect(output.coverageNotice).not.toContain('No matching reporting areas were returned');
    expect(output.coverageNotice).not.toContain('Use comtrade_get_data_availability');
    expect(text).not.toContain('No matching reporting areas were returned');
  });

  it('keeps known HS exclusions when the optional SITC read consumes the remaining deadline', async () => {
    vi.useFakeTimers();
    const { calls } = stubRouted({
      preview: { count: 1, data: [{ ...aggregate(76, 50), cmdCode: '854143' }] },
      getDA: async () => {
        if (calls.getDA === 1) {
          return Response.json({
            data: [{ reporterCode: 490, period: 2023, classificationCode: 'H5' }],
          });
        }
        vi.setSystemTime(Date.now() + 52_000);
        return Response.json({ data: [] });
      },
    });
    const { output, text } = await runRanking({ ...args, cmd_code: '854143' });
    expect(calls.getDAUrls[0]?.pathname).toBe('/public/v1/getDA/C/A/HS');
    expect(calls.getDA).toBeGreaterThan(1);
    expect(output.reportersInOtherEditions).toEqual([
      { classificationCode: 'H5', reporterCodes: [490], reporterDescs: ['Other Asia, nes'] },
    ]);
    expect(text).toContain('490 Other Asia, nes');
  });

  it('keeps independently known HS omissions when a capped ranking cannot infer SITC gaps', async () => {
    const { calls } = stubRouted({
      preview: { count: 500, data: [{ ...aggregate(76, 50), cmdCode: '854143' }] },
      getDA: {
        data: [
          { reporterCode: 490, period: 2023, classificationCode: 'H5' },
          { reporterCode: 368, period: 2023, classificationCode: 'H2' },
        ],
      },
    });
    const { output, text } = await runRanking({ ...args, cmd_code: '854143' });
    expect(output.truncated).toBe(true);
    expect(output.reportersInOtherEditions).toEqual([
      { classificationCode: 'H2', reporterCodes: [368], reporterDescs: [null] },
      { classificationCode: 'H5', reporterCodes: [490], reporterDescs: ['Other Asia, nes'] },
    ]);
    expect(text).toContain('490 Other Asia, nes');
    expect(text).toContain('368');
    expect(text).not.toContain('SITC');
    expect(calls.getDAUrls.map((url) => url.pathname)).toEqual(['/public/v1/getDA/C/A/HS']);
  });

  it('surfaces classificationCode and eligible reportersInOtherEditions for 854143 in 2022 (#88 repro 1)', async () => {
    const { calls } = stubRouted({
      preview: readPreviewFixture('preview-88-top-reporters-2022-854143-x.json'),
      getDA: readMetaFixture('getDA-C-A-HS-2022.json'),
    });
    // Mark all retrieved areas as valid non-group reporters except 0, 97, 975 (and 490 is group-retained).
    vi.spyOn(getComtradeReferenceService(), 'getCountryByCode').mockImplementation((code) => {
      const known = areas.find((a) => a.id === code);
      if (known) return known;
      return { id: code, name: `Area ${code}`, isGroup: false, validAsReporter: true };
    });

    const { output, text } = await runRanking({
      flow_code: 'X',
      period: '2022',
      cmd_code: '854143',
      limit: 5,
    });
    expect(calls.preview).toBe(1);
    expect(calls.getDA).toBe(5);
    expect(calls.getDAUrls[0]?.pathname).toBe('/public/v1/getDA/C/A/HS');
    expect(calls.getDAUrls[0]?.searchParams.get('period')).toBe('2022');
    expect(output.reporters).toHaveLength(5);
    expect(output.reporters.every((r) => r.classificationCode === 'H6')).toBe(true);
    expect(text).toContain('- Classification: H6');

    const other = output.reportersInOtherEditions;
    expect(other).toBeDefined();
    expect(other?.map((g) => g.classificationCode)).toEqual(['H2', 'H3', 'H4', 'H5']);
    const totalOmitted = other?.reduce((sum, g) => sum + g.reporterCodes.length, 0);
    expect(totalOmitted).toBe(54);
    const h5 = other?.find((g) => g.classificationCode === 'H5');
    expect(h5?.reporterCodes).toContain(490);
    for (const group of other ?? []) {
      expect(group.reporterCodes).not.toContain(0);
      expect(group.reporterCodes).not.toContain(97);
      expect(group.reporterCodes).not.toContain(975);
      expect(group.reporterCodes).toEqual([...group.reporterCodes].sort((a, b) => a - b));
      expect(text).toContain(group.classificationCode);
      for (const code of group.reporterCodes) {
        expect(text).toContain(String(code));
      }
    }
    expect(output.coverageNotice).toContain('H6');
    expect(output.coverageNotice).toContain('54');
  });

  it('excludes overlapping groups 97 and 975 while retaining 490 for 854143 in 2021 (#88 repro 2)', async () => {
    const { calls } = stubRouted({
      preview: readPreviewFixture('preview-88-top-reporters-2021-854143-x.json'),
      getDA: readMetaFixture('getDA-C-A-HS-2021.json'),
    });
    vi.spyOn(getComtradeReferenceService(), 'getCountryByCode').mockImplementation((code) => {
      const known = areas.find((a) => a.id === code);
      if (known) return known;
      if (code === 268) return { id: 268, name: 'Georgia', isGroup: false, validAsReporter: true };
      return { id: code, name: `Area ${code}`, isGroup: false, validAsReporter: true };
    });

    const { output, text } = await runRanking({
      flow_code: 'X',
      period: '2021',
      cmd_code: '854143',
    });
    expect(calls.preview).toBe(1);
    expect(calls.getDA).toBe(5);
    expect(output.reporters).toEqual([
      expect.objectContaining({
        reporterCode: 268,
        reporterDesc: 'Georgia',
        rank: 1,
        sharePercent: 100,
        classificationCode: 'H6',
      }),
    ]);
    const other = output.reportersInOtherEditions;
    const allOmitted = other?.flatMap((g) => g.reporterCodes) ?? [];
    expect(allOmitted).toHaveLength(169);
    expect(allOmitted).not.toContain(97);
    expect(allOmitted).not.toContain(975);
    expect(allOmitted).toContain(490);
    expect(output.coverageNotice).toContain('169');
    expect(text).toContain('490');
  });

  it('reports 168 eligible omitted areas on empty 010119 in 2022, replaces availability pointer, and keeps #91 partner hint first (#88 repro 3)', async () => {
    vi.useFakeTimers();
    const runPaged = async (input: z.input<typeof getTopReportersTool.input>) => {
      const pending = runRanking(input);
      await vi.runAllTimersAsync();
      return pending;
    };
    const { calls } = stubRouted({
      preview: readPreviewFixture('preview-88-top-reporters-2022-010119-x.json'),
      getDA: readMetaFixture('getDA-C-A-HS-2022.json'),
    });
    vi.spyOn(getComtradeReferenceService(), 'getCountryByCode').mockImplementation((code) => {
      const known = areas.find((a) => a.id === code);
      if (known) return known;
      return { id: code, name: `Area ${code}`, isGroup: false, validAsReporter: true };
    });

    const emptyWorld = await runPaged({
      flow_code: 'X',
      period: '2022',
      cmd_code: '010119',
    });
    expect(calls.getDA).toBe(5);
    const other = emptyWorld.output.reportersInOtherEditions;
    expect(other?.map((g) => g.classificationCode)).toEqual(['H2', 'H3', 'H4', 'H5', 'H6']);
    expect(other?.flatMap((g) => g.reporterCodes)).toHaveLength(168);
    expect(emptyWorld.output.coverageNotice).toContain('H0, H1');
    expect(emptyWorld.output.coverageNotice).toContain('168');
    expect(emptyWorld.output.coverageNotice).not.toContain('Use comtrade_get_data_availability');

    // With partner-only partner 840: #91 counterpart hint still comes FIRST
    vi.spyOn(getComtradeReferenceService(), 'getReporterStatus').mockReturnValue({
      referenceStatus: 'partner_only',
      name: 'United States of America',
      suggestedReporterCode: 842,
      suggestionBasis: 'iso3',
      suggestedReporterName: 'USA',
    });
    const withPartnerHint = await runPaged({
      flow_code: 'X',
      period: '2022',
      cmd_code: '010119',
      partner_code: 840,
    });
    const hint =
      'Partner 840 (United States of America) shares its ISO-3 identity with 842 (USA). Retry with partner_code 842.';
    expect(withPartnerHint.output.coverageNotice.startsWith(hint)).toBe(true);
    expect(withPartnerHint.output.coverageNotice).toContain('H0, H1');
    expect(withPartnerHint.output.coverageNotice).toContain('168');
    expect(withPartnerHint.output.coverageNotice).not.toContain(
      'Use comtrade_get_data_availability',
    );
  });

  it('checks omitted areas only on as-reported HS and forwards monthly frequency to every availability read', async () => {
    vi.useFakeTimers();
    const runPaged = async (input: z.input<typeof getTopReportersTool.input>) => {
      const pending = runRanking(input);
      await vi.runAllTimersAsync();
      return pending;
    };
    const universal = stubRouted({
      preview: { count: 1, data: [{ ...aggregate(76, 50), cmdCode: '090111' }] },
      getDA: { data: [] },
    });
    const uRes = await runPaged({ flow_code: 'X', period: '2023', cmd_code: '090111' });
    expect(universal.calls.getDA).toBe(5);
    expect(uRes.output).not.toHaveProperty('reportersInOtherEditions');

    const unlisted = stubRouted({
      preview: { count: 0, data: [] },
      getDA: { data: [] },
    });
    await runPaged({ flow_code: 'X', period: '2023', cmd_code: '999998' });
    expect(unlisted.calls.getDA).toBe(5);

    const total = stubRouted({
      preview: { count: 1, data: [{ ...aggregate(76, 50), cmdCode: 'TOTAL' }] },
      getDA: { data: [] },
    });
    await runPaged({ flow_code: 'X', period: '2023' });
    expect(total.calls.getDA).toBe(5);
    expect(total.calls.catalogs).toBe(0);

    const sitc = stubRouted({
      preview: {
        count: 1,
        data: [{ ...aggregate(76, 50), classificationCode: 'S4', cmdCode: '071' }],
      },
      getDA: { data: [] },
    });
    await runPaged({ flow_code: 'X', period: '2023', classification: 'S4', cmd_code: '071' });
    expect(sitc.calls.getDA).toBe(0);
    expect(sitc.calls.catalogs).toBe(0);

    settings.subscriptionKey = 'test-key';
    const explicit = stubRouted({
      preview: { count: 1, data: [{ ...aggregate(76, 50), cmdCode: '854143' }] },
      getDA: { data: [] },
    });
    await runPaged({ flow_code: 'X', period: '2023', classification: 'H6', cmd_code: '854143' });
    expect(explicit.calls.getDA).toBe(0);
    expect(explicit.calls.catalogs).toBe(0);
    settings.subscriptionKey = '';

    // Monthly period forwards freqCode M
    const monthly = stubRouted({
      preview: {
        count: 1,
        data: [{ ...aggregate(76, 50), period: 202201, cmdCode: '854143' }],
      },
      getDA: {
        data: [
          { reporterCode: 76, period: 202201, freqCode: 'M', classificationCode: 'H6' },
          ...[842, 490, 555].map((reporterCode) => ({
            reporterCode,
            period: 202201,
            freqCode: 'M',
            classificationCode: 'H5',
          })),
        ],
      },
    });
    const mRes = await runPaged({ flow_code: 'X', period: '202201', cmd_code: '854143' });
    expect(monthly.calls.getDA).toBe(5);
    expect(monthly.calls.getDAUrls[0]?.pathname).toBe('/public/v1/getDA/C/M/HS');
    expect(monthly.calls.getDAUrls[0]?.searchParams.get('period')).toBe('202201');
    expect(mRes.output).toMatchObject({
      reportersInOtherEditions: [
        {
          classificationCode: 'H5',
          reporterCodes: [490, 555, 842],
          reporterDescs: ['Other Asia, nes', null, 'USA'],
        },
      ],
    });
    expect(mRes.text).toContain('490 Other Asia, nes, 555, 842 USA');
  });

  it('degrades cleanly on catalog/getDA failure while keeping ranks/shares, and propagates caller cancellation (#88)', async () => {
    vi.useFakeTimers();
    const runPaged = async (input: z.input<typeof getTopReportersTool.input>) => {
      const pending = runRanking(input);
      await vi.runAllTimersAsync();
      return pending;
    };
    const failedCatalog = stubRouted({
      preview: { count: 1, data: [{ ...aggregate(76, 50), cmdCode: '854143' }] },
      failCatalog: 'H5.json',
    });
    const catRes = await runPaged({ flow_code: 'X', period: '2023', cmd_code: '854143' });
    expect(failedCatalog.calls.getDA).toBe(5);
    expect(catRes.output.reporters).toEqual([
      expect.objectContaining({ reporterCode: 76, rank: 1, sharePercent: 100 }),
    ]);
    expect(catRes.output.coverageNotice).toMatch(/did not complete/i);

    // getDA failure degrades cleanly
    initComtradeReferenceService(config, storage);
    vi.spyOn(getComtradeReferenceService(), 'getCountryByCode').mockImplementation((code) =>
      areas.find((a) => a.id === code),
    );
    stubRouted({
      preview: { count: 1, data: [{ ...aggregate(76, 50), cmdCode: '854143' }] },
      getDA: async () => new Response('malformed', { status: 400 }),
    });
    const daRes = await runPaged({ flow_code: 'X', period: '2023', cmd_code: '854143' });
    expect(daRes.output.reporters).toEqual([
      expect.objectContaining({ reporterCode: 76, rank: 1, sharePercent: 100 }),
    ]);
    expect(daRes.output.coverageNotice).toMatch(/did not complete/i);

    // Caller cancellation propagates during edition check
    initComtradeDataService(config, storage);
    initComtradeReferenceService(config, storage);
    vi.spyOn(getComtradeReferenceService(), 'getCountryByCode').mockImplementation((code) =>
      areas.find((a) => a.id === code),
    );
    const started = Promise.withResolvers<void>();
    stubRouted({
      preview: { count: 1, data: [{ ...aggregate(76, 50), cmdCode: '854143' }] },
      hangCatalog: true,
      onCatalogStart: () => started.resolve(),
    });
    const controller = new AbortController();
    const pending = runToolContract(
      getTopReportersTool,
      { flow_code: 'X', period: '2023', cmd_code: '854143' },
      { context: { signal: controller.signal } },
    );
    await started.promise;
    controller.abort();
    const cancelled = await pending;
    expect(cancelled.isError).toBe(true);
    expect(cancelled.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.RequestCancelled },
    });
  });
});
