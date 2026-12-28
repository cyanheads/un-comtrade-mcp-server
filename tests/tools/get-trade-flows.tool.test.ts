/**
 * @fileoverview Tests for the get-trade-flows tool.
 * @module tests/tools/get-trade-flows.tool.test
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, getEnrichment } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTradeFlowsTool } from '@/mcp-server/tools/definitions/get-trade-flows.tool.js';
import {
  ComtradeDataService,
  getComtradeDataService,
  initComtradeDataService,
} from '@/services/comtrade-data/comtrade-data-service.js';
import {
  ComtradeMetaService,
  initComtradeMetaService,
} from '@/services/comtrade-meta/comtrade-meta-service.js';
import {
  ComtradeReferenceService,
  initComtradeReferenceService,
} from '@/services/comtrade-reference/comtrade-reference-service.js';
import type { ReporterStatus } from '@/services/comtrade-reference/types.js';
import { readTradeTable } from '../fixtures/read-trade-table.js';
import { runToolContract } from '../run-tool-contract.js';

const PREVIEW_FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'comtrade-preview');
const META_FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'comtrade-meta');
const readPreviewFixture = (name: string) => readFileSync(join(PREVIEW_FIXTURES, name), 'utf8');
const readMetaFixture = (name: string) => readFileSync(join(META_FIXTURES, name), 'utf8');

const mockConfig = {} as Parameters<typeof initComtradeDataService>[0];
const mockStorage = {} as Parameters<typeof initComtradeDataService>[1];

/** Every text block of a tool result, as one string. */
function textOf(result: Awaited<ReturnType<typeof runToolContract>>): string {
  return (result.content ?? []).map((block) => (block as { text: string }).text).join('\n');
}

/** A complete trade flow record fixture for testing. */
const RECORD_USA_DEU = {
  reporterCode: 840,
  reporterDesc: 'United States of America',
  partnerCode: 276,
  partnerDesc: 'Germany',
  flowCode: 'X',
  cmdCode: '84',
  cmdDesc: 'Machinery',
  period: '2022',
  primaryValue: 5_000_000,
};

/** A sparse record with only required fields — simulates thin upstream payloads. */
const RECORD_SPARSE = {
  reporterCode: 840,
  reporterDesc: 'United States of America',
  partnerCode: 0,
  partnerDesc: 'World',
  flowCode: 'X',
  cmdCode: 'TOTAL',
  cmdDesc: 'Total (all commodities)',
  period: '2022',
};

describe('getTradeFlowsTool', () => {
  it('preserves quantity and classification metadata on both surfaces', async () => {
    const values = {
      classificationCode: 'H0',
      qty: 0,
      qtyUnitCode: 8,
      qtyUnitAbbr: 'kg',
      altQty: 0,
      altQtyUnitCode: 5,
      altQtyUnitAbbr: 'u',
      isQtyEstimated: false,
      isNetWgtEstimated: false,
    };
    vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockResolvedValue({
      records: [{ ...RECORD_USA_DEU, ...values }],
      totalCount: 1,
      truncated: false,
    });
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: 840,
      flow_code: 'X',
      period: ['2022'],
    });
    expect(result.structuredContent).toMatchObject({ records: [expect.objectContaining(values)] });
    expect(readTradeTable(textOf(result))).toEqual([{ ...RECORD_USA_DEU, ...values }]);
  });
  it('deduplicates reporters, serves 20, and discloses unserved reporters', async () => {
    const spy = vi
      .spyOn(ComtradeDataService.prototype, 'fetchTradeData')
      .mockResolvedValue({ records: [RECORD_USA_DEU], totalCount: 1, truncated: false });
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: [1, 1, ...Array.from({ length: 20 }, (_, i) => i + 2)],
      flow_code: 'X',
      period: ['2022'],
    });
    expect(result.isError).not.toBe(true);
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ reporterCode: Array.from({ length: 20 }, (_, i) => i + 1) }),
      expect.anything(),
      expect.any(Number),
    );
    expect(result.structuredContent).toMatchObject({ unservedReporters: [21] });
    expect(JSON.stringify(result.content)).toContain('21');
    expect(JSON.stringify(result.content)).toContain('Query them separately');
  });
  it('allows reporter omission only with explicit partner', async () => {
    const spy = vi
      .spyOn(ComtradeDataService.prototype, 'fetchTradeData')
      .mockResolvedValue({ records: [], totalCount: 0, truncated: false });
    expect(getTradeFlowsTool.input.safeParse({ flow_code: 'X', period: ['2022'] }).success).toBe(
      false,
    );
    const result = await runToolContract(getTradeFlowsTool, {
      partner_code: 0,
      flow_code: 'X',
      period: ['2022'],
    });
    expect(result.isError).not.toBe(true);
    expect(spy.mock.calls[0]?.[0]).not.toHaveProperty('reporterCode');
    expect(JSON.stringify(result.structuredContent)).not.toContain('undefined');
    expect(JSON.stringify(result.content)).not.toContain('undefined');
    expect(
      getTradeFlowsTool.input.safeParse({ reporter_code: [], flow_code: 'X', period: ['2022'] })
        .success,
    ).toBe(false);
    expect(
      getTradeFlowsTool.input.safeParse({
        reporter_code: Array(1_001).fill(1),
        flow_code: 'X',
        period: ['2022'],
      }).success,
    ).toBe(false);
  });
  it('does not disclose unserved reporters when duplicates reduce an input to the served bound', async () => {
    const spy = vi
      .spyOn(ComtradeDataService.prototype, 'fetchTradeData')
      .mockResolvedValue({ records: [], totalCount: 0, truncated: false });
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: Array(200).fill(842),
      flow_code: 'X',
      period: ['2022'],
      cmd_code: [' ', ''],
    });
    expect(result.isError).not.toBe(true);
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ reporterCode: [842], cmdCode: 'TOTAL' }),
      expect.anything(),
      expect.any(Number),
    );
    expect(result.structuredContent).not.toHaveProperty('unservedReporters');
    expect(JSON.stringify(result.content)).not.toContain('Unserved reporters');
  });
  const twentyCodes = Array.from({ length: 20 }, (_, i) => String(i + 1).padStart(2, '0'));
  it.each([
    ['inside the cap', ['01', ...twentyCodes]],
    ['past the cap', [...twentyCodes, '01']],
  ])(
    'deduplicates commodity codes before the 20-code cap, a repeat %s taking no slot',
    async (_label, cmd_code) => {
      const spy = vi
        .spyOn(ComtradeDataService.prototype, 'fetchTradeData')
        .mockResolvedValue({ records: [RECORD_USA_DEU], totalCount: 1, truncated: false });
      const result = await runToolContract(getTradeFlowsTool, {
        reporter_code: 840,
        flow_code: 'X',
        period: ['2022'],
        cmd_code,
      });
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ cmdCode: twentyCodes.join(',') }),
        expect.anything(),
        expect.any(Number),
      );
      expect(result.structuredContent).not.toHaveProperty('unservedCmdCodes');
      expect(textOf(result)).not.toContain('Unserved commodity codes');
    },
  );
  const eightPeriods = Array.from({ length: 8 }, (_, i) => String(2016 + i));
  it.each([
    ['inside the cap', ['2016', ...eightPeriods]],
    ['past the cap', [...eightPeriods, '2016']],
  ])(
    'deduplicates periods before the keyless period cap, a repeat %s taking no slot',
    async (_label, period) => {
      const spy = vi
        .spyOn(ComtradeDataService.prototype, 'fetchTradeData')
        .mockResolvedValue({ records: [RECORD_USA_DEU], totalCount: 1, truncated: false });
      const result = await runToolContract(getTradeFlowsTool, {
        reporter_code: 840,
        flow_code: 'X',
        period,
      });
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ period: eightPeriods.join(',') }),
        expect.anything(),
        expect.any(Number),
      );
      expect(result.structuredContent).not.toHaveProperty('unservedPeriods');
      expect(textOf(result)).not.toContain('Unserved periods');
    },
  );
  let fetchMock: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    initComtradeDataService(mockConfig, mockStorage);
    // An unloaded index classifies every code as unknown, leaving empty-result notices unchanged.
    initComtradeReferenceService(mockConfig, mockStorage);
    initComtradeMetaService(mockConfig, mockStorage);
    vi.spyOn(ComtradeMetaService.prototype, 'getDataAvailability').mockResolvedValue([]);
    fetchMock = vi
      .spyOn(ComtradeDataService.prototype, 'fetchTradeData')
      .mockResolvedValue({ records: [RECORD_USA_DEU], totalCount: 1, truncated: false });
  });

  it('returns trade flow records for valid input', async () => {
    const ctx = createMockContext({ errors: getTradeFlowsTool.errors });
    const input = getTradeFlowsTool.input.parse({
      reporter_code: 840,
      flow_code: 'X',
      period: ['2022'],
    });
    const result = await getTradeFlowsTool.handler(input, ctx);
    expect(result.records).toHaveLength(1);
    expect(result.records[0]?.reporterCode).toBe(840);
    expect(result.records[0]?.partnerCode).toBe(276);
    expect(result.shown).toBe(1);
    expect(result.truncated).toBe(false);
  });

  it.each([undefined, [], ['TOTAL']])(
    'defaults omitted and empty commodity arrays to TOTAL (%j)',
    async (cmd_code) => {
      await getTradeFlowsTool.handler(
        getTradeFlowsTool.input.parse({
          reporter_code: 840,
          flow_code: 'X',
          period: ['2022'],
          cmd_code,
        }),
        createMockContext({ errors: getTradeFlowsTool.errors }),
      );
      expect(fetchMock).toHaveBeenCalledWith(
        expect.objectContaining({ cmdCode: 'TOTAL' }),
        expect.anything(),
        expect.any(Number),
      );
    },
  );
  it.each(['S1', 'S2', 'S3', 'S4', 'SS'])('accepts and forwards %s', async (classification) => {
    await getTradeFlowsTool.handler(
      getTradeFlowsTool.input.parse({
        reporter_code: 840,
        flow_code: 'X',
        period: ['2022'],
        classification,
      }),
      createMockContext({ errors: getTradeFlowsTool.errors }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      expect.objectContaining({ classificationCode: classification, typeCode: 'C' }),
      expect.anything(),
      expect.any(Number),
    );
  });
  it('retains raw cap metadata on empty filtered output', async () => {
    fetchMock.mockResolvedValue({
      records: [],
      totalCount: 500,
      truncated: true,
      truncationHint: 'may be incomplete',
    });
    const result = await getTradeFlowsTool.handler(
      getTradeFlowsTool.input.parse({ reporter_code: 840, flow_code: 'X', period: ['2022'] }),
      createMockContext({ errors: getTradeFlowsTool.errors }),
    );
    expect(result).toMatchObject({
      shown: 0,
      totalCount: 500,
      truncated: true,
      truncationHint: 'may be incomplete',
    });
  });

  it('passes correct parameters to the service', async () => {
    const ctx = createMockContext({ errors: getTradeFlowsTool.errors });
    const input = getTradeFlowsTool.input.parse({
      reporter_code: 840,
      flow_code: 'X',
      period: ['2022', '2023'],
      partner_code: 276,
      cmd_code: ['84'],
    });
    await getTradeFlowsTool.handler(input, ctx);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        reporterCode: 840,
        flowCode: 'X',
        period: '2022,2023',
        partnerCode: 276,
        cmdCode: '84',
      }),
      expect.anything(),
      expect.any(Number),
    );
  });

  it('returns notice when no records found', async () => {
    fetchMock.mockResolvedValue({ records: [], totalCount: 0, truncated: false });
    const ctx = createMockContext({ errors: getTradeFlowsTool.errors });
    const input = getTradeFlowsTool.input.parse({
      reporter_code: 999,
      flow_code: 'X',
      period: ['1900'],
    });
    const result = await getTradeFlowsTool.handler(input, ctx);
    expect(result.records).toHaveLength(0);
    expect(getEnrichment(ctx).notice).toBeDefined();
    expect(getEnrichment(ctx).notice).toContain('999');
  });

  it('lists failed served periods, then periods past the keyless cap, with the failure notice on both surfaces', async () => {
    const periods = Array.from({ length: 10 }, (_, i) => String(2016 + i));
    fetchMock.mockResolvedValue({
      records: ['2016', '2018', '2020', '2021', '2022', '2023'].map((period) => ({
        ...RECORD_USA_DEU,
        period,
      })),
      totalCount: 6,
      truncated: false,
      failedPeriods: [
        { period: '2017', reason: 'rate_limited', retryAfterSeconds: 6 },
        { period: '2019', reason: 'deadline_exceeded' },
      ],
    });
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: 840,
      flow_code: 'X',
      period: periods,
    });
    const notice =
      "Period 2017 was rate-limited; wait 6 seconds before requesting it again. Period 2019 was not completed within the call's time budget.";
    expect(fetchMock).toHaveBeenCalledWith(
      expect.objectContaining({ period: periods.slice(0, 8).join(',') }),
      expect.anything(),
      expect.any(Number),
    );
    expect(result.structuredContent).toMatchObject({
      shown: 6,
      unservedPeriods: ['2017', '2019', '2024', '2025'],
      notice,
    });
    const text = textOf(result);
    expect(text).toContain('**Unserved periods:** 2017, 2019, 2024, 2025. Query them separately.');
    expect(text).toContain(`> ${notice}`);
    expect(text).not.toContain('No trade flow records found');
  });

  it('joins the failure notice with the empty-result notice, which names only answered periods', async () => {
    fetchMock.mockResolvedValue({
      records: [],
      totalCount: 0,
      truncated: false,
      failedPeriods: [{ period: '2023', reason: 'rate_limited', retryAfterSeconds: 9 }],
    });
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: 842,
      flow_code: 'X',
      period: ['2022', '2023'],
    });
    const notice =
      'Period 2023 was rate-limited; wait 9 seconds before requesting it again. No trade flow records found for reporter 842, flow=X, periods=[2022]. Use comtrade_get_data_availability to check if data exists for this period.';
    expect(result.structuredContent).toMatchObject({
      records: [],
      unservedPeriods: ['2023'],
      notice,
    });
    expect(textOf(result)).toContain(`> ${notice}`);
    expect(textOf(result)).toContain('**Unserved periods:** 2023. Query them separately.');
  });

  it('propagates truncation flag and hint', async () => {
    fetchMock.mockResolvedValue({
      records: Array(500).fill(RECORD_USA_DEU),
      totalCount: 1200,
      truncated: true,
      truncationHint: 'Set COMTRADE_SUBSCRIPTION_KEY for full access.',
    });
    const ctx = createMockContext({ errors: getTradeFlowsTool.errors });
    const input = getTradeFlowsTool.input.parse({
      reporter_code: 840,
      flow_code: 'X',
      period: ['2022'],
    });
    const result = await getTradeFlowsTool.handler(input, ctx);
    expect(result.truncated).toBe(true);
    expect(result.truncationHint).toContain('COMTRADE_SUBSCRIPTION_KEY');
  });

  it('formats output with reporter code, partner code, period, flow, and commodity', () => {
    const output = {
      records: [RECORD_USA_DEU],
      totalCount: 1,
      shown: 1,
      offset: 0,
      truncated: false,
    };
    const blocks = getTradeFlowsTool.format!(output);
    expect(blocks[0]?.type).toBe('text');
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('840');
    expect(text).toContain('276');
    expect(text).toContain('United States of America');
    expect(text).toContain('Germany');
    expect(text).toContain('2022');
    expect(text).toContain('X');
    expect(text).toContain('84');
    expect(readTradeTable(text)).toEqual([RECORD_USA_DEU]);
  });

  it('formats sparse record without fabricating absent values', () => {
    const output = {
      records: [RECORD_SPARSE],
      totalCount: 1,
      shown: 1,
      offset: 0,
      truncated: false,
    };
    const blocks = getTradeFlowsTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('TOTAL');
    expect(text).toContain('World');
    // Sparse fields should not appear since format() only renders non-null fields
    expect(readTradeTable(text)).toEqual([RECORD_SPARSE]);
  });

  it('formats truncation hint when truncated', () => {
    const output = {
      records: [],
      totalCount: 500,
      shown: 0,
      offset: 0,
      truncated: true,
      truncationHint: 'Set COMTRADE_SUBSCRIPTION_KEY for full access.',
    };
    const blocks = getTradeFlowsTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('Truncated');
    expect(text).toContain('COMTRADE_SUBSCRIPTION_KEY');
  });
});

/** Reference classifications the reporter tests rely on; any other code is in neither catalog. */
const REPORTER_STATUSES = new Map<number, ReporterStatus>([
  [4, { referenceStatus: 'reporter', name: 'Afghanistan' }],
  [276, { referenceStatus: 'reporter', name: 'Germany' }],
  [842, { referenceStatus: 'reporter', name: 'USA' }],
  [
    250,
    {
      referenceStatus: 'partner_only',
      name: 'Metropolitan France',
      suggestedReporterCode: 251,
      suggestionBasis: 'iso3',
      suggestedReporterName: 'France',
    },
  ],
  [
    356,
    {
      referenceStatus: 'reporter',
      name: 'India (...1974)',
      suggestedReporterCode: 699,
      suggestionBasis: 'iso3',
      suggestedReporterName: 'India',
    },
  ],
  [
    840,
    {
      referenceStatus: 'partner_only',
      name: 'United States of America',
      suggestedReporterCode: 841,
      suggestionBasis: 'iso3',
      suggestedReporterName: 'USA and Puerto Rico (...1980)',
    },
  ],
  [
    158,
    {
      referenceStatus: 'partner_only',
      name: 'Taiwan, Province of China',
      suggestedReporterCode: 490,
      suggestionBasis: 'published_under',
      suggestedReporterName: 'Other Asia, nes',
    },
  ],
  [0, { referenceStatus: 'partner_only', name: 'World' }],
]);

describe('getTradeFlowsTool reporter coverage and frequency inference', () => {
  let fetchMock: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    initComtradeDataService(mockConfig, mockStorage);
    initComtradeReferenceService(mockConfig, mockStorage);
    initComtradeMetaService(mockConfig, mockStorage);
    vi.spyOn(ComtradeMetaService.prototype, 'getDataAvailability').mockResolvedValue([]);
    vi.spyOn(ComtradeReferenceService.prototype, 'getReporterStatus').mockImplementation(
      (code) => REPORTER_STATUSES.get(code) ?? { referenceStatus: 'unknown' },
    );
    fetchMock = vi
      .spyOn(ComtradeDataService.prototype, 'fetchTradeData')
      .mockResolvedValue({ records: [], totalCount: 0, truncated: false });
  });
  afterEach(() => vi.restoreAllMocks());

  it('names served array reporters with no records in any served period, still sending every code', async () => {
    const records = [
      { ...RECORD_USA_DEU, reporterCode: 842, period: '2022' },
      { ...RECORD_USA_DEU, reporterCode: 276, reporterDesc: 'Germany', period: '2023' },
    ];
    fetchMock.mockResolvedValue({ records, totalCount: 2, truncated: false });
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: [842, 4, 250, 999, 276, 4],
      flow_code: 'X',
      period: ['2022', '2023'],
      partner_code: 0,
    });
    expect(result.isError).not.toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.objectContaining({ reporterCode: [842, 4, 250, 999, 276] }),
      expect.anything(),
      expect.any(Number),
    );
    const output = getTradeFlowsTool.output.parse(result.structuredContent);
    expect(output.records).toEqual(records);
    expect(result.structuredContent).toMatchObject({
      reportersWithoutRecords: [
        { reporterCode: 4, referenceStatus: 'reporter', name: 'Afghanistan' },
        {
          reporterCode: 250,
          referenceStatus: 'partner_only',
          name: 'Metropolitan France',
          suggestedReporterCode: 251,
        },
        { reporterCode: 999, referenceStatus: 'unknown' },
      ],
    });
    const [, , unknown] = (
      result.structuredContent as { reportersWithoutRecords: Record<string, unknown>[] }
    ).reportersWithoutRecords;
    expect(Object.keys(unknown ?? {})).toEqual(['reporterCode', 'referenceStatus']);
    expect(result.structuredContent).not.toHaveProperty('notice');
    expect(result.structuredContent).not.toHaveProperty('unservedReporters');
    expect(textOf(result)).toContain(
      '**Reporters without records:** 4 Afghanistan (reporter); 250 Metropolitan France (partner_only, suggestedReporterCode 251); 999 (unknown).',
    );
  });

  it('lists only the 20 served reporters when the reporter cap is exceeded, beside unservedReporters', async () => {
    const reporters = Array.from({ length: 21 }, (_, i) => i + 1);
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: reporters,
      flow_code: 'X',
      period: ['2022'],
      partner_code: 0,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.objectContaining({ reporterCode: reporters.slice(0, 20) }),
      expect.anything(),
      expect.any(Number),
    );
    const { reportersWithoutRecords, unservedReporters } = result.structuredContent as {
      reportersWithoutRecords: { reporterCode: number }[];
      unservedReporters: number[];
    };
    expect(reportersWithoutRecords.map((entry) => entry.reporterCode)).toEqual(
      reporters.slice(0, 20),
    );
    expect(unservedReporters).toEqual([21]);
    expect(textOf(result)).toContain('**Unserved reporters:** 21.');
    expect(getTradeFlowsTool.output.parse(result.structuredContent).records).toEqual([]);
  });

  it.each([
    ['a truncated response', true, [{ ...RECORD_USA_DEU, reporterCode: 842 }]],
    [
      'every reporter answering',
      false,
      [
        { ...RECORD_USA_DEU, reporterCode: 842 },
        { ...RECORD_USA_DEU, reporterCode: 4 },
      ],
    ],
  ])('omits reportersWithoutRecords for %s', async (_case, truncated, records) => {
    fetchMock.mockResolvedValue({ records, totalCount: records.length, truncated });
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: [842, 4],
      flow_code: 'X',
      period: ['2022'],
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).not.toHaveProperty('reportersWithoutRecords');
    expect(textOf(result)).not.toContain('Reporters without records');
  });

  it('joins the period-failure notice with the partner-only notice for a scalar code with no records', async () => {
    fetchMock.mockResolvedValue({
      records: [],
      totalCount: 0,
      truncated: false,
      failedPeriods: [{ period: '2023', reason: 'rate_limited', retryAfterSeconds: 9 }],
    });
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: 250,
      flow_code: 'X',
      period: ['2022', '2023'],
    });
    const notice =
      'Period 2023 was rate-limited; wait 9 seconds before requesting it again. No trade flow records found for reporter 250, flow=X, periods=[2022]. Reporter 250 (Metropolitan France) is a partner-only code in UN Comtrade reference data; reporter 251 (France) shares its ISO-3 identity. Retry with reporter_code 251.';
    expect(fetchMock).toHaveBeenCalledWith(
      expect.objectContaining({ reporterCode: 250 }),
      expect.anything(),
      expect.any(Number),
    );
    expect(result.structuredContent).toMatchObject({ records: [], notice });
    expect(result.structuredContent).not.toHaveProperty('reportersWithoutRecords');
    expect(textOf(result)).toContain(`> ${notice}`);
  });

  it('says reporter 0 has no reporter-valid counterpart', async () => {
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: 0,
      flow_code: 'X',
      period: ['2022'],
    });
    const notice =
      'No trade flow records found for reporter 0, flow=X, periods=[2022]. Reporter 0 (World) is a partner-only code in UN Comtrade reference data and has no reporter-valid counterpart. Find a reporter with comtrade_lookup_countries using role "reporter".';
    expect(result.structuredContent).toMatchObject({ notice });
    expect(textOf(result)).toContain(`> ${notice}`);
  });

  it.each([
    [
      'reporter 158',
      { reporter_code: 158, partner_code: 0 },
      'No trade flow records found for reporter 158, flow=X, periods=[2023]. Reporter 158 (Taiwan, Province of China) is a partner-only code in UN Comtrade reference data; UN Comtrade publishes its trade under reporter 490 (Other Asia, nes). Retry with reporter_code 490.',
    ],
    [
      'partner 158',
      { reporter_code: 842, partner_code: 158 },
      'No trade flow records found for reporter 842, flow=X, periods=[2023]. UN Comtrade publishes the trade of partner 158 (Taiwan, Province of China) under 490 (Other Asia, nes). Retry with partner_code 490.',
    ],
    [
      'partner 158 from all reporters',
      { partner_code: 158 },
      'No trade flow records found for all reporters, flow=X, periods=[2023]. UN Comtrade publishes the trade of partner 158 (Taiwan, Province of China) under 490 (Other Asia, nes). Retry with partner_code 490.',
    ],
  ] as const)('names 490 in the empty notice for %s', async (_case, codes, notice) => {
    const result = await runToolContract(getTradeFlowsTool, {
      ...codes,
      flow_code: 'X',
      period: ['2023'],
    });
    expect(result.structuredContent).toMatchObject({ records: [], notice });
    expect(textOf(result)).toContain(`> ${notice}`);
  });

  it('ends an empty array-reporter notice with the partner counterpart only, leaving each reporter to reportersWithoutRecords', async () => {
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: [250, 842],
      partner_code: 158,
      flow_code: 'X',
      period: ['2023'],
    });
    const notice =
      'No trade flow records found for reporter 250, 842, flow=X, periods=[2023]. UN Comtrade publishes the trade of partner 158 (Taiwan, Province of China) under 490 (Other Asia, nes). Retry with partner_code 490.';
    expect(result.structuredContent).toMatchObject({
      records: [],
      notice,
      reportersWithoutRecords: [
        { reporterCode: 250, referenceStatus: 'partner_only', suggestedReporterCode: 251 },
        { reporterCode: 842, referenceStatus: 'reporter', name: 'USA' },
      ],
    });
    expect(textOf(result)).toContain(`> ${notice}`);
  });

  it('lists 158 among reporters without records with suggestedReporterCode 490 and nothing more', async () => {
    fetchMock.mockResolvedValue({
      records: [{ ...RECORD_USA_DEU, reporterCode: 842, partnerCode: 490 }],
      totalCount: 1,
      truncated: false,
    });
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: [842, 158],
      flow_code: 'M',
      period: ['2023'],
      partner_code: 490,
    });
    const { reportersWithoutRecords } = result.structuredContent as {
      reportersWithoutRecords: Record<string, unknown>[];
    };
    expect(reportersWithoutRecords).toStrictEqual([
      {
        reporterCode: 158,
        referenceStatus: 'partner_only',
        name: 'Taiwan, Province of China',
        suggestedReporterCode: 490,
      },
    ]);
    expect(textOf(result)).toContain(
      '**Reporters without records:** 158 Taiwan, Province of China (partner_only, suggestedReporterCode 490).',
    );
  });

  it('passes completed periods into reportersWithoutRecords and scalar empty notice for expired reporter 356', async () => {
    const statusSpy = vi.mocked(ComtradeReferenceService.prototype.getReporterStatus);
    fetchMock.mockResolvedValue({
      records: [],
      totalCount: 0,
      truncated: false,
      failedPeriods: [{ period: '2024', reason: 'rate_limited', retryAfterSeconds: 5 }],
    });
    const scalar = await runToolContract(getTradeFlowsTool, {
      reporter_code: 356,
      flow_code: 'X',
      period: ['2023', '2024'],
    });
    expect(statusSpy).toHaveBeenCalledWith(356, ['2023'], 'reporter');
    const expectedScalar =
      'Reporter 356 (India (...1974)) is not valid for the requested period in UN Comtrade reference data; reporter 699 (India) shares its ISO-3 identity. Retry with reporter_code 699.';
    expect(scalar.structuredContent).toMatchObject({
      records: [],
      notice: expect.stringContaining(expectedScalar),
    });
    expect(textOf(scalar)).toContain(expectedScalar);

    statusSpy.mockClear();
    fetchMock.mockResolvedValue({
      records: [{ ...RECORD_USA_DEU, reporterCode: 842, period: '2023' }],
      totalCount: 1,
      truncated: false,
    });
    const batch = await runToolContract(getTradeFlowsTool, {
      reporter_code: [842, 356],
      flow_code: 'X',
      period: ['2023'],
    });
    expect(statusSpy).toHaveBeenCalledWith(356, ['2023']);
    expect(batch.structuredContent).toMatchObject({
      reportersWithoutRecords: [
        {
          reporterCode: 356,
          name: 'India (...1974)',
          referenceStatus: 'reporter',
          suggestedReporterCode: 699,
        },
      ],
    });
    expect(textOf(batch)).toContain(
      '**Reporters without records:** 356 India (...1974) (reporter, suggestedReporterCode 699).',
    );
  });

  it('forwards historical period 1970 for reporter 840 under SITC S1', async () => {
    const statusSpy = vi.mocked(ComtradeReferenceService.prototype.getReporterStatus);
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: 840,
      flow_code: 'X',
      period: ['1970'],
      classification: 'S1',
    });
    expect(statusSpy).toHaveBeenCalledWith(840, ['1970'], 'reporter');
    const expected =
      'Reporter 840 (United States of America) is a partner-only code in UN Comtrade reference data; reporter 841 (USA and Puerto Rico (...1980)) shares its ISO-3 identity. Retry with reporter_code 841.';
    expect(result.structuredContent).toMatchObject({
      records: [],
      notice: expect.stringContaining(expected),
    });
    expect(textOf(result)).toContain(expected);
  });

  it.each([
    [842, 'reporter'],
    [999, 'unknown'],
  ])('keeps the availability pointer for a %s code that is %s', async (reporter_code) => {
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code,
      flow_code: 'X',
      period: ['2022'],
    });
    expect(result.structuredContent).toMatchObject({
      notice: `No trade flow records found for reporter ${reporter_code}, flow=X, periods=[2022]. Use comtrade_get_data_availability to check if data exists for this period.`,
    });
  });

  it('serves rows for a partner-only code unchanged and without a notice', async () => {
    const record = { ...RECORD_USA_DEU, reporterCode: 250, reporterDesc: 'France' };
    fetchMock.mockResolvedValue({ records: [record], totalCount: 1, truncated: false });
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: 250,
      flow_code: 'X',
      period: ['2022'],
    });
    expect(getTradeFlowsTool.output.parse(result.structuredContent).records).toEqual([record]);
    expect(result.structuredContent).not.toHaveProperty('notice');
  });

  it('infers monthly frequency from YYYYMM periods, matching an explicit freq "M" request', async () => {
    const args = { reporter_code: 842, flow_code: 'X', period: ['202401'], partner_code: 0 };
    const inferred = await runToolContract(getTradeFlowsTool, args);
    const explicit = await runToolContract(getTradeFlowsTool, { ...args, freq: 'M' });
    expect(inferred.isError).not.toBe(true);
    expect(explicit.isError).not.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toMatchObject({ freqCode: 'M', period: '202401' });
    expect(fetchMock.mock.calls[0]?.[0]).toEqual(fetchMock.mock.calls[1]?.[0]);
  });

  it('rejects mixed period lengths on both surfaces before any request', async () => {
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: 842,
      flow_code: 'X',
      period: ['2023', '202401'],
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams },
    });
    expect(textOf(result)).toContain(
      'Use only YYYY (annual) or only YYYYMM (monthly) periods in one call; an explicit freq must match them.',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('getTradeFlowsTool on the keyless data service', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers();
    initComtradeDataService(mockConfig, mockStorage);
    initComtradeReferenceService(mockConfig, mockStorage);
    initComtradeMetaService(mockConfig, mockStorage);
    vi.spyOn(ComtradeMetaService.prototype, 'getDataAvailability').mockResolvedValue([]);
    fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new Error('Unexpected live fetch'));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    getComtradeDataService().dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  /** Answers UN Comtrade preview requests with `respond`; any other request is unexpected. */
  function previewFake(respond: (period: string, init?: RequestInit) => Promise<Response>) {
    fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname !== 'comtradeapi.un.org' || !url.pathname.startsWith('/public/v1/preview/'))
        throw new Error(`Unexpected fetch ${url.pathname}`);
      return respond(url.searchParams.get('period') ?? '', init);
    });
  }
  async function run(args: z.input<typeof getTradeFlowsTool.input>) {
    const result = runToolContract(getTradeFlowsTool, args);
    await vi.runAllTimersAsync();
    return result;
  }
  /** Text of the HTML error page below — body, status text, header, request host — that must never reach a caller. */
  const UPSTREAM_TEXT = [
    'DOCTYPE',
    'proxy-internal-host-7',
    'Upstream Node Overloaded',
    'comtradeapi.un.org',
  ];
  const htmlPage = () =>
    new Response(
      '<!DOCTYPE html><html><head><title>503 Service Temporarily Unavailable</title></head><body><center>proxy-internal-host-7</center></body></html>',
      {
        status: 503,
        statusText: 'Upstream Node Overloaded',
        headers: { 'content-type': 'text/html', 'x-served-by': 'proxy-internal-host-7' },
      },
    );
  const worldRow = (period: string) => ({
    reporterCode: 842,
    partnerCode: 0,
    flowCode: 'X',
    cmdCode: 'TOTAL',
    period,
    primaryValue: 10,
    motCode: 0,
    customsCode: 'C00',
    partner2Code: 0,
  });
  it('preserves the provider’s FOB-only Canadian import valuation on both surfaces', async () => {
    const values = { primaryValue: 1_735_797_480.537, fobvalue: 1_735_797_480.537 };
    previewFake(async () =>
      Response.json({
        count: 1,
        data: [
          {
            ...worldRow('2023'),
            reporterCode: 124,
            flowCode: 'M',
            cmdCode: '0901',
            ...values,
            cifvalue: null,
          },
        ],
      }),
    );
    const result = await run({
      reporter_code: 124,
      partner_code: 0,
      flow_code: 'M',
      period: ['2023'],
      cmd_code: ['0901'],
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ records: [values] });
    expect(result.structuredContent).not.toHaveProperty('records.0.cifvalue');
    const rows = readTradeTable(textOf(result));
    expect(rows).toMatchObject([values]);
    expect(rows[0]).not.toHaveProperty('cifvalue');
  });
  it('describes the import valuation fallback in the tool and its output schema', () => {
    expect(getTradeFlowsTool.description).toContain('CIF when available, otherwise FOB');
    expect(getTradeFlowsTool.description).toContain('cifvalue and fobvalue');
    expect(getTradeFlowsTool.output.shape.records.element.shape.primaryValue.description).toContain(
      'CIF when available, otherwise FOB',
    );
  });
  it('preserves the classification flag independently of reporting through consecutive pages', async () => {
    const rows = [
      { cmdCode: '0901', isOriginalClassification: true, isReported: false },
      { cmdCode: '0902', isOriginalClassification: false, isReported: true },
      { cmdCode: '0903', isOriginalClassification: null },
      { cmdCode: '0904' },
    ];
    previewFake(async () =>
      Response.json({
        count: 4,
        data: rows.map((row) => ({ ...worldRow('2023'), classificationCode: 'H6', ...row })),
      }),
    );
    const args = {
      reporter_code: 842,
      partner_code: 0,
      flow_code: 'X',
      period: ['2023'],
      limit: 2,
    };
    const first = await run(args);
    expect(first.structuredContent).toMatchObject({ records: rows.slice(0, 2), nextOffset: 2 });
    expect(readTradeTable(textOf(first))).toMatchObject(rows.slice(0, 2));
    const last = await run({ ...args, offset: 2 });
    expect(last.structuredContent).toMatchObject({ shown: 2, offset: 2 });
    expect(last.structuredContent).not.toHaveProperty('nextOffset');
    expect(last.structuredContent).not.toHaveProperty('records.0.isOriginalClassification');
    expect(last.structuredContent).not.toHaveProperty('records.1.isOriginalClassification');
    expect(readTradeTable(textOf(last))).toMatchObject([{ cmdCode: '0903' }, { cmdCode: '0904' }]);
    expect(textOf(last)).not.toContain('isOriginalClassification');
  });
  it('serves the periods around one that keeps answering a 503 page, naming it and its status on both surfaces', async () => {
    previewFake(async (period) =>
      period === '2022' ? htmlPage() : Response.json({ data: [worldRow(period)] }),
    );
    const result = await run({
      reporter_code: 842,
      flow_code: 'X',
      period: ['2021', '2022', '2023'],
      partner_code: 0,
    });
    const notice = 'Period 2022 failed: UN Comtrade answered HTTP 503 after retries.';
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ shown: 2, unservedPeriods: ['2022'], notice });
    expect(
      (result.structuredContent as { records: { period: string }[] }).records.map((r) => r.period),
    ).toEqual(['2021', '2023']);
    const text = textOf(result);
    expect(text).toContain('**Unserved periods:** 2022. Query them separately.');
    expect(text).toContain(`> ${notice}`);
    for (const leak of UPSTREAM_TEXT) expect(JSON.stringify(result)).not.toContain(leak);
    // 2021 once, 2022 through its four attempts, then 2023.
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });
  it.each([
    {
      reason: 'upstream_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      respond: async () => htmlPage(),
      message:
        'No requested period was served. Periods 2022, 2023 failed: UN Comtrade answered HTTP 503 after retries.',
      data: { recovery: { hint: 'Wait a minute and retry the same call.' } },
    },
    {
      reason: 'rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      respond: async () =>
        new Response('{"statusCode":429,"message":"Rate limit is exceeded."}', {
          status: 429,
          headers: { 'Retry-After': '6' },
        }),
      message:
        'No requested period was served. Periods 2022, 2023 were rate-limited; wait 6 seconds before requesting them again.',
      data: { retryAfter: 6, recovery: { hint: 'Wait 6 seconds, then retry with fewer periods.' } },
    },
    {
      reason: 'deadline_exceeded',
      code: JsonRpcErrorCode.Timeout,
      respond: (_period: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) =>
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
            once: true,
          }),
        ),
      message:
        "No requested period was served. Periods 2022, 2023 were not completed within the call's time budget.",
      data: {
        recovery: {
          hint: 'Retry with fewer periods per call, or retry later if UN Comtrade is responding slowly.',
        },
      },
    },
  ])(
    'fails with $reason and its recovery on both surfaces when no period is served',
    async ({ reason, code, respond, message, data }) => {
      previewFake(respond);
      const result = await run({ reporter_code: 842, flow_code: 'X', period: ['2022', '2023'] });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code, message, data: { reason, retryable: true, ...data } },
      });
      const text = textOf(result);
      expect(text).toContain(message);
      expect(text).toContain(data.recovery.hint);
      expect(text).toContain(`reason ${reason}`);
      for (const leak of UPSTREAM_TEXT) expect(JSON.stringify(result)).not.toContain(leak);
      expect(getTradeFlowsTool.errors).toContainEqual(
        expect.objectContaining({ reason, code, retryable: true, thrownBy: 'service' }),
      );
    },
  );
  it('omits zero placeholders beside real measurements and keeps zeros in real units (#36)', async () => {
    const aggregate = { motCode: 0, customsCode: 'C00', partner2Code: 0 };
    const row = {
      ...aggregate,
      reporterCode: 704,
      reporterDesc: 'Viet Nam',
      partnerCode: 0,
      partnerDesc: 'World',
      flowCode: 'X',
      period: '2023',
      classificationCode: 'H6',
    };
    previewFake(async () =>
      Response.json({
        count: 2,
        data: [
          {
            ...row,
            cmdCode: '0901',
            cmdDesc: 'Coffee',
            primaryValue: 3_183_873_274.422,
            fobvalue: 3_183_873_274.422,
            qty: 1_077_072_475.819,
            qtyUnitCode: 8,
            qtyUnitAbbr: 'kg',
            altQty: 0,
            altQtyUnitCode: -1,
            altQtyUnitAbbr: 'N/A',
            netWgt: 1_077_072_475.819,
            grossWgt: 0,
            isQtyEstimated: true,
            isNetWgtEstimated: true,
          },
          {
            ...row,
            cmdCode: '0902',
            cmdDesc: 'Tea',
            primaryValue: 0,
            qty: 0,
            qtyUnitCode: 8,
            qtyUnitAbbr: 'kg',
            altQty: 0,
            altQtyUnitCode: 5,
            altQtyUnitAbbr: 'u',
            netWgt: 0,
            grossWgt: 0,
          },
        ],
      }),
    );
    const result = await run({
      reporter_code: 704,
      flow_code: 'X',
      period: ['2023'],
      partner_code: 0,
      cmd_code: ['0901', '0902'],
    });
    const [coffee, tea] = (result.structuredContent as { records: object[] }).records;
    expect(coffee).toMatchObject({
      qty: 1_077_072_475.819,
      qtyUnitCode: 8,
      netWgt: 1_077_072_475.819,
      isQtyEstimated: true,
      isNetWgtEstimated: true,
    });
    expect(coffee).not.toHaveProperty('altQty');
    expect(coffee).not.toHaveProperty('altQtyUnitCode');
    expect(coffee).not.toHaveProperty('altQtyUnitAbbr');
    expect(coffee).not.toHaveProperty('grossWgt');
    expect(tea).toMatchObject({
      primaryValue: 0,
      qty: 0,
      qtyUnitCode: 8,
      altQty: 0,
      altQtyUnitCode: 5,
      netWgt: 0,
      grossWgt: 0,
    });
    expect(readTradeTable(textOf(result))).toEqual([coffee, tea]);
  });

  it('points to comtrade_get_data_availability include_reporting_basis in its description', () => {
    expect(getTradeFlowsTool.description).toContain('comtrade_get_data_availability');
    expect(getTradeFlowsTool.description).toContain('include_reporting_basis');
  });

  it('characterizes cross-period cmdCodesWithoutRecords and reportersWithoutRecords baseline', async () => {
    previewFake(async (period) =>
      Response.json({
        count: period === '2021' ? 1 : 0,
        data:
          period === '2021'
            ? [
                {
                  ...worldRow('2021'),
                  reporterCode: 156,
                  cmdCode: '854140',
                  classificationCode: 'H5',
                },
              ]
            : [],
      }),
    );
    const result = await run({
      reporter_code: [156, 704],
      partner_code: 0,
      flow_code: 'X',
      period: ['2021', '2022'],
      cmd_code: ['854140', '999999'],
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      cmdCodesWithoutRecords: ['999999'],
      reportersWithoutRecords: [{ reporterCode: 704 }],
    });
  });

  it('exposes isAggregate on both surfaces and accurately describes isReported (#90)', async () => {
    const shape = getTradeFlowsTool.output.shape.records.element.shape;
    expect(shape.isReported.description).toContain('false does not mean estimated');
    expect(shape.isReported.description).toContain('isAggregate: true');
    expect(shape.isReported.description).toContain('isQtyEstimated');
    expect(shape.isReported.description).toContain('isNetWgtEstimated');
    expect(shape.isAggregate.description).toBeTruthy();

    previewFake(
      async () =>
        new Response(readPreviewFixture('preview-90-usa-chn-2023-8541-and-subheadings-m.json'), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const result = await run({
      reporter_code: 842,
      partner_code: 156,
      flow_code: 'M',
      period: ['2023'],
      cmd_code: ['8541', '854110'],
    });
    expect(result.isError).not.toBe(true);
    const records = (result.structuredContent as { records: Record<string, unknown>[] }).records;
    expect(records.find((r) => r.cmdCode === '8541')).toMatchObject({
      isReported: false,
      isAggregate: true,
    });
    expect(records.find((r) => r.cmdCode === '854110')).toMatchObject({
      isReported: true,
      isAggregate: false,
    });
    expect(readTradeTable(textOf(result))).toEqual(records);
  });

  it('reports periodGaps for China 2021-2022 854140 on both surfaces (#87 repro 1)', async () => {
    const previewPeriods: string[] = [];
    previewFake(async (period) => {
      previewPeriods.push(period);
      return new Response(
        readPreviewFixture(
          period === '2021'
            ? 'preview-87-chn-2021-854140-x.json'
            : 'preview-87-chn-2022-854140-x.json',
        ),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    const result = await run({
      reporter_code: 156,
      partner_code: 0,
      flow_code: 'X',
      period: ['2021', '2022'],
      cmd_code: ['854140'],
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      periodGaps: [{ period: '2022', reporterCode: 156, cmdCodes: ['854140'] }],
    });
    expect(result.structuredContent).not.toHaveProperty('cmdCodesWithoutRecords');
    expect(textOf(result)).toContain('**Period gaps:** 2022 reporter 156 (854140).');
    expect(previewPeriods).toEqual(['2021', '2022']);
  });

  it('reports periodGaps with TOTAL when cmd_code is omitted for multi-reporter series (#87 repro 2)', async () => {
    previewFake(
      async (period) =>
        new Response(
          readPreviewFixture(
            period === '2023'
              ? 'preview-87-usa-vnm-2023-total-x.json'
              : 'preview-87-usa-vnm-2024-total-x.json',
          ),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    const result = await run({
      reporter_code: [842, 704],
      partner_code: 0,
      flow_code: 'X',
      period: ['2023', '2024'],
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      periodGaps: [{ period: '2024', reporterCode: 704, cmdCodes: ['TOTAL'] }],
    });
    expect(result.structuredContent).not.toHaveProperty('reportersWithoutRecords');
    expect(textOf(result)).toContain('**Period gaps:** 2024 reporter 704 (TOTAL).');
  });

  it('omits reporterCode in periodGaps when reporter_code is omitted (#87)', async () => {
    previewFake(async (period) =>
      Response.json({
        count: period === '2021' ? 1 : 0,
        data: period === '2021' ? [{ ...worldRow('2021'), cmdCode: '854140' }] : [],
      }),
    );
    const result = await run({
      partner_code: 0,
      flow_code: 'X',
      period: ['2021', '2022'],
      cmd_code: ['854140'],
    });
    expect(result.structuredContent).toMatchObject({
      periodGaps: [{ period: '2022', cmdCodes: ['854140'] }],
    });
    const gap = (result.structuredContent as { periodGaps: Record<string, unknown>[] })
      .periodGaps[0];
    expect(gap).not.toHaveProperty('reporterCode');
    expect(textOf(result)).toContain('**Period gaps:** 2022 (854140).');
  });

  it('catches single-period cross-product gaps and avoids repeating cmdCodesWithoutRecords, reportersWithoutRecords, and unservedPeriods (#87)', async () => {
    previewFake(async (period) => {
      if (period === '2023') return htmlPage();
      return Response.json({
        count: 2,
        data: [
          { ...worldRow('2022'), reporterCode: 842, cmdCode: '84' },
          { ...worldRow('2022'), reporterCode: 704, cmdCode: '85' },
        ],
      });
    });
    const result = await run({
      reporter_code: [842, 704, 999],
      partner_code: 0,
      flow_code: 'X',
      period: ['2022', '2023'],
      cmd_code: ['84', '85', '86'],
    });
    expect(result.structuredContent).toMatchObject({
      cmdCodesWithoutRecords: ['86'],
      reportersWithoutRecords: [{ reporterCode: 999 }],
      unservedPeriods: ['2023'],
      periodGaps: [
        { period: '2022', reporterCode: 842, cmdCodes: ['85'] },
        { period: '2022', reporterCode: 704, cmdCodes: ['84'] },
      ],
    });
    expect(textOf(result)).toContain(
      '**Period gaps:** 2022 reporter 842 (85); 2022 reporter 704 (84).',
    );
  });

  it('supports AG<n>, monthly YYYYMM, zero-value rows, and suppresses periodGaps when truncated or all-empty (#87)', async () => {
    // AG4 + monthly YYYYMM + zero-value row counts as present
    previewFake(async (period) =>
      Response.json({
        count: period === '202201' ? 2 : 1,
        data:
          period === '202201'
            ? [
                { ...worldRow('202201'), reporterCode: 156, cmdCode: '8541', primaryValue: 0 },
                { ...worldRow('202201'), reporterCode: 156, cmdCode: '854140', primaryValue: 0 },
              ]
            : [{ ...worldRow('202202'), reporterCode: 156, cmdCode: '854140', primaryValue: 0 }],
      }),
    );
    const monthly = await run({
      reporter_code: 156,
      partner_code: 0,
      flow_code: 'X',
      period: ['202201', '202202'],
      cmd_code: ['AG4', '854140'],
    });
    expect(monthly.structuredContent).toMatchObject({
      periodGaps: [{ period: '202202', reporterCode: 156, cmdCodes: ['AG4'] }],
    });
    expect(textOf(monthly)).toContain('**Period gaps:** 202202 reporter 156 (AG4).');

    // Truncated suppresses periodGaps
    previewFake(async (period) =>
      Response.json({
        count: period === '2021' ? 500 : 0,
        data:
          period === '2021' ? [{ ...worldRow('2021'), reporterCode: 156, cmdCode: '854140' }] : [],
      }),
    );
    const truncated = await run({
      reporter_code: 156,
      partner_code: 0,
      flow_code: 'X',
      period: ['2021', '2022'],
      cmd_code: ['854140'],
    });
    expect(truncated.structuredContent).toMatchObject({ truncated: true });
    expect(truncated.structuredContent).not.toHaveProperty('periodGaps');
    expect(textOf(truncated)).not.toContain('**Period gaps:**');

    // All-empty suppresses periodGaps
    previewFake(async () => Response.json({ count: 0, data: [] }));
    const empty = await run({
      reporter_code: 156,
      partner_code: 0,
      flow_code: 'X',
      period: ['2021', '2022'],
      cmd_code: ['854140'],
    });
    expect(empty.structuredContent).not.toHaveProperty('periodGaps');
    expect(textOf(empty)).not.toContain('**Period gaps:**');

    // periodGaps is computed over the full retrieval before limit/offset paging
    previewFake(async (period) =>
      Response.json({
        count: period === '2021' ? 2 : 0,
        data:
          period === '2021'
            ? [
                { ...worldRow('2021'), reporterCode: 156, cmdCode: '854140' },
                { ...worldRow('2021'), reporterCode: 156, cmdCode: '854143' },
              ]
            : [],
      }),
    );
    const paged = await run({
      reporter_code: 156,
      partner_code: 0,
      flow_code: 'X',
      period: ['2021', '2022'],
      cmd_code: ['854140', '854143'],
      limit: 1,
      offset: 1,
    });
    expect(paged.structuredContent).toMatchObject({
      shown: 1,
      periodGaps: [{ period: '2022', reporterCode: 156, cmdCodes: ['854140', '854143'] }],
    });
  });
});

describe('getTradeFlowsTool HS edition diagnosis (#89) and all-reporters notice (#88)', () => {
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

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers();
    initComtradeDataService(mockConfig, mockStorage);
    initComtradeReferenceService(mockConfig, mockStorage);
    initComtradeMetaService(mockConfig, mockStorage);
  });

  afterEach(() => {
    getComtradeDataService().dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function run(
    args: z.input<typeof getTradeFlowsTool.input>,
    options?: Parameters<typeof runToolContract>[2],
  ) {
    const pending = runToolContract(getTradeFlowsTool, args, options);
    await vi.runAllTimersAsync();
    return pending;
  }

  function stubRouted(options: {
    preview: (url: URL) => Promise<Response> | Response;
    getDA?: (url: URL) => Promise<Response> | Response;
    failCatalog?: string;
    hangCatalog?: boolean;
    onCatalogStart?: () => void;
  }) {
    const calls = {
      preview: 0,
      getDA: 0,
      getDAUrls: [] as URL[],
      catalogs: [] as string[],
    };
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input));
      if (
        url.pathname.startsWith('/public/v1/preview/') ||
        url.pathname.startsWith('/data/v1/get/')
      ) {
        calls.preview++;
        return options.preview(url);
      }
      if (url.pathname.startsWith('/public/v1/getDA/')) {
        calls.getDA++;
        calls.getDAUrls.push(url);
        if (options.getDA) return options.getDA(url);
        return Response.json({ data: [] });
      }
      if (url.pathname.startsWith('/files/v1/app/reference/')) {
        const file = url.pathname.split('/').at(-1) ?? '';
        calls.catalogs.push(file);
        if (options.hangCatalog) {
          options.onCatalogStart?.();
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
              once: true,
            });
          });
        }
        if (options.failCatalog === file) return new Response('missing', { status: 404 });
        const rows = HS_CATALOG_ROWS[file];
        if (rows) return Response.json({ results: rows });
      }
      throw new Error(`Unexpected fetch ${url.pathname}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    return { calls, fetchMock };
  }

  it('diagnoses missing HS totals in completed periods before paging and excludes other reporter-period pairs', async () => {
    const { calls } = stubRouted({
      preview: (url) =>
        Response.json(
          url.searchParams.get('period') === '2022'
            ? {
                count: 1,
                data: [
                  {
                    ...RECORD_USA_DEU,
                    period: 2022,
                    reporterCode: 842,
                    cmdCode: 'TOTAL',
                    classificationCode: 'H6',
                    motCode: 0,
                    customsCode: 'C00',
                    partner2Code: 0,
                  },
                ],
              }
            : { count: 0, data: [] },
        ),
      getDA: (url) =>
        Response.json({
          data: url.pathname.endsWith('/SS')
            ? [1985, 2022, 1986].map((period) => ({
                reporterCode: 842,
                reporterDesc: 'USA',
                classificationCode: 'S2',
                isOriginalClassification: true,
                period,
              }))
            : [],
        }),
    });
    const result = await run({
      reporter_code: 842,
      flow_code: 'X',
      period: ['1985', '2022'],
      offset: 1,
    });
    expect(result.structuredContent).toMatchObject({
      records: [],
      notice: expect.stringContaining('USA (842) 1985'),
    });
    expect(textOf(result)).toContain('S2 (original)');
    expect(calls.getDAUrls.map((url) => url.searchParams.get('period'))).toEqual(['1985', '1985']);
  });

  it('explains HS edition mismatch for empty China 2022 854140, replaces availability pointer, and keeps #91 partner hint first (#89)', async () => {
    const getda156 = readMetaFixture('getDA-C-A-HS-156-2021-2022.json');
    const { calls } = stubRouted({
      preview: () =>
        new Response(readPreviewFixture('preview-87-chn-2022-854140-x.json'), {
          headers: { 'content-type': 'application/json' },
        }),
      getDA: () => new Response(getda156, { headers: { 'content-type': 'application/json' } }),
    });

    const empty = await run({
      reporter_code: 156,
      partner_code: 0,
      flow_code: 'X',
      period: ['2022'],
      cmd_code: ['854140'],
    });
    expect(calls.preview).toBe(1);
    expect(calls.getDA).toBe(1);
    expect(calls.getDAUrls[0]?.pathname).toBe('/public/v1/getDA/C/A/HS');
    expect(calls.getDAUrls[0]?.searchParams.get('reporterCode')).toBe('156');
    expect(calls.getDAUrls[0]?.searchParams.get('period')).toBe('2022');
    expect(calls.catalogs).toEqual(['H6.json']);
    const expectedSentence =
      'HS 854140 is not listed in H6, used by reporter 156 for 2022. Search H6 with comtrade_search_commodities for the matching code.';
    expect((empty.structuredContent as { notice?: string }).notice).toBe(
      `No trade flow records found for reporter 156, flow=X, periods=[2022]. ${expectedSentence}`,
    );
    expect(textOf(empty)).toContain(expectedSentence);

    // Partner counterpart hint (#91) still comes BEFORE #89 edition sentence
    vi.spyOn(ComtradeReferenceService.prototype, 'getReporterStatus').mockImplementation(
      (code, _periods, role) =>
        role === 'partner' && code === 840
          ? {
              referenceStatus: 'partner_only',
              name: 'United States of America',
              suggestedReporterCode: 842,
              suggestionBasis: 'iso3',
              suggestedReporterName: 'USA',
            }
          : { referenceStatus: 'reporter', name: 'China' },
    );
    const withPartner = await run({
      reporter_code: 156,
      partner_code: 840,
      flow_code: 'X',
      period: ['2022'],
      cmd_code: ['854140'],
    });
    const partnerNotice = (withPartner.structuredContent as { notice?: string }).notice ?? '';
    expect(partnerNotice.indexOf('Retry with partner_code 842.')).toBeGreaterThan(-1);
    expect(partnerNotice.indexOf('Retry with partner_code 842.')).toBeLessThan(
      partnerNotice.indexOf(expectedSentence),
    );
  });

  it('explains multi-period gap for China 2021-2022 854140 with 1 getDA for 2022 only, and reuses returned-row editions with 0 getDA (#89)', async () => {
    const getda156 = readMetaFixture('getDA-C-A-HS-156-2021-2022.json');
    const partial = stubRouted({
      preview: (url) => {
        const period = url.searchParams.get('period');
        return new Response(
          readPreviewFixture(
            period === '2021'
              ? 'preview-87-chn-2021-854140-x.json'
              : 'preview-87-chn-2022-854140-x.json',
          ),
          { headers: { 'content-type': 'application/json' } },
        );
      },
      getDA: () => new Response(getda156, { headers: { 'content-type': 'application/json' } }),
    });
    const gapRes = await run({
      reporter_code: 156,
      partner_code: 0,
      flow_code: 'X',
      period: ['2021', '2022'],
      cmd_code: ['854140'],
    });
    expect(partial.calls.preview).toBe(2);
    expect(partial.calls.getDA).toBe(1);
    expect(partial.calls.getDAUrls[0]?.searchParams.get('period')).toBe('2022');
    expect((gapRes.structuredContent as { notice?: string }).notice).toContain(
      'HS 854140 is not listed in H6, used by reporter 156 for 2022. Search H6 with comtrade_search_commodities for the matching code.',
    );

    // Returned-row edition reuse: 2021 returns H5 (854140), 2022 returns H6 (854143) -> 0 getDA calls!
    const reuse = stubRouted({
      preview: (url) => {
        const period = url.searchParams.get('period');
        return new Response(
          readPreviewFixture(
            period === '2021'
              ? 'preview-87-chn-2021-854140-854143-m.json'
              : 'preview-87-chn-2022-854140-854143-m.json',
          ),
          { headers: { 'content-type': 'application/json' } },
        );
      },
    });
    const reuseRes = await run({
      reporter_code: 156,
      partner_code: 0,
      flow_code: 'M',
      period: ['2021', '2022'],
      cmd_code: ['854140', '854143'],
    });
    expect(reuse.calls.preview).toBe(2);
    expect(reuse.calls.getDA).toBe(0);
    const reuseNotice = (reuseRes.structuredContent as { notice?: string }).notice ?? '';
    expect(reuseNotice).toContain(
      'HS 854143 is not listed in H5, used by reporter 156 for 2021. Search H5 with comtrade_search_commodities for the matching code.',
    );
    expect(reuseNotice).toContain(
      'HS 854140 is not listed in H6, used by reporter 156 for 2022. Search H6 with comtrade_search_commodities for the matching code.',
    );
  });

  it('replaces commodityCoverage editionNotice when cmdCodesWithoutRecords is explained, skips getDA for partner-only reporters, and handles monthly multi-reporter getDA (#89)', async () => {
    // 1. Returned row in H6 (854143), missing 854140 -> replaces generic editionNotice with #89 sentence, 0 getDA
    const cov = stubRouted({
      preview: () =>
        new Response(readPreviewFixture('preview-87-chn-2022-854140-854143-m.json'), {
          headers: { 'content-type': 'application/json' },
        }),
    });
    const covRes = await run({
      reporter_code: 156,
      partner_code: 0,
      flow_code: 'M',
      period: ['2022'],
      cmd_code: ['854140', '854143'],
    });
    expect(cov.calls.getDA).toBe(0);
    const covNotice = (covRes.structuredContent as { notice?: string }).notice ?? '';
    expect(covNotice).toContain(
      'HS 854140 is not listed in H6, used by reporter 156 for 2022. Search H6 with comtrade_search_commodities for the matching code.',
    );
    expect(covNotice).not.toContain('Returned rows use H6. Check the missing selectors');

    // 2. Partner-only reporter 250 -> 0 getDA calls
    vi.spyOn(ComtradeReferenceService.prototype, 'getReporterStatus').mockReturnValue({
      referenceStatus: 'partner_only',
      name: 'Metropolitan France',
      suggestedReporterCode: 251,
      suggestionBasis: 'iso3',
      suggestedReporterName: 'France',
    });
    const po = stubRouted({
      preview: () => Response.json({ count: 0, data: [] }),
    });
    await run({
      reporter_code: 250,
      partner_code: 0,
      flow_code: 'X',
      period: ['2022'],
      cmd_code: ['854140'],
    });
    expect(po.calls.getDA).toBe(0);
    vi.restoreAllMocks();

    // 3. Monthly multi-reporter + multi-period batched getDA (1 call, freqCode=M)
    const monthlyFixture = readMetaFixture('getDA-C-M-HS-156-842-202201-202202.json');
    const monthly = stubRouted({
      preview: () => Response.json({ count: 0, data: [] }),
      getDA: () =>
        new Response(monthlyFixture, { headers: { 'content-type': 'application/json' } }),
    });
    const mRes = await run({
      reporter_code: [156, 842],
      partner_code: 0,
      flow_code: 'X',
      period: ['202201', '202202'],
      cmd_code: ['854140'],
    });
    expect(monthly.calls.getDA).toBe(1);
    expect(monthly.calls.getDAUrls[0]?.pathname).toBe('/public/v1/getDA/C/M/HS');
    expect(monthly.calls.getDAUrls[0]?.searchParams.get('reporterCode')).toBe('156,842');
    expect(monthly.calls.getDAUrls[0]?.searchParams.get('period')).toBe('202201,202202');
    const mNotice = (mRes.structuredContent as { notice?: string }).notice ?? '';
    expect(mNotice).toContain('H6');
    expect(mNotice).toContain('reporter 156 for 202201, 202202');
    expect(mNotice).toContain('reporter 842 for 202201, 202202');
    expect(mNotice).not.toContain('comtrade_get_data_availability');
  });

  it('checks coverage for HS TOTAL and AG only, preserving recovery and cancellation on catalog failures', async () => {
    const getda156 = readMetaFixture('getDA-C-A-HS-156-2021-2022.json');
    const routed = stubRouted({
      preview: () => Response.json({ count: 0, data: [] }),
      getDA: () => new Response(getda156, { headers: { 'content-type': 'application/json' } }),
    });

    for (const args of [
      {
        reporter_code: 156,
        partner_code: 0,
        flow_code: 'X',
        period: ['2022'],
        cmd_code: ['TOTAL'],
      },
      { reporter_code: 156, partner_code: 0, flow_code: 'X', period: ['2022'], cmd_code: ['AG4'] },
      {
        reporter_code: 156,
        partner_code: 0,
        flow_code: 'X',
        period: ['2022'],
        classification: 'S4',
        cmd_code: ['071'],
      },
      {
        reporter_code: 156,
        partner_code: 0,
        flow_code: 'X',
        period: ['2022'],
        classification: 'B5',
        cmd_code: ['111'],
      },
    ] as z.input<typeof getTradeFlowsTool.input>[]) {
      const res = await run(args);
      expect((res.structuredContent as { notice?: string }).notice).toContain(
        'Use comtrade_get_data_availability to check if data exists for this period.',
      );
    }
    expect(routed.calls.getDAUrls.map((url) => url.pathname)).toEqual([
      '/public/v1/getDA/C/A/HS',
      '/public/v1/getDA/C/A/HS',
    ]);

    // Code listed in H6 (090111) -> keeps availability pointer
    const listed = await run({
      reporter_code: 156,
      partner_code: 0,
      flow_code: 'X',
      period: ['2022'],
      cmd_code: ['090111'],
    });
    expect(routed.calls.getDA).toBe(3);
    expect((listed.structuredContent as { notice?: string }).notice).toContain(
      'Use comtrade_get_data_availability to check if data exists for this period.',
    );

    // Period with no dataset in getDA (2025) -> keeps availability pointer
    const noDataset = await run({
      reporter_code: 156,
      partner_code: 0,
      flow_code: 'X',
      period: ['2025'],
      cmd_code: ['854140'],
    });
    expect((noDataset.structuredContent as { notice?: string }).notice).toContain(
      'Use comtrade_get_data_availability to check if data exists for this period.',
    );

    // getDA error degrades cleanly to today's text
    stubRouted({
      preview: () => Response.json({ count: 0, data: [] }),
      getDA: () => new Response('bad', { status: 400 }),
    });
    const degraded = await run({
      reporter_code: 156,
      partner_code: 0,
      flow_code: 'X',
      period: ['2022'],
      cmd_code: ['854140'],
    });
    expect(degraded.isError).not.toBe(true);
    expect((degraded.structuredContent as { notice?: string }).notice).toContain(
      'Use comtrade_get_data_availability to check if data exists for this period.',
    );

    // Caller cancellation during #89 catalog load propagates
    initComtradeDataService(mockConfig, mockStorage);
    initComtradeReferenceService(mockConfig, mockStorage);
    const started = Promise.withResolvers<void>();
    stubRouted({
      preview: () => Response.json({ count: 0, data: [] }),
      getDA: () => new Response(getda156, { headers: { 'content-type': 'application/json' } }),
      hangCatalog: true,
      onCatalogStart: () => started.resolve(),
    });
    const controller = new AbortController();
    const pending = runToolContract(
      getTradeFlowsTool,
      {
        reporter_code: 156,
        partner_code: 0,
        flow_code: 'X',
        period: ['2022'],
        cmd_code: ['854140'],
      },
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

  it('checks all areas for SITC independently of subset-edition notices and propagates cancellation (#88)', async () => {
    const subset = stubRouted({
      preview: (url) =>
        Response.json({
          count: 1,
          data: [
            {
              reporterCode: 156,
              partnerCode: 0,
              flowCode: 'X',
              cmdCode: url.searchParams.get('cmdCode') ?? '854143',
              period: '2022',
              classificationCode: 'H6',
              primaryValue: 100,
              motCode: 0,
              customsCode: 'C00',
              partner2Code: 0,
            },
          ],
        }),
    });
    const subsetRes = await run({
      partner_code: 0,
      flow_code: 'X',
      period: ['2022'],
      cmd_code: ['854143'],
    });
    expect(subset.calls.getDAUrls.map((url) => url.pathname.split('/').at(-1))).toEqual([
      'HS',
      'S1',
      'S2',
      'S3',
      'S4',
    ]);
    const subsetNotice = (subsetRes.structuredContent as { notice?: string }).notice ?? '';
    expect(subsetNotice).toContain('H6');
    expect(subsetNotice).toContain('other HS editions');
    expect(textOf(subsetRes)).toContain(subsetNotice);

    // Universal codes still require a check for SITC-only reporters.
    const universalRes = await run({
      partner_code: 0,
      flow_code: 'X',
      period: ['2022'],
      cmd_code: ['090111'],
    });
    expect(subset.calls.getDA).toBe(10);
    expect((universalRes.structuredContent as { notice?: string }).notice).toBeUndefined();

    // Catalog failure -> trade data returns, notice omitted
    initComtradeReferenceService(mockConfig, mockStorage);
    const failed = stubRouted({
      preview: () =>
        Response.json({
          count: 1,
          data: [
            {
              reporterCode: 156,
              partnerCode: 0,
              flowCode: 'X',
              cmdCode: '854143',
              period: '2022',
              classificationCode: 'H6',
              primaryValue: 100,
              motCode: 0,
              customsCode: 'C00',
              partner2Code: 0,
            },
          ],
        }),
      failCatalog: 'H5.json',
    });
    const failRes = await run({
      partner_code: 0,
      flow_code: 'X',
      period: ['2022'],
      cmd_code: ['854143'],
    });
    expect(failed.calls.getDA).toBe(5);
    expect(failRes.isError).not.toBe(true);
    expect((failRes.structuredContent as { notice?: string }).notice).toBeUndefined();

    // Caller cancellation propagates
    initComtradeDataService(mockConfig, mockStorage);
    initComtradeReferenceService(mockConfig, mockStorage);
    const started = Promise.withResolvers<void>();
    stubRouted({
      preview: () =>
        Response.json({
          count: 1,
          data: [
            {
              reporterCode: 156,
              partnerCode: 0,
              flowCode: 'X',
              cmdCode: '854143',
              period: '2022',
              classificationCode: 'H6',
              primaryValue: 100,
              motCode: 0,
              customsCode: 'C00',
              partner2Code: 0,
            },
          ],
        }),
      hangCatalog: true,
      onCatalogStart: () => started.resolve(),
    });
    const controller = new AbortController();
    const pending = runToolContract(
      getTradeFlowsTool,
      { partner_code: 0, flow_code: 'X', period: ['2022'], cmd_code: ['854143'] },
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
