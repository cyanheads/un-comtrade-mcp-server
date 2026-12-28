/**
 * @fileoverview Tests for the get-data-availability tool.
 * @module tests/tools/get-data-availability.tool.test
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, getEnrichment } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDataAvailabilityTool } from '@/mcp-server/tools/definitions/get-data-availability.tool.js';
import {
  ComtradeMetaService,
  initComtradeMetaService,
} from '@/services/comtrade-meta/comtrade-meta-service.js';
import {
  ComtradeReferenceService,
  initComtradeReferenceService,
} from '@/services/comtrade-reference/comtrade-reference-service.js';
import type { ReporterStatus } from '@/services/comtrade-reference/types.js';
import { runToolContract } from '../run-tool-contract.js';

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'comtrade-meta');
const readFixture = (name: string) => readFileSync(join(FIXTURES, name), 'utf8');
const textOf = (run: { content?: unknown[] }) =>
  (run.content ?? []).map((block) => (block as { text: string }).text).join('\n');

const mockConfig = {} as Parameters<typeof initComtradeMetaService>[0];
const mockStorage = {} as Parameters<typeof initComtradeMetaService>[1];

const AVAILABILITY_RECORD = {
  reporterCode: 840,
  reporterDesc: 'United States of America',
  period: '2022',
  freqCode: 'A' as const,
  classificationCode: 'HS',
  typeCode: 'C' as const,
  totalRecords: 250_000,
  firstReleased: '2023-03-15',
  lastReleased: '2024-05-20',
};

describe('getDataAvailabilityTool', () => {
  let availMock: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    initComtradeMetaService(mockConfig, mockStorage);
    // An unloaded index classifies every code as unknown, leaving the generic notice in place.
    initComtradeReferenceService(mockConfig, mockStorage);
    availMock = vi
      .spyOn(ComtradeMetaService.prototype, 'getDataAvailability')
      .mockResolvedValue([AVAILABILITY_RECORD]);
  });
  afterEach(() => vi.restoreAllMocks());

  it('returns availability records for valid input', async () => {
    const ctx = createMockContext({ errors: getDataAvailabilityTool.errors });
    const input = getDataAvailabilityTool.input.parse({
      reporter_code: 840,
      period: '2022',
    });
    const result = await getDataAvailabilityTool.handler(input, ctx);
    expect(result.datasets).toHaveLength(1);
    expect(result.datasets[0]?.reporterCode).toBe(840);
    expect(result.datasets[0]?.period).toBe('2022');
    expect(result.totalDatasets).toBe(1);
  });

  it('preserves blank classification defaults and independent release fields on both surfaces', async () => {
    for (const [type_code, classificationCode] of [
      ['C', 'HS'],
      ['S', 'EB'],
    ] as const) {
      availMock.mockResolvedValue([{ ...AVAILABILITY_RECORD, firstReleased: undefined }]);
      const run = await runToolContract(getDataAvailabilityTool, { type_code, classification: '' });
      expect(run.isError).not.toBe(true);
      expect(availMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ classificationCode }),
        expect.anything(),
        expect.any(Number),
      );
      expect(run.structuredContent).toMatchObject({ datasets: [{ lastReleased: '2024-05-20' }] });
      expect(JSON.stringify(run.content)).toContain('2024-05-20');
      expect(JSON.stringify(run.content)).not.toContain('2023-03-15');
    }
  });

  it('passes type_code and classification to the service', async () => {
    const ctx = createMockContext({ errors: getDataAvailabilityTool.errors });
    const input = getDataAvailabilityTool.input.parse({
      type_code: 'S',
      classification: 'EB10',
    });
    await getDataAvailabilityTool.handler(input, ctx);
    expect(availMock).toHaveBeenCalledWith(
      expect.objectContaining({
        typeCode: 'S',
        classificationCode: 'EB10',
      }),
      expect.anything(),
      expect.any(Number),
    );
  });

  it('walks stable pages across reordered upstream rows and distinguishes past-end from no matches', async () => {
    const rows = [5, 1, 4, 2, 3].map((reporterCode) => ({ ...AVAILABILITY_RECORD, reporterCode }));
    const seen: number[] = [];
    for (const [offset, expected, nextOffset] of [
      [0, [1, 2], 2],
      [2, [3, 4], 4],
      [4, [5], undefined],
      [5, [], undefined],
      [8, [], undefined],
    ] as const) {
      availMock.mockResolvedValue(offset % 4 === 0 ? rows : rows.toReversed());
      const run = await runToolContract(getDataAvailabilityTool, { limit: 2, offset });
      expect(run.isError).not.toBe(true);
      expect(run.structuredContent).toMatchObject({
        totalDatasets: 5,
        offset,
        shown: expected.length,
      });
      const page = getDataAvailabilityTool.output.parse(run.structuredContent);
      expect(page.datasets.map((row) => row.reporterCode)).toEqual(expected);
      expect(page.nextOffset).toBe(nextOffset);
      seen.push(...page.datasets.map((row) => row.reporterCode));
      const text = JSON.stringify(run.content);
      expect(text).toContain(`**Offset:** ${offset}`);
      expect(text).toContain(`**Shown:** ${expected.length}`);
      expect(text).not.toContain('No data availability records found');
      if (nextOffset !== undefined) expect(text).toContain(`offset=${nextOffset}`);
      else expect(text).not.toContain('Continue with');
      const index =
        'This index covers HS. Use classification "SS" to browse all published SITC editions.';
      const notice =
        offset >= 5
          ? `This offset is past the end of the matching datasets. The largest offset that returns a row is 4. ${index}`
          : index;
      expect(run.structuredContent).toMatchObject({ notice });
      expect(textOf(run)).toContain(notice);
    }
    expect(seen).toEqual([1, 2, 3, 4, 5]);
  });

  it('reports one classification-specific error for malformed identifiers', () => {
    const result = getDataAvailabilityTool.input.safeParse({ classification: 'H-6' });
    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        path: ['classification'],
        message:
          'Use a classification identifier containing letters and digits, such as HS, B4, B5, or EB10.',
      }),
    ]);
  });

  it('defaults to 50 rows and permits a requested limit beyond the default', async () => {
    availMock.mockResolvedValue(
      Array.from({ length: 51 }, (_, reporterCode) => ({ ...AVAILABILITY_RECORD, reporterCode })),
    );
    for (const [args, shown, truncated] of [
      [{}, 50, true],
      [{ limit: 1000 }, 51, false],
    ] as const) {
      const run = await runToolContract(getDataAvailabilityTool, args);
      expect(run.structuredContent).toMatchObject({
        totalDatasets: 51,
        offset: 0,
        shown,
        truncated,
      });
      expect(JSON.stringify(run.content)).toContain(`**Partial page:** ${truncated}`);
      expect(getDataAvailabilityTool.output.parse(run.structuredContent).datasets).toHaveLength(
        shown,
      );
      expect(JSON.stringify(run.content)).toContain(`**Shown:** ${shown}`);
    }
    expect(getDataAvailabilityTool.annotations?.openWorldHint).toBe(true);
  });

  it('pages by reporter and newest period, then classification, trade type and frequency', async () => {
    const variations = [
      { period: '2023', classificationCode: 'HS', typeCode: 'C', freqCode: 'A' },
      { period: '2022', classificationCode: 'HS', typeCode: 'S', freqCode: 'M' },
      { period: '2022', classificationCode: 'HS', typeCode: 'S', freqCode: 'A' },
      { period: '2022', classificationCode: 'HS', typeCode: 'C', freqCode: 'A' },
      { period: '2022', classificationCode: 'H6', typeCode: 'C', freqCode: 'A' },
    ] as const;
    const rows = variations.map((values) => ({ ...AVAILABILITY_RECORD, ...values }));
    rows.push({
      ...AVAILABILITY_RECORD,
      reporterCode: 156,
      reporterDesc: 'China',
      period: '2022',
      classificationCode: 'HS',
    });
    const seen: string[] = [];
    for (const offset of [0, 2, 4]) {
      availMock.mockResolvedValue(offset === 2 ? rows.toReversed() : rows);
      const run = await runToolContract(getDataAvailabilityTool, { limit: 2, offset });
      const page = getDataAvailabilityTool.output.parse(run.structuredContent);
      expect(page.datasets.length).toBeGreaterThan(0);
      for (const row of page.datasets) {
        const key = `${row.reporterCode}/${row.period}/${row.classificationCode}/${row.typeCode}/${row.freqCode}`;
        seen.push(key);
        expect(JSON.stringify(run.content)).toContain(
          `(${row.reporterCode}) | ${row.period} | ${row.classificationCode} | freq:${row.freqCode} | typeCode:${row.typeCode}`,
        );
      }
    }
    expect(seen).toEqual([
      '156/2022/HS/C/A',
      '840/2023/HS/C/A',
      '840/2022/H6/C/A',
      '840/2022/HS/C/A',
      '840/2022/HS/S/A',
      '840/2022/HS/S/M',
    ]);
  });

  it.each([{ limit: 0 }, { limit: -1 }, { limit: 1.5 }, { offset: -1 }, { offset: 0.5 }])(
    'rejects invalid page input %j on both surfaces',
    async (args) => {
      const run = await runToolContract(getDataAvailabilityTool, args);
      expect(run.isError).toBe(true);
      expect(run.structuredContent).toMatchObject({ error: { code: -32602 } });
      expect(JSON.stringify(run.content)).toContain('error');
      expect(availMock).not.toHaveBeenCalled();
    },
  );

  it('returns the no-match recovery notice on both surfaces without continuation', async () => {
    availMock.mockResolvedValue([]);
    const run = await runToolContract(getDataAvailabilityTool, { reporter_code: 999 });
    expect(run.structuredContent).toMatchObject({
      datasets: [],
      totalDatasets: 0,
      offset: 0,
      shown: 0,
      notice: expect.stringContaining('Try a different reporter'),
    });
    expect(JSON.stringify(run.content)).toContain('Try a different reporter');
    expect(JSON.stringify(run.content)).not.toContain('Continue with');
  });

  it('returns notice when no records found', async () => {
    availMock.mockResolvedValue([]);
    const ctx = createMockContext({ errors: getDataAvailabilityTool.errors });
    const input = getDataAvailabilityTool.input.parse({
      reporter_code: 999,
      period: '1900',
    });
    const result = await getDataAvailabilityTool.handler(input, ctx);
    expect(result.datasets).toHaveLength(0);
    expect(result.totalDatasets).toBe(0);
    expect(getEnrichment(ctx).notice).toBeDefined();
    expect(getEnrichment(ctx).notice).toContain('999');
  });

  it('names reporter 0 in the empty notice on both surfaces', async () => {
    availMock.mockResolvedValue([]);
    const run = await runToolContract(getDataAvailabilityTool, {
      reporter_code: 0,
      period: '2022',
    });
    const notice =
      'No data availability records found for reporter 0, period 2022, classification HS. Try a different reporter, period, or classification.';
    expect(run.structuredContent).toMatchObject({ datasets: [], notice });
    expect(JSON.stringify(run.content)).toContain(notice);
  });

  it('omits optional fields when absent in upstream response', async () => {
    availMock.mockResolvedValue([
      {
        reporterCode: 840,
        reporterDesc: 'United States of America',
        period: '2022',
        freqCode: 'A' as const,
        classificationCode: 'HS',
        typeCode: 'C' as const,
        // Counts and release dates omitted
      },
    ]);
    const ctx = createMockContext({ errors: getDataAvailabilityTool.errors });
    const input = getDataAvailabilityTool.input.parse({ reporter_code: 840 });
    const result = await getDataAvailabilityTool.handler(input, ctx);
    expect(result.datasets[0]).not.toHaveProperty('totalRecords');
    expect(result.datasets[0]).not.toHaveProperty('publicationDate');
    expect(result.datasets[0]).not.toHaveProperty('firstReleased');
    expect(result.datasets[0]).not.toHaveProperty('lastReleased');
  });

  it('formats output with all key fields', () => {
    const output = {
      datasets: [AVAILABILITY_RECORD],
      totalDatasets: 1,
      truncated: false,
      offset: 0,
      shown: 1,
    };
    const blocks = getDataAvailabilityTool.format!(output);
    expect(blocks[0]?.type).toBe('text');
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('840');
    expect(text).toContain('United States of America');
    expect(text).toContain('2022');
    expect(text).toContain('HS');
    expect(text).toContain('C');
    expect(text).toContain('250,000');
    expect(text).toContain('2023-03-15');
    expect(text).toContain('2024-05-20');
  });
});

describe('getDataAvailabilityTool partner-only reporters', () => {
  const statuses = new Map<number, ReporterStatus>([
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
  beforeEach(() => {
    initComtradeMetaService(mockConfig, mockStorage);
    initComtradeReferenceService(mockConfig, mockStorage);
    vi.spyOn(ComtradeReferenceService.prototype, 'getReporterStatus').mockImplementation(
      (code) => statuses.get(code) ?? { referenceStatus: 'unknown' },
    );
    vi.spyOn(ComtradeMetaService.prototype, 'getDataAvailability').mockResolvedValue([]);
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([
    [
      250,
      'No data availability records found for reporter 250, period 2022, classification HS. Reporter 250 (Metropolitan France) is a partner-only code in UN Comtrade reference data; reporter 251 (France) shares its ISO-3 identity. Retry with reporter_code 251.',
    ],
    [
      356,
      'No data availability records found for reporter 356, period 2022, classification HS. Reporter 356 (India (...1974)) is not valid for the requested period in UN Comtrade reference data; reporter 699 (India) shares its ISO-3 identity. Retry with reporter_code 699.',
    ],
    [
      158,
      'No data availability records found for reporter 158, period 2022, classification HS. Reporter 158 (Taiwan, Province of China) is a partner-only code in UN Comtrade reference data; UN Comtrade publishes its trade under reporter 490 (Other Asia, nes). Retry with reporter_code 490.',
    ],
    [
      0,
      'No data availability records found for reporter 0, period 2022, classification HS. Reporter 0 (World) is a partner-only code in UN Comtrade reference data and has no reporter-valid counterpart. Find a reporter with comtrade_lookup_countries using role "reporter".',
    ],
  ])(
    'names partner-only reporter %s and its counterpart on both surfaces',
    async (code, notice) => {
      const run = await runToolContract(getDataAvailabilityTool, {
        reporter_code: code,
        period: '2022',
      });
      expect(run.structuredContent).toMatchObject({ datasets: [], totalDatasets: 0, notice });
      expect(
        (run.content ?? []).map((block) => (block as { text: string }).text).join('\n'),
      ).toContain(`> ${notice}`);
    },
  );

  it('uses expired wording without a period and forwards period when supplied', async () => {
    const lookup = vi.mocked(ComtradeReferenceService.prototype.getReporterStatus);
    const noPeriod = await runToolContract(getDataAvailabilityTool, { reporter_code: 356 });
    expect(lookup).toHaveBeenCalledWith(356, undefined);
    const expiredNotice =
      'No data availability records found for reporter 356, classification HS. Reporter 356 (India (...1974)) is an expired code in UN Comtrade reference data; reporter 699 (India) shares its ISO-3 identity. Retry with reporter_code 699.';
    expect(noPeriod.structuredContent).toMatchObject({ datasets: [], notice: expiredNotice });
    expect(JSON.stringify(noPeriod.content)).toContain(expiredNotice);

    lookup.mockClear();
    await runToolContract(getDataAvailabilityTool, { reporter_code: 356, period: '2023' });
    expect(lookup).toHaveBeenCalledWith(356, ['2023']);
  });

  it('leaves Taiwan services reporter coverage open on both surfaces', async () => {
    const result = await runToolContract(getDataAvailabilityTool, {
      type_code: 'S',
      reporter_code: 158,
    });
    const notice =
      'No data availability records found for reporter 158, classification EB. Try a different reporter, period, or classification.';
    expect(result.structuredContent).toMatchObject({ datasets: [], notice });
    expect(JSON.stringify(result.content)).toContain(notice);
  });

  it('keeps availability rows for a partner-only code without a notice', async () => {
    vi.mocked(ComtradeMetaService.prototype.getDataAvailability).mockResolvedValue([
      { ...AVAILABILITY_RECORD, reporterCode: 250, reporterDesc: 'France' },
    ]);
    const run = await runToolContract(getDataAvailabilityTool, { reporter_code: 250 });
    expect(run.structuredContent).toMatchObject({ datasets: [{ reporterCode: 250 }] });
    expect(run.structuredContent).not.toHaveProperty('notice');
  });
});

describe('getDataAvailabilityTool against the availability endpoint', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
  beforeEach(() => {
    initComtradeMetaService(mockConfig, mockStorage);
    initComtradeReferenceService(mockConfig, mockStorage);
    fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.hostname !== 'comtradeapi.un.org') throw new Error(`Unexpected fetch ${url.href}`);
      return Response.json({ data: [] });
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    { reporterCode: 842, classificationCode: 'H5' },
    { reporterCode: 842, period: ' ', classificationCode: 'H5' },
    { period: '2021', classificationCode: 'H5' },
  ])('rejects an ambiguous dataset identity before inferring gaps (%j)', async (sparse) => {
    fetchMock.mockImplementation(async () =>
      Response.json({
        data: [{ reporterCode: 842, period: 2022, classificationCode: 'H6' }, sparse],
      }),
    );
    const run = await runToolContract(getDataAvailabilityTool, {
      reporter_code: [842, 276],
      period: ['2021', '2022'],
    });
    expect(run.structuredContent).toMatchObject({
      error: { data: { reason: 'invalid_upstream_response' } },
    });
    expect(textOf(run)).toContain('invalid_upstream_response');
    expect(textOf(run)).not.toMatch(/Missing periods|Reporters without records/);
  });

  it('recovers omitted keys only from a unique selector on both surfaces', async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ data: [{ classificationCode: 'H6' }] }),
    );
    const run = await runToolContract(getDataAvailabilityTool, {
      reporter_code: [276, '276'],
      period: ['2022', '2022'],
    });
    expect(run.structuredContent).toMatchObject({
      datasets: [{ reporterCode: 276, period: '2022' }],
    });
    expect(run.structuredContent).not.toHaveProperty('reportersWithoutRecords');
    expect(textOf(run)).toContain('(276) | 2022');
  });

  it('preserves the HS page if SITC stalls and propagates cancellation during the same read', async () => {
    vi.useFakeTimers();
    try {
      const args = { reporter_code: 842, period: ['1985', '2022'] };
      for (const cancel of [false, true]) {
        const controller = new AbortController();
        const started = Promise.withResolvers<void>();
        fetchMock.mockImplementation(async (input, init) => {
          if (new URL(String(input)).pathname.endsWith('/HS'))
            return Response.json({
              data: [{ reporterCode: 842, period: 2022, classificationCode: 'H6' }],
            });
          started.resolve();
          return new Promise<Response>((_, reject) =>
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
              once: true,
            }),
          );
        });
        const pending = runToolContract(getDataAvailabilityTool, args, {
          context: { signal: controller.signal },
        });
        await started.promise;
        if (cancel) controller.abort(new DOMException('Cancelled by caller', 'AbortError'));
        else await vi.advanceTimersByTimeAsync(10_001);
        const run = await pending;
        if (cancel) {
          expect(run.structuredContent).toMatchObject({
            error: { code: JsonRpcErrorCode.RequestCancelled },
          });
          expect(textOf(run)).toContain('Cancelled by caller');
        } else {
          expect(run.structuredContent).toMatchObject({
            datasets: [{ classificationCode: 'H6' }],
            notice: expect.stringContaining('Could not check SITC'),
          });
          expect(textOf(run)).toContain('Could not check SITC');
        }
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses all HS rows once for SITC guidance, excluding original HS and unrelated years even past the last page', async () => {
    fetchMock.mockImplementation(async (input) => {
      const edition = new URL(String(input)).pathname.split('/').at(-1);
      const germany = { reporterCode: 276, reporterDesc: 'Germany', period: 2022 };
      const iraq = { reporterCode: 368, reporterDesc: 'Iraq', period: 2006 };
      return Response.json({
        data:
          edition === 'HS'
            ? [{ ...germany, classificationCode: 'H6', isOriginalClassification: true }]
            : edition === 'S4'
              ? [{ ...germany, classificationCode: 'S4', isOriginalClassification: false }]
              : edition === 'S3'
                ? [
                    { ...iraq, classificationCode: 'S3' },
                    { ...iraq, period: 2005, classificationCode: 'S3' },
                  ]
                : [],
      });
    });
    const run = await runToolContract(getDataAvailabilityTool, {
      period: ['2006', '2022'],
      offset: 1,
    });
    expect(run.structuredContent).toMatchObject({
      datasets: [],
      totalDatasets: 1,
      notice: expect.stringContaining('Iraq (368)'),
    });
    expect(textOf(run)).toContain('S3 (origin unknown)');
    expect(textOf(run)).toContain('past the end');
    expect(textOf(run)).not.toMatch(/2005|S4|classification: "SS"/);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it.each([
    [{}, 'EB', 'EB02'],
    [{ classification: '  ' }, 'EB', 'EB02'],
    [{ classification: ' eb ' }, 'EB', 'EB02'],
    [{ classification: ' eb10 ' }, 'EB10', undefined],
    [{ classification: ' eb02 ' }, 'EB02', 'EB02'],
  ] as const)('requests Jordan 2023 services with %j as %s', async (args, series, edition) => {
    // Captured getDA/S/A/EB and EB02 list the EB02 dataset. EB10 returned an empty array.
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      return Response.json({
        data: url.pathname.endsWith('/EB10')
          ? []
          : [
              {
                reporterCode: 400,
                reporterDesc: 'Jordan',
                period: 2023,
                classificationCode: 'EB02',
                isOriginalClassification: true,
                totalRecords: 49,
              },
            ],
      });
    });
    const result = await runToolContract(getDataAvailabilityTool, {
      reporter_code: 400,
      period: '2023',
      type_code: 'S',
      ...args,
    });
    expect(result.isError).not.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.pathname).toBe(`/public/v1/getDA/S/A/${series}`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ reporterCode: '400', period: '2023' });
    const text = JSON.stringify(result.content);
    if (edition === undefined) {
      const notice =
        'No data availability records found for reporter 400, period 2023, classification EB10. Try a different reporter, period, or classification.';
      expect(result.structuredContent).toMatchObject({ datasets: [], notice });
      expect(text).toContain(notice);
    } else {
      expect(result.structuredContent).toMatchObject({
        datasets: [{ classificationCode: edition, totalRecords: 49 }],
      });
      expect(text).toContain(`400) | 2023 | ${edition}`);
      expect(text).toContain('Records: 49');
    }
  });

  it.each([
    ['C', 'HS'],
    ['S', 'EB'],
  ] as const)(
    'preserves %s classification origin where supplied on both surfaces',
    async (type_code, classificationCode) => {
      fetchMock.mockImplementation(async () =>
        Response.json({
          data: [
            { reporterCode: 1, period: 2023, classificationCode, isOriginalClassification: true },
            { reporterCode: 2, period: 2023, classificationCode, isOriginalClassification: false },
            { reporterCode: 3, period: 2023, classificationCode, isOriginalClassification: null },
            { reporterCode: 4, period: 2023, classificationCode },
          ],
        }),
      );
      const args = { type_code, classification: classificationCode, limit: 2 };
      const first = await runToolContract(getDataAvailabilityTool, args);
      expect(first.structuredContent).toMatchObject({
        datasets: [
          { reporterCode: 1, classificationCode, isOriginalClassification: true },
          { reporterCode: 2, classificationCode, isOriginalClassification: false },
        ],
        nextOffset: 2,
      });
      expect(JSON.stringify(first.content)).toContain('isOriginalClassification: true');
      expect(JSON.stringify(first.content)).toContain('isOriginalClassification: false');
      const last = await runToolContract(getDataAvailabilityTool, { ...args, offset: 2 });
      expect(last.structuredContent).toMatchObject({
        datasets: [
          { reporterCode: 3, classificationCode },
          { reporterCode: 4, classificationCode },
        ],
      });
      expect(last.structuredContent).not.toHaveProperty('datasets.0.isOriginalClassification');
      expect(last.structuredContent).not.toHaveProperty('datasets.1.isOriginalClassification');
      expect(JSON.stringify(last.content)).not.toContain('isOriginalClassification');
    },
  );

  it.each([
    [{ reporter_code: 842, period: '202401' }, '/public/v1/getDA/C/M/HS'],
    [{ reporter_code: 842, period: '2022' }, '/public/v1/getDA/C/A/HS'],
    [{ reporter_code: 842 }, '/public/v1/getDA/C/A/HS'],
    [{ reporter_code: 842, freq: 'M' }, '/public/v1/getDA/C/M/HS'],
  ])('requests %j at %s', async (args, pathname) => {
    const run = await runToolContract(getDataAvailabilityTool, args);
    expect(run.isError).not.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(new URL(String(fetchMock.mock.calls[1]?.[0])).pathname).toBe(
      pathname.replace('/HS', '/SS'),
    );
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.pathname).toBe(pathname);
    expect(url.searchParams.get('period')).toBe('period' in args ? args.period : null);
  });

  it('rejects an explicit frequency that disagrees with the period before any request', async () => {
    const run = await runToolContract(getDataAvailabilityTool, {
      reporter_code: 842,
      period: '202401',
      freq: 'A',
    });
    expect(run.isError).toBe(true);
    expect(run.structuredContent).toMatchObject({ error: { code: -32602 } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps only SITC editions from a mixed reporter response, including both original and converted rows', async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({
        data: [
          ...['B4', 'B5', 'H6', 'S4'].map((classificationCode) => ({
            reporterCode: 276,
            period: 2022,
            classificationCode,
          })),
          {
            reporterCode: 842,
            period: 1985,
            classificationCode: 'S2',
            isOriginalClassification: true,
          },
          {
            reporterCode: 842,
            period: 1985,
            classificationCode: 'S1',
            isOriginalClassification: false,
          },
        ],
      }),
    );
    const run = await runToolContract(getDataAvailabilityTool, {
      classification: ' ss ',
      reporter_code: [842, 276],
    });
    expect(run.structuredContent).toMatchObject({
      totalDatasets: 3,
      datasets: [
        { classificationCode: 'S4' },
        { classificationCode: 'S1', isOriginalClassification: false },
        { classificationCode: 'S2', isOriginalClassification: true },
      ],
    });
    expect(textOf(run)).toContain('276) | 2022 | S4');
    expect(textOf(run)).not.toMatch(/H6|B4|B5/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('computes missing pairs across the filtered union before paging and separates absent reporters', async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({
        data: [
          { reporterCode: 276, period: 2022, classificationCode: 'S4' },
          { reporterCode: 276, period: 1995, classificationCode: 'H0' },
          { reporterCode: 842, period: 1995, classificationCode: 'S2' },
          { reporterCode: 842, period: 1995, classificationCode: 'S1' },
          { reporterCode: 56, period: 2022, classificationCode: 'H6' },
        ],
      }),
    );
    for (const offset of [0, 1, 2, 3]) {
      const run = await runToolContract(getDataAvailabilityTool, {
        classification: 'SS',
        reporter_code: [276, 842, 56, 276],
        period: ['1995', '2022', '1995'],
        limit: 1,
        offset,
      });
      expect(run.structuredContent).toMatchObject({
        totalDatasets: 3,
        shown: offset === 3 ? 0 : 1,
        reportersWithoutRecords: [{ reporterCode: 56 }],
        periodGaps: [
          { reporterCode: 276, period: '1995' },
          { reporterCode: 842, period: '2022' },
        ],
      });
      expect(textOf(run)).toContain('276 (1995)');
      expect(textOf(run)).toContain('842 (2022)');
    }
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(Object.fromEntries(new URL(String(fetchMock.mock.calls[0]?.[0])).searchParams)).toEqual({
      period: '1995,2022',
      reporterCode: '276,842,56',
    });
  });

  it.each([
    [{ type_code: 'S' }, ['2012', '2013'], 'S/A/EB'],
    [{ classification: 'S2' }, ['202201', '202202'], 'C/M/S2'],
  ] as const)(
    'checks %j periods together and only diagnoses gaps for explicit reporters',
    async (args, period, path) => {
      fetchMock.mockImplementation(async () =>
        Response.json({ data: [{ reporterCode: 276, period: period[0] }] }),
      );
      const run = await runToolContract(getDataAvailabilityTool, {
        ...args,
        period: [...period],
        reporter_code: 276,
      });
      expect(run.structuredContent).toMatchObject({
        periodGaps: [{ reporterCode: 276, period: period[1] }],
      });
      expect(textOf(run)).toContain(`276 (${period[1]})`);
      expect(new URL(String(fetchMock.mock.calls[0]?.[0])).pathname).toBe(
        `/public/v1/getDA/${path}`,
      );
      const all = await runToolContract(getDataAvailabilityTool, { ...args, period: [...period] });
      expect(all.isError).not.toBe(true);
      expect(all.structuredContent).not.toHaveProperty('periodGaps');
    },
  );

  it.each([
    { period: [] },
    { period: ['2022', '202201'] },
    { period: ['202201'], freq: 'A' },
    { period: ['202213'] },
  ])('rejects %j before I/O', async (args) => {
    const run = await runToolContract(getDataAvailabilityTool, args);
    expect(run.structuredContent).toMatchObject({ error: { code: -32602 } });
    expect(textOf(run)).toContain('period');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('getDataAvailabilityTool multi-reporter queries (#96)', () => {
  const statuses = new Map<number, ReporterStatus>([
    [32, { referenceStatus: 'reporter', name: 'Argentina' }],
    [152, { referenceStatus: 'reporter', name: 'Chile' }],
    [156, { referenceStatus: 'reporter', name: 'China' }],
    [704, { referenceStatus: 'reporter', name: 'Viet Nam' }],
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
      158,
      {
        referenceStatus: 'partner_only',
        name: 'Taiwan, Province of China',
        suggestedReporterCode: 490,
        suggestionBasis: 'published_under',
        suggestedReporterName: 'Other Asia, nes',
      },
    ],
  ]);

  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(() => {
    initComtradeMetaService(mockConfig, mockStorage);
    initComtradeReferenceService(mockConfig, mockStorage);
    vi.spyOn(ComtradeReferenceService.prototype, 'getReporterStatus').mockImplementation(
      (code) => statuses.get(code) ?? { referenceStatus: 'unknown' },
    );
    fetchMock = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response(readFixture('getDA-C-A-HS-152-32-156-704-2025.json'), {
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('sends one deduplicated HS call and checks SITC only for the missing reporter', async () => {
    const run = await runToolContract(getDataAvailabilityTool, {
      reporter_code: [152, 32, 152, 156, 704],
      period: '2025',
    });
    expect(run.isError).not.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const sitc = new URL(String(fetchMock.mock.calls[1]?.[0]));
    expect(sitc.pathname).toBe('/public/v1/getDA/C/A/SS');
    expect(sitc.searchParams.get('reporterCode')).toBe('704');
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.pathname).toBe('/public/v1/getDA/C/A/HS');
    expect(url.searchParams.get('reporterCode')).toBe('152,32,156,704');
    expect(url.searchParams.get('period')).toBe('2025');

    const output = getDataAvailabilityTool.output.parse(run.structuredContent);
    expect(output.datasets.map((d) => d.reporterCode)).toEqual([32, 152, 156]);
    expect(run.structuredContent).toMatchObject({
      reportersWithoutRecords: [
        { reporterCode: 704, name: 'Viet Nam', referenceStatus: 'reporter' },
      ],
    });
    expect(textOf(run)).toContain('**Reporters without records:** 704 Viet Nam (reporter).');
  });

  it('computes reportersWithoutRecords over the full response before limit/offset paging and on past-end offsets', async () => {
    const paged = await runToolContract(getDataAvailabilityTool, {
      reporter_code: [152, 32, 156, 704],
      period: '2025',
      limit: 1,
      offset: 0,
    });
    expect(paged.structuredContent).toMatchObject({
      totalDatasets: 3,
      truncated: true,
      shown: 1,
      nextOffset: 1,
      reportersWithoutRecords: [
        { reporterCode: 704, name: 'Viet Nam', referenceStatus: 'reporter' },
      ],
    });
    expect(textOf(paged)).toContain('**Reporters without records:** 704 Viet Nam (reporter).');

    const pastEnd = await runToolContract(getDataAvailabilityTool, {
      reporter_code: [152, 32, 156, 704],
      period: '2025',
      offset: 5,
    });
    expect(pastEnd.structuredContent).toMatchObject({
      datasets: [],
      totalDatasets: 3,
      reportersWithoutRecords: [
        { reporterCode: 704, name: 'Viet Nam', referenceStatus: 'reporter' },
      ],
      notice: expect.stringContaining('past the end'),
    });
    expect(textOf(pastEnd)).toContain('**Reporters without records:** 704 Viet Nam (reporter).');
  });

  it('populates reportersWithoutRecords with suggestedReporterCode and plural notice on empty array results', async () => {
    fetchMock.mockImplementation(async () => Response.json({ data: [] }));
    const goods = await runToolContract(getDataAvailabilityTool, {
      reporter_code: [356, 250, 158, 999, 356],
      period: '2023',
    });
    expect(goods.isError).not.toBe(true);
    expect(goods.structuredContent).toMatchObject({
      datasets: [],
      totalDatasets: 0,
      reportersWithoutRecords: [
        {
          reporterCode: 356,
          name: 'India (...1974)',
          referenceStatus: 'reporter',
          suggestedReporterCode: 699,
        },
        {
          reporterCode: 250,
          name: 'Metropolitan France',
          referenceStatus: 'partner_only',
          suggestedReporterCode: 251,
        },
        {
          reporterCode: 158,
          name: 'Taiwan, Province of China',
          referenceStatus: 'partner_only',
          suggestedReporterCode: 490,
        },
        { reporterCode: 999, referenceStatus: 'unknown' },
      ],
      notice:
        'No data availability records found for reporters 356, 250, 158, 999, period 2023, classification HS. Try a different reporter, period, or classification.',
    });
    expect(textOf(goods)).toContain(
      '**Reporters without records:** 356 India (...1974) (reporter, suggestedReporterCode 699); 250 Metropolitan France (partner_only, suggestedReporterCode 251); 158 Taiwan, Province of China (partner_only, suggestedReporterCode 490); 999 (unknown).',
    );

    const services = await runToolContract(getDataAvailabilityTool, {
      type_code: 'S',
      reporter_code: [158, 250],
      period: '2023',
    });
    const missing = (
      services.structuredContent as { reportersWithoutRecords: Record<string, unknown>[] }
    ).reportersWithoutRecords;
    expect(missing).toStrictEqual([
      {
        reporterCode: 158,
        name: 'Taiwan, Province of China',
        referenceStatus: 'partner_only',
      },
      {
        reporterCode: 250,
        name: 'Metropolitan France',
        referenceStatus: 'partner_only',
        suggestedReporterCode: 251,
      },
    ]);
  });
});

describe('getDataAvailabilityTool reporting basis (#95)', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(() => {
    initComtradeMetaService(mockConfig, mockStorage);
    initComtradeReferenceService(mockConfig, mockStorage);
    fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('makes zero getMetadata requests when include_reporting_basis is omitted, false, or page is empty', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.includes('/getMetadata/'))
        throw new Error(`Unexpected metadata ${url.href}`);
      return new Response(readFixture('getDA-C-A-HS-152-156-2019-2023.json'), {
        headers: { 'content-type': 'application/json' },
      });
    });

    for (const args of [
      { reporter_code: [152, 156] },
      { reporter_code: [152, 156], include_reporting_basis: false },
      { reporter_code: [152, 156], include_reporting_basis: true, offset: 50 },
    ]) {
      fetchMock.mockClear();
      const run = await runToolContract(getDataAvailabilityTool, args);
      expect(run.isError).not.toBe(true);
      expect(fetchMock.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual([
        '/public/v1/getDA/C/A/HS',
        '/public/v1/getDA/C/A/SS',
      ]);
      const output = getDataAvailabilityTool.output.parse(run.structuredContent);
      for (const ds of output.datasets) expect(ds).not.toHaveProperty('reportingBasis');
    }

    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => Response.json({ data: [] }));
    const empty = await runToolContract(getDataAvailabilityTool, {
      reporter_code: 999,
      include_reporting_basis: true,
    });
    expect(empty.isError).not.toBe(true);
    expect(fetchMock.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual([
      '/public/v1/getDA/C/A/HS',
      '/public/v1/getDA/C/A/SS',
    ]);
  });

  it('attaches Chile/China 2019-2023 reportingBasis by datasetCode, selects newest publicationDate, and renders on both surfaces', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/SS')) return Response.json({ data: [] });
      if (url.pathname === '/public/v1/getDA/C/A/HS') {
        return new Response(readFixture('getDA-C-A-HS-152-156-2019-2023.json'), {
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.pathname === '/public/v1/getMetadata/C/A/HS') {
        return new Response(readFixture('getMetadata-C-A-HS-152-156-2019-2023.json'), {
          headers: { 'content-type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch ${url.href}`);
    });

    const run = await runToolContract(getDataAvailabilityTool, {
      reporter_code: [152, 156],
      include_reporting_basis: true,
    });
    expect(run.isError).not.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(new URL(String(fetchMock.mock.calls[2]?.[0])).pathname).toBe('/public/v1/getDA/C/A/SS');
    const metaUrl = new URL(String(fetchMock.mock.calls[1]?.[0]));
    expect(metaUrl.pathname).toBe('/public/v1/getMetadata/C/A/HS');
    expect(metaUrl.searchParams.get('reporterCode')).toBe('152,156');
    expect(metaUrl.searchParams.get('period')).toBe('2023,2022,2021,2020,2019');

    const output = getDataAvailabilityTool.output.parse(run.structuredContent);
    expect(output.datasets).toHaveLength(10);
    for (const ds of output.datasets) expect(ds.reportingBasis).toBeDefined();

    const chile2020 = output.datasets.find((d) => d.reporterCode === 152 && d.period === '2020');
    expect(chile2020?.reportingBasis).toMatchObject({
      tradeSystem: 'General',
      importValuation: 'CIF',
      exportValuation: 'CIF/FOB',
      importPartnerAttribution: 'Consignment',
      exportPartnerAttribution: 'Last Known Destination',
    });
    expect(chile2020?.reportingBasis?.publications).toHaveLength(3);
    const text = textOf(run);
    expect(text).toContain('Trade System: General');
    expect(text).toContain('Import Valuation: CIF');
    expect(text).toContain('Export Valuation: CIF/FOB');
    expect(text).toContain('Import Partner Attribution: Consignment');
    expect(text).toContain('Export Partner Attribution: Last Known Destination');
    expect(text).toContain('2026-04-15: Specific revision:');

    // Paging queries getMetadata only for the served page's unique reporters and periods.
    fetchMock.mockClear();
    const paged = await runToolContract(getDataAvailabilityTool, {
      reporter_code: [152, 156],
      include_reporting_basis: true,
      limit: 2,
    });
    expect(paged.isError).not.toBe(true);
    const pagedMetaUrl = new URL(String(fetchMock.mock.calls[1]?.[0]));
    expect(pagedMetaUrl.searchParams.get('reporterCode')).toBe('152');
    expect(pagedMetaUrl.searchParams.get('period')).toBe('2023,2022');
  });

  it('disambiguates US 2012 EB10 vs EB02 services metadata by datasetCode and omits N/A basis fields', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/public/v1/getDA/S/A/EB') {
        return new Response(readFixture('getDA-S-A-EB-842-2012.json'), {
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.pathname === '/public/v1/getMetadata/S/A/EB') {
        return new Response(readFixture('getMetadata-S-A-EB-842-2012.json'), {
          headers: { 'content-type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch ${url.href}`);
    });

    const run = await runToolContract(getDataAvailabilityTool, {
      type_code: 'S',
      reporter_code: 842,
      period: '2012',
      include_reporting_basis: true,
    });
    expect(run.isError).not.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const output = getDataAvailabilityTool.output.parse(run.structuredContent);
    expect(output.datasets[0]?.reportingBasis).toStrictEqual({
      publications: [
        {
          date: '2022-09-19',
          note: 'Revised Data: Data for this period was published before; the revised data was collected from Bureau of Economic Analysis on 02 Sep 22.',
        },
      ],
    });
    expect(textOf(run)).toContain('2022-09-19: Revised Data:');
    expect(textOf(run)).not.toContain('OECD');
    expect(textOf(run)).not.toContain('N/A');
  });

  it('falls back once to SS metadata for Kuwait 1996 B4 and matches sole (reporterCode, period) entry', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/public/v1/getDA/C/A/B4') {
        return new Response(readFixture('getDA-C-A-B4-414-1996.json'), {
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.pathname === '/public/v1/getMetadata/C/A/HS') {
        return new Response(readFixture('getMetadata-C-A-B4-414-1996.json'), {
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.pathname === '/public/v1/getMetadata/C/A/SS') {
        return new Response(readFixture('getMetadata-C-A-SS-414-1996.json'), {
          headers: { 'content-type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch ${url.href}`);
    });

    const run = await runToolContract(getDataAvailabilityTool, {
      type_code: 'C',
      classification: 'B4',
      reporter_code: 414,
      period: '1996',
      include_reporting_basis: true,
    });
    expect(run.isError).not.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const output = getDataAvailabilityTool.output.parse(run.structuredContent);
    expect(output.datasets[0]?.reportingBasis).toStrictEqual({
      tradeSystem: 'Special',
      importValuation: 'CIF',
      exportValuation: 'FOB',
      importPartnerAttribution: 'Origin',
      exportPartnerAttribution: 'Last Known Destination',
      publications: [{ date: '2003-03-12' }],
    });
    expect(textOf(run)).toContain('Trade System: Special');
    expect(textOf(run)).toContain('2003-03-12');
    expect(textOf(run)).not.toContain('N/A');
  });

  it('omits reportingBasis when datasetCode is absent and >1 metadata entries share (reporterCode, period)', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/public/v1/getDA/S/A/EB') {
        return Response.json({
          data: [
            {
              reporterCode: 842,
              reporterDesc: 'USA',
              period: 2012,
              typeCode: 'S',
              freqCode: 'A',
              classificationCode: 'EB10',
            },
          ],
        });
      }
      return new Response(readFixture('getMetadata-S-A-EB-842-2012.json'), {
        headers: { 'content-type': 'application/json' },
      });
    });

    const run = await runToolContract(getDataAvailabilityTool, {
      type_code: 'S',
      reporter_code: 842,
      period: '2012',
      include_reporting_basis: true,
    });
    expect(run.isError).not.toBe(true);
    const output = getDataAvailabilityTool.output.parse(run.structuredContent);
    expect(output.datasets[0]).not.toHaveProperty('reportingBasis');
  });

  it('degrades cleanly with an enrichment notice when getMetadata fails, and propagates caller cancellation', async () => {
    vi.spyOn(ComtradeMetaService.prototype, 'getDataAvailability').mockResolvedValue([
      {
        ...AVAILABILITY_RECORD,
        reporterCode: 152,
        period: '2023',
        datasetCode: '20152202301202100',
      },
    ]);
    const metaSpy = vi
      .spyOn(ComtradeMetaService.prototype, 'getMetadata')
      .mockRejectedValue(
        new McpError(JsonRpcErrorCode.ServiceUnavailable, 'UN Comtrade metadata unavailable.'),
      );

    const degraded = await runToolContract(getDataAvailabilityTool, {
      reporter_code: 152,
      period: '2023',
      include_reporting_basis: true,
    });
    expect(degraded.isError).not.toBe(true);
    const output = getDataAvailabilityTool.output.parse(degraded.structuredContent);
    expect(output.datasets).toHaveLength(1);
    expect(output.datasets[0]).not.toHaveProperty('reportingBasis');
    expect(degraded.structuredContent).toMatchObject({
      notice: expect.stringContaining('reportingBasis'),
    });
    expect(textOf(degraded)).toContain('reportingBasis');

    const controller = new AbortController();
    metaSpy.mockImplementation(async () => {
      controller.abort(new DOMException('Cancelled', 'AbortError'));
      throw controller.signal.reason;
    });
    const cancelled = await runToolContract(
      getDataAvailabilityTool,
      { reporter_code: 152, period: '2023', include_reporting_basis: true },
      { context: { signal: controller.signal } },
    );
    expect(cancelled.isError).toBe(true);
    expect(cancelled.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.RequestCancelled },
    });
  });

  it('falls back to SS metadata for India 1978 SS query and trims EU trailing whitespace on both surfaces', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/public/v1/getDA/C/A/SS') {
        return Response.json({
          data: [
            {
              datasetCode: 20699197801112100,
              reporterCode: 699,
              reporterDesc: 'India',
              period: 1978,
              typeCode: 'C',
              freqCode: 'A',
              classificationCode: 'S2',
            },
          ],
        });
      }
      if (url.pathname === '/public/v1/getMetadata/C/A/HS') {
        return Response.json({ data: [] });
      }
      if (url.pathname === '/public/v1/getMetadata/C/A/SS') {
        return new Response(readFixture('getMetadata-C-A-SS-356-699-1978.json'), {
          headers: { 'content-type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch ${url.href}`);
    });

    const india = await runToolContract(getDataAvailabilityTool, {
      classification: 'SS',
      reporter_code: [356, 699],
      period: '1978',
      include_reporting_basis: true,
    });
    expect(india.isError).not.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const parsedIndia = getDataAvailabilityTool.output.parse(india.structuredContent);
    expect(parsedIndia.datasets[0]?.reportingBasis).toStrictEqual({
      tradeSystem: 'General',
      importValuation: 'CIF',
      exportValuation: 'FOB',
      importPartnerAttribution: 'Consignment',
      exportPartnerAttribution: 'Last Known Destination',
      publications: [{ date: '2003-04-09' }],
    });
    expect(textOf(india)).toContain('2003-04-09');
    expect(textOf(india)).not.toContain('N/A');

    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/public/v1/getDA/C/A/HS') {
        return Response.json({
          data: [
            {
              datasetCode: 20826202301202100,
              reporterCode: 826,
              reporterDesc: 'United Kingdom',
              period: 2023,
              typeCode: 'C',
              freqCode: 'A',
              classificationCode: 'H6',
            },
          ],
        });
      }
      return Response.json({
        data: [
          {
            datasetCode: 20826202301202100,
            reporterCode: 826,
            period: 2023,
            typeCode: 'C',
            freqCode: 'A',
            notes: [
              {
                tradeSystem: 'General',
                importValuation: 'CIF',
                exportValuation: 'FOB',
                importPartnerCountry: 'Origin/Consignment for Intra EU ',
                exportPartnerCountry: 'Last Known Destination',
                publicationNote: 'Revised Data',
                publicationDate: '2024-08-24T18:22:27.3093245',
                publicationDateShort: '2024-08-24',
              },
            ],
          },
        ],
      });
    });

    const uk = await runToolContract(getDataAvailabilityTool, {
      reporter_code: 826,
      period: '2023',
      include_reporting_basis: true,
    });
    expect(uk.isError).not.toBe(true);
    const parsedUk = getDataAvailabilityTool.output.parse(uk.structuredContent);
    expect(parsedUk.datasets[0]?.reportingBasis?.importPartnerAttribution).toBe(
      'Origin/Consignment for Intra EU',
    );
    expect(textOf(uk)).toContain('Import Partner Attribution: Origin/Consignment for Intra EU\n');
  });

  it('shares one finite deadlineAt across getDataAvailability, primary getMetadata, and SS fallback', async () => {
    const daSpy = vi.spyOn(ComtradeMetaService.prototype, 'getDataAvailability').mockResolvedValue([
      {
        ...AVAILABILITY_RECORD,
        reporterCode: 414,
        reporterDesc: 'Kuwait',
        period: '1996',
        classificationCode: 'B4',
        datasetCode: '20414199601102100',
      },
    ]);
    const metaSpy = vi
      .spyOn(ComtradeMetaService.prototype, 'getMetadata')
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          datasetCode: '20414199601102100',
          reporterCode: 414,
          period: '1996',
          freqCode: 'A',
          typeCode: 'C',
          reportingBasis: { tradeSystem: 'Special' },
        },
      ]);

    const run = await runToolContract(getDataAvailabilityTool, {
      type_code: 'C',
      classification: 'B4',
      reporter_code: 414,
      period: '1996',
      include_reporting_basis: true,
    });
    expect(run.isError).not.toBe(true);
    expect(daSpy).toHaveBeenCalledTimes(1);
    expect(metaSpy).toHaveBeenCalledTimes(2);

    const daDeadline = daSpy.mock.calls[0]?.[2];
    const primaryMetaDeadline = metaSpy.mock.calls[0]?.[2];
    const fallbackMetaDeadline = metaSpy.mock.calls[1]?.[2];

    expect(typeof daDeadline).toBe('number');
    expect(Number.isFinite(daDeadline)).toBe(true);
    expect(primaryMetaDeadline).toBe(daDeadline);
    expect(fallbackMetaDeadline).toBe(daDeadline);
  });

  it('sends zero getMetadata fetches and degrades with a notice when getDataAvailability consumes the shared deadline', async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation(async (input) => {
        const url = new URL(String(input));
        if (url.pathname === '/public/v1/getDA/C/A/HS') {
          vi.setSystemTime(Date.now() + 60_000);
          return Response.json({
            data: [
              {
                datasetCode: 20152202301202100,
                reporterCode: 152,
                reporterDesc: 'Chile',
                period: 2023,
                typeCode: 'C',
                freqCode: 'A',
                classificationCode: 'H6',
              },
            ],
          });
        }
        throw new Error(`Unexpected fetch after deadline: ${url.href}`);
      });

      const run = await runToolContract(getDataAvailabilityTool, {
        reporter_code: 152,
        period: '2023',
        include_reporting_basis: true,
      });
      expect(run.isError).not.toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const output = getDataAvailabilityTool.output.parse(run.structuredContent);
      expect(output.datasets).toHaveLength(1);
      expect(output.datasets[0]).not.toHaveProperty('reportingBasis');
      expect(run.structuredContent).toMatchObject({
        notice: expect.stringContaining('reportingBasis'),
      });
      expect(textOf(run)).toContain('reportingBasis');
    } finally {
      vi.useRealTimers();
    }
  });
});
