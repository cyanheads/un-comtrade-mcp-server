/**
 * @fileoverview Tests for the get-trade-balance tool.
 * @module tests/tools/get-trade-balance.tool.test
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { getTradeBalanceTool } from '@/mcp-server/tools/definitions/get-trade-balance.tool.js';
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

const EXPORT_RECORD = {
  reporterCode: 840,
  reporterDesc: 'United States of America',
  partnerCode: 0,
  partnerDesc: 'World',
  flowCode: 'X',
  cmdCode: 'TOTAL',
  cmdDesc: 'Total (all commodities)',
  period: '2022',
  primaryValue: 2_000_000_000,
};

const IMPORT_RECORD = {
  ...EXPORT_RECORD,
  flowCode: 'M',
  primaryValue: 3_000_000_000,
};

describe('getTradeBalanceTool', () => {
  let fetchMock: MockInstance<ComtradeDataService['fetchTradeData']>;

  beforeEach(() => {
    // Exercise independent sides even for small selections. Combined reads use trade-selections.test.ts.
    vi.spyOn(ComtradeDataService.prototype, 'balanceRequestsPerPeriod').mockReturnValue(2);
    initComtradeDataService(mockConfig, mockStorage);
    // An unloaded index classifies every code as unknown, so empty results stay no_data.
    initComtradeReferenceService(mockConfig, mockStorage);
    initComtradeMetaService(mockConfig, mockStorage);
    vi.spyOn(ComtradeMetaService.prototype, 'getDataAvailability').mockResolvedValue([]);
    fetchMock = vi
      .spyOn(ComtradeDataService.prototype, 'fetchTradeData')
      .mockImplementation(({ flowCode }: { flowCode: string }) =>
        Promise.resolve({
          records: [flowCode === 'X' ? EXPORT_RECORD : IMPORT_RECORD],
          totalCount: 1,
          truncated: false,
        }),
      );
  });

  it('computes trade balance (exports minus imports)', async () => {
    const ctx = createMockContext({ errors: getTradeBalanceTool.errors });
    const input = getTradeBalanceTool.input.parse({
      reporter_code: 840,
      period: ['2022'],
    });
    const result = await getTradeBalanceTool.handler(input, ctx);
    const p = result.periods[0]!;
    expect(p.exportsUsd).toBe(2_000_000_000);
    expect(p.importsUsd).toBe(3_000_000_000);
    expect(p.balanceUsd).toBe(-1_000_000_000); // deficit
    expect(p.coverageRatio).toBeCloseTo(2 / 3, 3);
  });

  it('subtracts the source decimals before rounding either flow total', async () => {
    fetchMock.mockImplementation(async ({ flowCode }: { flowCode: string }) => ({
      records:
        flowCode === 'X'
          ? [
              { ...EXPORT_RECORD, primaryValue: 1e16 },
              { ...EXPORT_RECORD, primaryValue: 0.00001 },
            ]
          : [{ ...IMPORT_RECORD, primaryValue: 1e16 }],
      totalCount: flowCode === 'X' ? 2 : 1,
      truncated: false,
    }));
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2022'],
    });
    expect(result.structuredContent).toMatchObject({ periods: [{ balanceUsd: 0.00001 }] });
    expect(textOf(result)).toContain('**Balance:** $0.00001 USD (Surplus)');
  });

  it.each([undefined, 0, 276])(
    'forwards bilateral partner %s to both flows and echoes it on both surfaces',
    async (partner_code) => {
      const partnerCode = partner_code ?? 0;
      const partnerDesc = partnerCode === 0 ? 'World' : 'Germany';
      fetchMock.mockImplementation(({ flowCode }: { flowCode: string }) =>
        Promise.resolve({
          records: [
            { ...(flowCode === 'X' ? EXPORT_RECORD : IMPORT_RECORD), partnerCode, partnerDesc },
          ],
          totalCount: 1,
          truncated: false,
        }),
      );
      const result = await runToolContract(getTradeBalanceTool, {
        reporter_code: 840,
        partner_code,
        period: ['2022'],
      });
      expect(result.isError).not.toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      for (const [params] of fetchMock.mock.calls) expect(params).toMatchObject({ partnerCode });
      expect(fetchMock.mock.calls[0]?.[1]).toBe(fetchMock.mock.calls[1]?.[1]);
      expect(result.structuredContent).toMatchObject({
        partnerCode,
        partnerDesc,
        periods: [{ balanceUsd: -1_000_000_000 }],
      });
      expect(JSON.stringify(result.content)).toContain(
        `**Partner:** ${partnerDesc} (code ${partnerCode})`,
      );
    },
  );

  it('keeps commodity sums and partial-flow period alignment for a bilateral query', async () => {
    fetchMock.mockImplementation(({ flowCode }: { flowCode: string }) =>
      Promise.resolve({
        records:
          flowCode === 'X'
            ? [
                {
                  ...EXPORT_RECORD,
                  partnerCode: 276,
                  partnerDesc: 'Germany',
                  cmdCode: '84',
                  primaryValue: 30,
                },
                {
                  ...EXPORT_RECORD,
                  partnerCode: 276,
                  partnerDesc: 'Germany',
                  cmdCode: '85',
                  primaryValue: 20,
                },
              ]
            : [
                {
                  ...IMPORT_RECORD,
                  partnerCode: 276,
                  partnerDesc: 'Germany',
                  cmdCode: '84',
                  primaryValue: 10,
                  period: '2023',
                },
              ],
        totalCount: flowCode === 'X' ? 2 : 1,
        truncated: false,
      }),
    );
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      partner_code: 276,
      period: ['2022', '2023'],
      cmd_code: ['84', '85'],
    });
    expect(result.structuredContent).toMatchObject({
      partnerCode: 276,
      cmdCodes: ['84', '85'],
      periods: [
        {
          period: '2022',
          exportsUsd: 50,
          note: 'Export data only; no import data found for this period.',
        },
        {
          period: '2023',
          importsUsd: 10,
          note: 'Import data only; no export data found for this period.',
        },
      ],
    });
    // A missing flow is not zero, so neither period has a balance or coverage ratio.
    for (const period of (result.structuredContent as { periods: object[] }).periods) {
      expect(period).not.toHaveProperty('balanceUsd');
      expect(period).not.toHaveProperty('coverageRatio');
    }
    for (const text of ['2022', '2023', 'Export data only', 'Import data only', '84, 85'])
      expect(JSON.stringify(result.content)).toContain(text);
    for (const text of ['**Balance:**', 'Surplus', 'Deficit'])
      expect(JSON.stringify(result.content)).not.toContain(text);
  });

  it('balances only periods with both flows, notes a served period with neither, and leaves out a failed one', async () => {
    fetchMock.mockImplementation(({ flowCode }: { flowCode: string }) =>
      Promise.resolve(
        flowCode === 'X'
          ? {
              records: [EXPORT_RECORD, { ...EXPORT_RECORD, period: '2023' }],
              totalCount: 2,
              truncated: false,
            }
          : {
              records: [IMPORT_RECORD],
              totalCount: 1,
              truncated: false,
              failedPeriods: [{ period: '2025', reason: 'rate_limited', retryAfterSeconds: 5 }],
            },
      ),
    );
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2022', '2023', '2024', '2025'],
    });
    const neither = 'No export or import data found for this period.';
    const notice =
      'Period 2025 was rate-limited; wait 5 seconds before requesting it again. Period 2024 returned no export or import data; use comtrade_get_data_availability to check whether it is published.';
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      periods: [
        {
          period: '2022',
          exportsUsd: 2_000_000_000,
          importsUsd: 3_000_000_000,
          balanceUsd: -1_000_000_000,
        },
        {
          period: '2023',
          exportsUsd: 2_000_000_000,
          note: 'Export data only; no import data found for this period.',
        },
        { period: '2024', note: neither },
      ],
      unservedPeriods: ['2025'],
      notice,
    });
    const { periods } = result.structuredContent as { periods: object[] };
    expect(periods[1]).not.toHaveProperty('balanceUsd');
    expect(periods[2]).toEqual({ period: '2024', note: neither });
    const text = textOf(result);
    expect(text).toContain(`### Period: 2024\n> Note: ${neither}`);
    expect(text).toContain('**Balance:** -$1,000,000,000 USD (Deficit)');
    expect(text.match(/\*\*Balance:\*\*|Surplus|Deficit/g)).toEqual(['**Balance:**', 'Deficit']);
    expect(text).not.toContain('Period: 2025');
    expect(text).toContain(`> ${notice}`);
  });

  it('names every served period with neither flow in one notice sentence', async () => {
    fetchMock.mockImplementation(({ flowCode }: { flowCode: string }) =>
      Promise.resolve({
        records: [{ ...(flowCode === 'X' ? EXPORT_RECORD : IMPORT_RECORD), period: '2021' }],
        totalCount: 1,
        truncated: false,
      }),
    );
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2021', '2025', '2026'],
    });
    const notice =
      'Periods 2025, 2026 returned no export or import data; use comtrade_get_data_availability to check whether they are published.';
    expect(result.structuredContent).toMatchObject({
      periods: [
        { period: '2021', balanceUsd: -1_000_000_000 },
        { period: '2025', note: 'No export or import data found for this period.' },
        { period: '2026', note: 'No export or import data found for this period.' },
      ],
      notice,
    });
    expect(textOf(result)).toContain(`> ${notice}`);
  });

  it('labels a positive balance Surplus, a negative one Deficit, and a zero balance neither', () => {
    const blocks = getTradeBalanceTool.format!({
      periods: [
        { period: '2021', exportsUsd: 5, importsUsd: 3, balanceUsd: 2, coverageRatio: 5 / 3 },
        { period: '2022', exportsUsd: 3, importsUsd: 5, balanceUsd: -2, coverageRatio: 0.6 },
        { period: '2023', exportsUsd: 4, importsUsd: 4, balanceUsd: 0, coverageRatio: 1 },
      ],
      reporterCode: 840,
      reporterDesc: 'United States of America',
      partnerCode: 0,
      partnerDesc: 'World',
      mirrorCaveat: 'Mirror asymmetry is common.',
    });
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('**Balance:** $2 USD (Surplus)');
    expect(text).toContain('**Balance:** -$2 USD (Deficit)');
    expect(text).toContain('**Balance:** $0 USD\n**Coverage Ratio:** 1\n');
    expect(text.match(/Surplus|Deficit/g)).toEqual(['Surplus', 'Deficit']);
  });

  it('renders the coverage ratio at the precision structuredContent carries', async () => {
    fetchMock.mockImplementation(({ flowCode }: { flowCode: string }) =>
      Promise.resolve({
        records: [
          flowCode === 'X'
            ? { ...EXPORT_RECORD, primaryValue: 5_000_000 }
            : { ...IMPORT_RECORD, primaryValue: 3_000_000 },
        ],
        totalCount: 1,
        truncated: false,
      }),
    );
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2022'],
    });
    const ratio = (result.structuredContent as { periods: { coverageRatio: number }[] }).periods[0]
      ?.coverageRatio;
    expect(ratio).toBe(5 / 3);
    expect(textOf(result)).toContain(`**Coverage Ratio:** ${5 / 3}\n`);
  });

  it('balances a period whose import rows sum to zero, leaving out the coverage ratio', async () => {
    fetchMock.mockImplementation(({ flowCode }: { flowCode: string }) =>
      Promise.resolve({
        records: [
          flowCode === 'X'
            ? { ...EXPORT_RECORD, primaryValue: 5_000_000 }
            : { ...IMPORT_RECORD, primaryValue: 0 },
        ],
        totalCount: 1,
        truncated: false,
      }),
    );
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2022'],
    });
    expect(result.isError).not.toBe(true);
    expect((result.structuredContent as { periods: object[] }).periods).toEqual([
      { period: '2022', exportsUsd: 5_000_000, importsUsd: 0, balanceUsd: 5_000_000 },
    ]);
    const text = textOf(result);
    expect(text).toContain('**Balance:** $5,000,000 USD (Surplus)');
    expect(text).not.toContain('Coverage Ratio');
  });

  it('distinguishes entirely unknown and partially known flows from zero and answered empty periods', async () => {
    const { primaryValue: _importValue, ...unknownImport } = IMPORT_RECORD;
    const { primaryValue: _exportValue, ...unknownExport } = EXPORT_RECORD;
    fetchMock.mockImplementation(async ({ flowCode }: { flowCode: string }) => {
      const records =
        flowCode === 'X'
          ? [
              { ...EXPORT_RECORD, primaryValue: 120 },
              { ...EXPORT_RECORD, period: '2023', primaryValue: 30 },
              { ...unknownExport, period: '2023', cmdCode: '0901' },
              { ...EXPORT_RECORD, period: '2024', primaryValue: 120 },
            ]
          : [
              unknownImport,
              { ...IMPORT_RECORD, period: '2023', primaryValue: 20 },
              { ...IMPORT_RECORD, period: '2024', primaryValue: 0 },
            ];
      return { records, totalCount: records.length, truncated: false };
    });
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2022', '2023', '2024', '2025'],
    });
    const { periods } = result.structuredContent as { periods: Record<string, unknown>[] };
    expect(periods).toEqual([
      {
        period: '2022',
        exportsUsd: 120,
        note: 'Import values are unknown for all returned rows. Balance and coverage ratio are unavailable.',
      },
      {
        period: '2023',
        exportsUsd: 30,
        importsUsd: 20,
        note: 'Export sum includes known values only. Balance and coverage ratio are unavailable.',
      },
      { period: '2024', exportsUsd: 120, importsUsd: 0, balanceUsd: 120 },
      { period: '2025', note: 'No export or import data found for this period.' },
    ]);
    const text = textOf(result);
    for (const period of periods) {
      if (period.note) expect(text).toContain(period.note);
    }
    expect(text.match(/\*\*Balance:\*\*/g)).toHaveLength(1);
    expect(text).not.toContain('**Coverage Ratio:**');
  });

  it.each(['X', 'M'])(
    'withholds derived figures across periods when %s is capped',
    async (cappedFlow) => {
      fetchMock.mockImplementation(async ({ flowCode }: { flowCode: string }) => {
        const record = flowCode === 'X' ? EXPORT_RECORD : IMPORT_RECORD;
        const records = [record, { ...record, period: '2023' }];
        const truncated = flowCode === cappedFlow;
        return { records, totalCount: truncated ? 500 : records.length, truncated };
      });
      const result = await runToolContract(getTradeBalanceTool, {
        reporter_code: 840,
        period: ['2022', '2023'],
      });
      const flow = cappedFlow === 'X' ? 'export' : 'import';
      const notice = `A preview response reached 500 records. Returned ${flow} sums may be partial. Balance and coverage ratio are unavailable. Narrow the commodity query.`;
      expect(result.structuredContent).toMatchObject({ notice });
      expect((result.structuredContent as { periods: object[] }).periods).toEqual(
        ['2022', '2023'].map((period) => ({
          period,
          exportsUsd: 2_000_000_000,
          importsUsd: 3_000_000_000,
        })),
      );
      const text = textOf(result);
      expect(text).toContain(notice);
      expect(text).not.toContain('**Balance:**');
      expect(text).not.toContain('**Coverage Ratio:**');
    },
  );

  it('marks surplus when exports > imports', async () => {
    fetchMock.mockImplementation(({ flowCode }: { flowCode: string }) =>
      Promise.resolve({
        records: [
          flowCode === 'X'
            ? { ...EXPORT_RECORD, primaryValue: 5_000_000_000 }
            : { ...IMPORT_RECORD, primaryValue: 1_000_000_000 },
        ],
        totalCount: 1,
        truncated: false,
      }),
    );
    const ctx = createMockContext({ errors: getTradeBalanceTool.errors });
    const input = getTradeBalanceTool.input.parse({
      reporter_code: 840,
      period: ['2022'],
    });
    const result = await getTradeBalanceTool.handler(input, ctx);
    expect(result.periods[0]?.balanceUsd).toBe(4_000_000_000);
  });

  it('handles multiple periods', async () => {
    fetchMock.mockImplementation(({ flowCode, period }: { flowCode: string; period: string }) => {
      const periods = period.split(',');
      const records = periods.map((p) => ({
        ...(flowCode === 'X' ? EXPORT_RECORD : IMPORT_RECORD),
        period: p,
        primaryValue: flowCode === 'X' ? 1_000_000_000 : 2_000_000_000,
      }));
      return Promise.resolve({ records, totalCount: records.length, truncated: false });
    });
    const ctx = createMockContext({ errors: getTradeBalanceTool.errors });
    const input = getTradeBalanceTool.input.parse({
      reporter_code: 840,
      period: ['2021', '2022'],
    });
    const result = await getTradeBalanceTool.handler(input, ctx);
    expect(result.periods).toHaveLength(2);
  });

  it('throws ctx.fail("no_data") when both export and import return no data', async () => {
    fetchMock.mockResolvedValue({ records: [], totalCount: 0, truncated: false });
    const ctx = createMockContext({ errors: getTradeBalanceTool.errors });
    const input = getTradeBalanceTool.input.parse({
      reporter_code: 999,
      period: ['1900'],
    });
    await expect(getTradeBalanceTool.handler(input, ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      data: { reason: 'no_data' },
    });
  });

  it('advertises only the reasons a code path can produce', () => {
    expect(getTradeBalanceTool.errors?.map((e) => e.reason)).toEqual([
      'keyless_hs_edition_unsupported',
      'invalid_reporter_filter',
      'overlapping_cmd_codes',
      'upstream_validation',
      'invalid_upstream_response',
      'no_data',
      'partner_only_reporter',
      'rate_limited',
      'upstream_unavailable',
      'deadline_exceeded',
    ]);
  });

  it.each([
    ['HS', ['27', '2709'], '27', '2709'],
    ['HS', ['2709', '27'], '2709', '27'],
    ['HS', ['TOTAL', '27'], 'TOTAL', '27'],
    ['HS', ['TOTAL', 'AG2'], 'TOTAL', 'AG2'],
    ['HS', ['ag2', '2709'], 'AG2', '2709'],
    ['HS', ['AG2', 'AG4'], 'AG2', 'AG4'],
    ['HS', ['AG4', '27'], 'AG4', '27'],
    ['HS', ['9999', '9999AA'], '9999', '9999AA'],
    ['S4', ['33', '333'], '33', '333'],
    ['S4', ['AG1', 'AG2'], 'AG1', 'AG2'],
    // Every AG selector is three characters, so AG3 overlaps another selector on the AG rule alone.
    ['S4', ['AG3', 'AG1'], 'AG3', 'AG1'],
    ['S4', ['AG3', '33'], 'AG3', '33'],
    ['S4', ['93', '93X'], '93', '93X'],
    ['B4', ['4', '41'], '4', '41'],
    ['B5', ['11', '111210'], '11', '111210'],
    ['B5', ['TOTAL', '411'], 'TOTAL', '411'],
    // The earliest entry that overlaps a later one, with the first entry it overlaps.
    ['HS', ['01', '27', '2709', '0101'], '01', '0101'],
    // Codes past the 20-code cap count: a caller adds their follow-up balances to this one.
    [
      'HS',
      [...Array.from({ length: 20 }, (_, i) => String(i).padStart(2, '0')), '27', '2709'],
      '27',
      '2709',
    ],
  ] as const)(
    'rejects %s cmd_code %j naming %s and %s before any request',
    async (classification, cmd_code, first, second) => {
      const hint = getTradeBalanceTool.errors?.find(
        (e) => e.reason === 'overlapping_cmd_codes',
      )?.recovery;
      const message = `cmd_code entries ${first} and ${second} overlap, so the balance would count their shared trade twice.`;
      const result = await runToolContract(getTradeBalanceTool, {
        reporter_code: 842,
        period: ['2023'],
        classification,
        cmd_code: [...cmd_code],
      });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(result.isError).toBe(true);
      expect(hint).toEqual(expect.any(String));
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.ValidationError,
          message,
          data: { reason: 'overlapping_cmd_codes', recovery: { hint } },
        },
      });
      const text = textOf(result);
      expect(text).toContain(message);
      expect(text).toContain(hint);
      expect(text).toContain('reason overlapping_cmd_codes');
    },
  );

  it.each([
    ['B4', '41'],
    ['B5', '111210'],
  ] as const)(
    'balances both %s flows with duplicate selectors counted once',
    async (classification, cmdCode) => {
      fetchMock.mockImplementation(({ flowCode }: { flowCode: string }) =>
        Promise.resolve({
          records: [
            {
              ...(flowCode === 'X' ? EXPORT_RECORD : IMPORT_RECORD),
              classificationCode: classification,
              cmdCode,
            },
          ],
          totalCount: 1,
          truncated: false,
        }),
      );
      const output = await runToolContract(getTradeBalanceTool, {
        reporter_code: 840,
        period: ['2022'],
        classification,
        cmd_code: [cmdCode, cmdCode],
      });
      expect(fetchMock.mock.calls.map((call: readonly unknown[]) => call[0])).toEqual([
        expect.objectContaining({ classificationCode: classification, cmdCode, flowCode: 'X' }),
        expect.objectContaining({ classificationCode: classification, cmdCode, flowCode: 'M' }),
      ]);
      expect(output.structuredContent).toMatchObject({
        classification,
        cmdCodes: [cmdCode],
        periods: [{ period: '2022', balanceUsd: -1_000_000_000 }],
        mirrorCaveat: expect.stringContaining('selected BEC revision'),
      });
      expect(textOf(output)).toContain(`**Classification:** ${classification}`);
      expect(textOf(output)).toContain(`**Commodities:** ${cmdCode}`);
      expect(textOf(output)).toContain('Check isOriginalClassification');
    },
  );

  it.each([
    ['HS', undefined, 'TOTAL'],
    ['HS', ['TOTAL'], 'TOTAL'],
    ['HS', ['ag2'], 'AG2'],
    ['S4', ['AG3'], 'AG3'],
    ['HS', ['27', '84'], '27,84'],
    ['HS', ['2709', '2710'], '2709,2710'],
    ['HS', ['AG2', '27'], 'AG2,27'],
    ['HS', ['AG6', '9999AA'], 'AG6,9999AA'],
    ['S4', ['AG3', '333'], 'AG3,333'],
    ['S4', ['333', '334'], '333,334'],
  ] as const)(
    'accepts %s cmd_code %j and requests %s for both flows',
    async (classification, cmd_code, cmdCode) => {
      const result = await runToolContract(getTradeBalanceTool, {
        reporter_code: 840,
        period: ['2022'],
        classification,
        ...(cmd_code && { cmd_code: [...cmd_code] }),
      });
      expect(result.isError).not.toBe(true);
      expect(fetchMock.mock.calls.map(([params]) => params.cmdCode)).toEqual([cmdCode, cmdCode]);
    },
  );

  it('drops exact duplicates before the 20-code cap, so served and unserved codes are distinct', async () => {
    const twoDigit = Array.from({ length: 20 }, (_, i) => String(i).padStart(2, '0'));
    const served = ['27', ...twoDigit.slice(0, 19)];
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2022'],
      cmd_code: ['27', ' 27 ', ...twoDigit, '00'],
    });
    expect(result.isError).not.toBe(true);
    expect(fetchMock.mock.calls.map(([params]) => params.cmdCode)).toEqual([
      served.join(','),
      served.join(','),
    ]);
    expect(result.structuredContent).toMatchObject({ cmdCodes: served, unservedCmdCodes: ['19'] });
    const text = textOf(result);
    expect(text).toContain(`**Commodities:** ${served.join(', ')}`);
    expect(text).toContain('**Unserved commodity codes:** 19. Query them separately.');
  });

  it('drops repeated periods before the period cap, so served and unserved periods are distinct', async () => {
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2022', '2023', '2022', '2024', '2025', '2023', '2026'],
    });
    expect(result.isError).not.toBe(true);
    // Keyless serves 4 periods per call, each flow requesting all of them.
    expect(fetchMock.mock.calls.map(([params]) => params.period)).toEqual([
      '2022,2023,2024,2025',
      '2022,2023,2024,2025',
    ]);
    expect(result.structuredContent).toMatchObject({ unservedPeriods: ['2026'] });
    expect(textOf(result)).toContain('**Unserved periods:** 2026. Query them separately.');
  });

  it('carries the declared no_data recovery hint on both consumption surfaces', async () => {
    fetchMock.mockResolvedValue({ records: [], totalCount: 0, truncated: false });
    const declaredHint = getTradeBalanceTool.errors?.find((e) => e.reason === 'no_data')?.recovery;

    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 999,
      period: ['1900'],
    });

    expect(result.isError).toBe(true);
    // structuredContent — what Claude Code reads
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.NotFound,
        data: { reason: 'no_data', recovery: { hint: declaredHint } },
      },
    });
    // content[] — what Claude Desktop reads
    const block = result.content?.[0];
    expect(block).toMatchObject({ type: 'text' });
    const text = (block as { text: string }).text;
    expect(text).toContain('No trade data found for reporter 999');
    expect(text).toContain(declaredHint);
    expect(text).toContain('reason no_data');
  });

  it('adds note when only export data exists', async () => {
    fetchMock.mockImplementation(({ flowCode }: { flowCode: string }) =>
      Promise.resolve({
        records: flowCode === 'X' ? [EXPORT_RECORD] : [],
        totalCount: flowCode === 'X' ? 1 : 0,
        truncated: false,
      }),
    );
    const ctx = createMockContext({ errors: getTradeBalanceTool.errors });
    const input = getTradeBalanceTool.input.parse({
      reporter_code: 840,
      period: ['2022'],
    });
    const result = await getTradeBalanceTool.handler(input, ctx);
    expect(result.periods[0]?.note).toContain('Export data only');
  });

  it('leaves out a period whose import request failed, keeping "Export data only" for an import that answered with no rows', async () => {
    fetchMock.mockImplementation(({ flowCode }: { flowCode: string }) =>
      Promise.resolve(
        flowCode === 'X'
          ? {
              records: ['2022', '2023', '2024'].map((period) => ({ ...EXPORT_RECORD, period })),
              totalCount: 500,
              truncated: true,
            }
          : {
              records: [IMPORT_RECORD],
              totalCount: 1,
              truncated: false,
              failedPeriods: [{ period: '2023', reason: 'rate_limited', retryAfterSeconds: 5 }],
            },
      ),
    );
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2022', '2023', '2024'],
    });
    const notice =
      'Period 2023 was rate-limited; wait 5 seconds before requesting it again. A preview response reached 500 records. Returned export sums may be partial. Balance and coverage ratio are unavailable. Narrow the commodity query.';
    expect(result.structuredContent).toMatchObject({
      periods: [
        { period: '2022', exportsUsd: 2_000_000_000, importsUsd: 3_000_000_000 },
        {
          period: '2024',
          exportsUsd: 2_000_000_000,
          note: 'Export data only; no import data found for this period.',
        },
      ],
      unservedPeriods: ['2023'],
      notice,
    });
    const text = textOf(result);
    expect(text).not.toContain('Period: 2023');
    expect(text.split('Export data only')).toHaveLength(2);
    expect(text).toContain('**Unserved periods:** 2023. Query them separately.');
    expect(text).toContain(`> ${notice}`);
  });

  it('fails with the period failure when the two flows completed disjoint periods', async () => {
    fetchMock.mockImplementation(({ flowCode }: { flowCode: string }) =>
      Promise.resolve(
        flowCode === 'X'
          ? {
              records: [EXPORT_RECORD],
              totalCount: 1,
              truncated: false,
              failedPeriods: [
                { period: '2023', reason: 'deadline_exceeded' },
                { period: '2024', reason: 'deadline_exceeded' },
              ],
            }
          : {
              records: [{ ...IMPORT_RECORD, period: '2023' }],
              totalCount: 1,
              truncated: false,
              failedPeriods: [
                { period: '2022', reason: 'rate_limited', retryAfterSeconds: 9 },
                { period: '2024', reason: 'rate_limited', retryAfterSeconds: 7 },
              ],
            },
      ),
    );
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2022', '2023', '2024'],
    });
    const message =
      "No requested period was served. Periods 2022, 2024 were rate-limited; wait 9 seconds before requesting them again. Period 2023 was not completed within the call's time budget.";
    const hint = 'Wait 9 seconds, then retry with fewer periods.';
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.RateLimited,
        message,
        data: { reason: 'rate_limited', retryable: true, retryAfter: 9, recovery: { hint } },
      },
    });
    const text = textOf(result);
    expect(text).toContain(message);
    expect(text).toContain(hint);
    expect(text).toContain('reason rate_limited');
  });

  it('fails with upstream_unavailable when each period failed in one flow on a server error', async () => {
    fetchMock.mockImplementation(({ flowCode }: { flowCode: string }) =>
      Promise.resolve({
        records: [
          {
            ...(flowCode === 'X' ? EXPORT_RECORD : IMPORT_RECORD),
            period: flowCode === 'X' ? '2023' : '2022',
          },
        ],
        totalCount: 1,
        truncated: false,
        failedPeriods: [
          { period: flowCode === 'X' ? '2022' : '2023', reason: 'upstream_unavailable' },
        ],
      }),
    );
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2022', '2023'],
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ServiceUnavailable,
        message: expect.stringMatching(/^No requested period was served\. .*2022.*2023/),
        data: {
          reason: 'upstream_unavailable',
          retryable: true,
          recovery: { hint: expect.any(String) },
        },
      },
    });
    expect(textOf(result)).toContain('reason upstream_unavailable');
  });

  it('includes mirrorCaveat in output', async () => {
    const ctx = createMockContext({ errors: getTradeBalanceTool.errors });
    const input = getTradeBalanceTool.input.parse({
      reporter_code: 840,
      period: ['2022'],
    });
    const result = await getTradeBalanceTool.handler(input, ctx);
    expect(result.mirrorCaveat).toBeTruthy();
    expect(result.mirrorCaveat.toLowerCase()).toContain('mirror');
    expect(result.mirrorCaveat).toContain('comtrade_get_data_availability');
    expect(result.mirrorCaveat).toContain('include_reporting_basis');
  });

  it('preserves distinct reference notices from both trade directions', async () => {
    fetchMock.mockImplementation(({ flowCode }: { flowCode: string }) =>
      Promise.resolve({
        records: [flowCode === 'X' ? EXPORT_RECORD : IMPORT_RECORD],
        totalCount: 1,
        truncated: false,
        referenceNotice:
          flowCode === 'X' ? 'H0 descriptions unavailable.' : 'Quantity units unavailable.',
      }),
    );
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2022'],
    });
    expect(result.structuredContent).toMatchObject({
      referenceNotice: 'H0 descriptions unavailable. Quantity units unavailable.',
    });
    expect(JSON.stringify(result.content)).toContain(
      'H0 descriptions unavailable. Quantity units unavailable.',
    );
  });

  it('formats output with period, exports, imports, balance, coverage ratio, and mirror caveat', () => {
    const output = {
      periods: [
        {
          period: '2022',
          exportsUsd: 2_000_000_000,
          importsUsd: 3_000_000_000,
          balanceUsd: -1_000_000_000,
          coverageRatio: 0.667,
        },
      ],
      reporterCode: 840,
      reporterDesc: 'United States of America',
      partnerCode: 0,
      partnerDesc: 'World',
      mirrorCaveat:
        'Balance reflects values as reported by this country. Mirror asymmetry is common.',
    };
    const blocks = getTradeBalanceTool.format!(output);
    expect(blocks[0]?.type).toBe('text');
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('2022');
    expect(text).toContain('Exports');
    expect(text).toContain('Imports');
    expect(text).toContain('Balance');
    expect(text).toContain('Deficit');
    expect(text).toContain('Coverage Ratio');
    expect(text.toLowerCase()).toContain('mirror');
  });
});

describe('getTradeBalanceTool partner-only reporters and frequency inference', () => {
  const statuses = new Map<number, ReporterStatus>([
    [840, { referenceStatus: 'reporter', name: 'USA' }],
    [152, { referenceStatus: 'reporter', name: 'Chile' }],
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
  let fetchMock: MockInstance<ComtradeDataService['fetchTradeData']>;
  beforeEach(() => {
    vi.spyOn(ComtradeDataService.prototype, 'balanceRequestsPerPeriod').mockReturnValue(2);
    initComtradeDataService(mockConfig, mockStorage);
    initComtradeReferenceService(mockConfig, mockStorage);
    initComtradeMetaService(mockConfig, mockStorage);
    vi.spyOn(ComtradeMetaService.prototype, 'getDataAvailability').mockResolvedValue([]);
    vi.spyOn(ComtradeReferenceService.prototype, 'getReporterStatus').mockImplementation(
      (code) => statuses.get(code) ?? { referenceStatus: 'unknown' },
    );
    fetchMock = vi
      .spyOn(ComtradeDataService.prototype, 'fetchTradeData')
      .mockResolvedValue({ records: [], totalCount: 0, truncated: false });
  });
  afterEach(() => vi.restoreAllMocks());

  it('fails with partner_only_reporter naming the suggested reporter on both surfaces', async () => {
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 250,
      period: ['2022'],
    });
    const message =
      'No trade data found for reporter 250, periods [2022]. Reporter 250 (Metropolitan France) is a partner-only code in UN Comtrade reference data; reporter 251 (France) shares its ISO-3 identity. Retry with reporter_code 251.';
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [params] of fetchMock.mock.calls)
      expect(params).toMatchObject({ reporterCode: 250 });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.NotFound,
        message,
        data: {
          reason: 'partner_only_reporter',
          suggestedReporterCode: 251,
          recovery: { hint: 'Retry with reporter_code 251.' },
        },
      },
    });
    const text = textOf(result);
    expect(text).toContain(
      'Reporter 250 (Metropolitan France) is a partner-only code in UN Comtrade reference data; reporter 251 (France) shares its ISO-3 identity. Retry with reporter_code 251.',
    );
    expect(text).toContain('reason partner_only_reporter');
  });

  it('fails with partner_only_reporter and the lookup recovery for reporter 0', async () => {
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 0,
      period: ['2022'],
    });
    const hint = 'Find a reporter with comtrade_lookup_countries using role "reporter".';
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.NotFound,
        message:
          'No trade data found for reporter 0, periods [2022]. Reporter 0 (World) is a partner-only code in UN Comtrade reference data and has no reporter-valid counterpart. Find a reporter with comtrade_lookup_countries using role "reporter".',
        data: { reason: 'partner_only_reporter', recovery: { hint } },
      },
    });
    expect((result.structuredContent as { error: { data: object } }).error.data).not.toHaveProperty(
      'suggestedReporterCode',
    );
    expect(textOf(result)).toContain(hint);
  });

  it('fails with partner_only_reporter naming the code UN Comtrade publishes reporter 158 under', async () => {
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 158,
      period: ['2023'],
    });
    const sentence =
      'Reporter 158 (Taiwan, Province of China) is a partner-only code in UN Comtrade reference data; UN Comtrade publishes its trade under reporter 490 (Other Asia, nes). Retry with reporter_code 490.';
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.NotFound,
        message: `No trade data found for reporter 158, periods [2023]. ${sentence}`,
        data: {
          reason: 'partner_only_reporter',
          suggestedReporterCode: 490,
          recovery: { hint: 'Retry with reporter_code 490.' },
        },
      },
    });
    expect(textOf(result)).toContain(sentence);
  });

  it('names partner_code 490 in no_data for partner 158, replacing the availability hint', async () => {
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      partner_code: 158,
      period: ['2023'],
    });
    const sentence =
      'UN Comtrade publishes the trade of partner 158 (Taiwan, Province of China) under 490 (Other Asia, nes). Retry with partner_code 490.';
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.NotFound,
        message: `No trade data found for reporter 840 and partner 158, periods [2023]. ${sentence}`,
        data: {
          reason: 'no_data',
          suggestedPartnerCode: 490,
          recovery: { hint: 'Retry with partner_code 490.' },
        },
      },
    });
    const text = textOf(result);
    expect(text).toContain(sentence);
    expect(text).not.toContain('comtrade_get_data_availability');
  });

  it('names both counterparts when the reporter and the partner each have one', async () => {
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 158,
      partner_code: 250,
      period: ['2023'],
    });
    expect(result.structuredContent).toMatchObject({
      error: {
        message:
          'No trade data found for reporter 158 and partner 250, periods [2023]. Reporter 158 (Taiwan, Province of China) is a partner-only code in UN Comtrade reference data; UN Comtrade publishes its trade under reporter 490 (Other Asia, nes). Retry with reporter_code 490. Partner 250 (Metropolitan France) shares its ISO-3 identity with 251 (France). Retry with partner_code 251.',
        data: {
          reason: 'partner_only_reporter',
          suggestedReporterCode: 490,
          suggestedPartnerCode: 251,
          recovery: { hint: 'Retry with reporter_code 490 and partner_code 251.' },
        },
      },
    });
  });

  it('suggests partner_code 699 in no_data for expired partner 356 in 2023', async () => {
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 152,
      partner_code: 356,
      period: ['2023'],
    });
    const sentence =
      'Partner 356 (India (...1974)) is not valid for the requested period in UN Comtrade reference data; 699 (India) shares its ISO-3 identity. Retry with partner_code 699.';
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.NotFound,
        message: `No trade data found for reporter 152 and partner 356, periods [2023]. ${sentence}`,
        data: {
          reason: 'no_data',
          suggestedPartnerCode: 699,
          recovery: { hint: 'Retry with partner_code 699.' },
        },
      },
    });
    expect(textOf(result)).toContain(sentence);
    expect(textOf(result)).not.toContain('comtrade_get_data_availability');
  });

  it('suggests reporter_code 699 in no_data for expired reporter 356 in 2023', async () => {
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 356,
      period: ['2023'],
    });
    const sentence =
      'Reporter 356 (India (...1974)) is not valid for the requested period in UN Comtrade reference data; reporter 699 (India) shares its ISO-3 identity. Retry with reporter_code 699.';
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.NotFound,
        message: `No trade data found for reporter 356, periods [2023]. ${sentence}`,
        data: {
          reason: 'no_data',
          suggestedReporterCode: 699,
          recovery: { hint: 'Retry with reporter_code 699.' },
        },
      },
    });
    expect(textOf(result)).toContain(sentence);
  });

  it('suggests both reporter_code and partner_code in no_data when both are out of period', async () => {
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 356,
      partner_code: 250,
      period: ['2023'],
    });
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.NotFound,
        data: {
          reason: 'no_data',
          suggestedReporterCode: 699,
          suggestedPartnerCode: 251,
          recovery: { hint: 'Retry with reporter_code 699 and partner_code 251.' },
        },
      },
    });
    expect(textOf(result)).toContain('Retry with reporter_code 699 and partner_code 251.');
  });

  it('suggests both codes in partner_only_reporter when partner is an out-of-period reporter', async () => {
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 250,
      partner_code: 356,
      period: ['2023'],
    });
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.NotFound,
        data: {
          reason: 'partner_only_reporter',
          suggestedReporterCode: 251,
          suggestedPartnerCode: 699,
          recovery: { hint: 'Retry with reporter_code 251 and partner_code 699.' },
        },
      },
    });
  });

  it.each([
    [842, 'No trade data found for reporter 842 and partner 10, periods [2022, 2023]', 'no_data'],
    [
      250,
      'No trade data found for reporter 250 and partner 10, periods [2022, 2023]. Reporter 250 (Metropolitan France) is a partner-only code in UN Comtrade reference data; reporter 251 (France) shares its ISO-3 identity. Retry with reporter_code 251.',
      'partner_only_reporter',
    ],
  ] as const)(
    'names a bilateral partner in the empty-result message for reporter %d',
    async (reporter_code, message, reason) => {
      const result = await runToolContract(getTradeBalanceTool, {
        reporter_code,
        partner_code: 10,
        period: ['2022', '2023'],
      });
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.NotFound, message, data: { reason } },
      });
      expect(textOf(result)).toContain(`reporter ${reporter_code} and partner 10`);
    },
  );

  it('names served periods that answered empty when the others failed', async () => {
    fetchMock.mockImplementation(({ flowCode }: { flowCode: string }) =>
      Promise.resolve({
        records: [],
        totalCount: 0,
        truncated: false,
        ...(flowCode === 'X' && {
          failedPeriods: [{ period: '2022', reason: 'rate_limited', retryAfterSeconds: 7 }],
        }),
      }),
    );
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 842,
      period: ['2022', '2023'],
    });
    const message =
      'Served period 2023 returned no trade data. Period 2022 was rate-limited; wait 7 seconds before requesting it again.';
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.RateLimited, message, data: { reason: 'rate_limited' } },
    });
    expect(textOf(result)).toContain(message);
  });

  it('keeps the period failure when a partner-only reporter has nothing served', async () => {
    fetchMock.mockImplementation(({ flowCode }: { flowCode: string }) =>
      Promise.resolve({
        records: [],
        totalCount: 0,
        truncated: false,
        ...(flowCode === 'M' && {
          failedPeriods: [{ period: '2022', reason: 'rate_limited', retryAfterSeconds: 7 }],
        }),
      }),
    );
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 250,
      period: ['2022'],
    });
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.RateLimited,
        data: { reason: 'rate_limited', retryAfter: 7 },
      },
    });
  });

  it('computes a balance for a partner-only code that returns rows', async () => {
    fetchMock.mockImplementation(({ flowCode }: { flowCode: string }) =>
      Promise.resolve({
        records: [{ ...(flowCode === 'X' ? EXPORT_RECORD : IMPORT_RECORD), reporterCode: 250 }],
        totalCount: 1,
        truncated: false,
      }),
    );
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 250,
      period: ['2022'],
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      reporterCode: 250,
      periods: [{ period: '2022', balanceUsd: -1_000_000_000 }],
    });
    expect(result.structuredContent).not.toHaveProperty('notice');
  });

  it('sends both flows on the monthly frequency inferred from YYYYMM periods', async () => {
    fetchMock.mockImplementation(({ flowCode }: { flowCode: string }) =>
      Promise.resolve({
        records: [{ ...(flowCode === 'X' ? EXPORT_RECORD : IMPORT_RECORD), period: '202401' }],
        totalCount: 1,
        truncated: false,
      }),
    );
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['202401'],
    });
    expect(result.isError).not.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map(([params]) => [params.flowCode, params.freqCode])).toEqual([
      ['X', 'M'],
      ['M', 'M'],
    ]);
    expect(result.structuredContent).toMatchObject({ periods: [{ period: '202401' }] });
  });
});

describe('getTradeBalanceTool on the keyless data service', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(ComtradeDataService.prototype, 'balanceRequestsPerPeriod').mockReturnValue(2);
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
  it('stops the export flow when the import flow is rejected, so nothing starts after the tool settles', async () => {
    const starts: string[] = [];
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.hostname !== 'comtradeapi.un.org' || !url.pathname.startsWith('/public/v1/preview/'))
        throw new Error(`Unexpected fetch ${url.pathname}`);
      const flowCode = url.searchParams.get('flowCode');
      const period = url.searchParams.get('period');
      starts.push(`${flowCode} ${period}`);
      return flowCode === 'M'
        ? Response.json(
            {
              error: 'Invalid parameter value',
              details: [{ memberNames: ['period'], errorMessage: 'The field period is invalid' }],
            },
            { status: 400 },
          )
        : Response.json({
            data: [{ ...EXPORT_RECORD, period, motCode: 0, customsCode: 'C00', partner2Code: 0 }],
          });
    });
    let atSettle: { starts: string[]; timers: number } | undefined;
    const run = runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2021', '2022', '2023'],
    }).then((result) => {
      atSettle = { starts: [...starts], timers: vi.getTimerCount() };
      return result;
    });
    await vi.runAllTimersAsync();
    const result = await run;
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'upstream_validation' } },
    });
    // The export flow's 2022 request was queued behind the rejected import request.
    expect(starts).toEqual(['X 2021', 'M 2021']);
    expect(atSettle).toEqual({ starts, timers: 0 });
  });

  it('serves the period both flows completed when one flow answers 503 for another, relaying none of the page', async () => {
    const page =
      '<!DOCTYPE html><html><body><h1>503</h1><p>edge-proxy-7.internal.example</p></body></html>';
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      const flowCode = url.searchParams.get('flowCode');
      const period = url.searchParams.get('period');
      if (flowCode === 'M' && period === '2022')
        return new Response(page, { status: 503, headers: { 'content-type': 'text/html' } });
      return Response.json({
        data: [
          {
            ...(flowCode === 'X' ? EXPORT_RECORD : IMPORT_RECORD),
            period,
            motCode: 0,
            customsCode: 'C00',
            partner2Code: 0,
          },
        ],
      });
    });
    const run = runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2021', '2022'],
    });
    await vi.runAllTimersAsync();
    const result = await run;
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      periods: [{ period: '2021', balanceUsd: -1_000_000_000 }],
      unservedPeriods: ['2022'],
      notice: expect.stringMatching(/2022.*503|503.*2022/),
    });
    expect((result.structuredContent as { periods: unknown[] }).periods).toHaveLength(1);
    const text = textOf(result);
    expect(text).toContain('**Unserved periods:** 2022. Query them separately.');
    expect(text).not.toContain('Period: 2022');
    for (const fragment of ['DOCTYPE', '<h1>', 'edge-proxy-7'])
      expect(JSON.stringify(result)).not.toContain(fragment);
  });

  it.each([
    ['M', 'X'],
    ['X', 'M'],
  ])(
    'ranks the %s flow’s rate limit above the %s flow’s server error, though the server error ends first',
    async (limitedFlow) => {
      fetchMock.mockImplementation(async (input) =>
        new URL(String(input)).searchParams.get('flowCode') === limitedFlow
          ? new Response('{}', { status: 429, headers: { 'retry-after': '6' } })
          : new Response('<!DOCTYPE html><html><body>503</body></html>', {
              status: 503,
              headers: { 'content-type': 'text/html' },
            }),
      );
      const run = runToolContract(getTradeBalanceTool, { reporter_code: 840, period: ['2022'] });
      await vi.runAllTimersAsync();
      const result = await run;
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.RateLimited,
          message:
            'No requested period was served. Period 2022 was rate-limited; wait 6 seconds before requesting it again.',
          data: { reason: 'rate_limited', retryAfter: 6 },
        },
      });
    },
  );

  it('characterizes single-flow, neither-flow, and cross-period cmdCodesWithoutRecords baseline', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      const flowCode = url.searchParams.get('flowCode');
      const period = url.searchParams.get('period');
      if (period === '2021' && flowCode === 'X') {
        return Response.json({
          count: 1,
          data: [
            {
              ...EXPORT_RECORD,
              period: '2021',
              cmdCode: '854140',
              motCode: 0,
              customsCode: 'C00',
              partner2Code: 0,
            },
          ],
        });
      }
      return Response.json({ count: 0, data: [] });
    });
    const run = runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2021', '2022'],
      cmd_code: ['854140', '999999'],
    });
    await vi.runAllTimersAsync();
    const result = await run;
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      cmdCodesWithoutRecords: ['999999'],
      periods: [
        { period: '2021', note: 'Export data only; no import data found for this period.' },
        { period: '2022', note: 'No export or import data found for this period.' },
      ],
    });
  });

  it('reports per-period cmdCodesWithoutRecords for China 2021-2022 854140/854143 on both surfaces (#87 repro 4)', async () => {
    const previewCalls: string[] = [];
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (!url.pathname.startsWith('/public/v1/preview/'))
        throw new Error(`Unexpected fetch ${url.pathname}`);
      const period = url.searchParams.get('period') ?? '';
      const flowCode = url.searchParams.get('flowCode') ?? '';
      previewCalls.push(`${flowCode}:${period}`);
      const fixture = JSON.parse(
        readPreviewFixture(
          period === '2021'
            ? 'preview-87-chn-2021-854140-854143-m.json'
            : 'preview-87-chn-2022-854140-854143-m.json',
        ),
      ) as { count: number; data: Record<string, unknown>[] };
      return Response.json({
        count: fixture.count,
        data: fixture.data.map((row) => ({ ...row, flowCode })),
      });
    });
    const run = runToolContract(getTradeBalanceTool, {
      reporter_code: 156,
      period: ['2021', '2022'],
      cmd_code: ['854140', '854143'],
    });
    await vi.runAllTimersAsync();
    const result = await run;
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).not.toHaveProperty('cmdCodesWithoutRecords');
    expect(result.structuredContent).toMatchObject({
      periods: [
        { period: '2021', cmdCodesWithoutRecords: ['854143'] },
        { period: '2022', cmdCodesWithoutRecords: ['854140'] },
      ],
    });
    const text = textOf(result);
    expect(text).toContain('### Period: 2021');
    expect(text).toContain('**Commodity codes without records:** 854143');
    expect(text).toContain('### Period: 2022');
    expect(text).toContain('**Commodity codes without records:** 854140');
    expect(previewCalls.sort()).toEqual(['M:2021', 'M:2022', 'X:2021', 'X:2022']);
  });

  it('treats single-flow coverage as present, deduplicates top-level cmdCodesWithoutRecords, and handles AG<n>/YYYYMM/zero-value/truncated/omitted/neither-flow boundaries (#87)', async () => {
    /**
     * 1. Single-flow coverage (854140 in exports only, 854143 in imports only => no gap for 202101);
     *    202102 has zero-value 854140 in exports only => cmdCodesWithoutRecords: ['854143'];
     *    999999 is missing across all periods; 202103 has neither flow.
     */
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      const flowCode = url.searchParams.get('flowCode');
      const period = url.searchParams.get('period');
      const agg = { motCode: 0, customsCode: 'C00', partner2Code: 0 };
      if (period === '202101') {
        return Response.json({
          count: 1,
          data:
            flowCode === 'X'
              ? [
                  {
                    ...EXPORT_RECORD,
                    ...agg,
                    period: '202101',
                    cmdCode: '854140',
                    primaryValue: 100,
                  },
                ]
              : [
                  {
                    ...IMPORT_RECORD,
                    ...agg,
                    period: '202101',
                    cmdCode: '854143',
                    primaryValue: 0,
                  },
                ],
        });
      }
      if (period === '202102') {
        return Response.json({
          count: flowCode === 'X' ? 1 : 0,
          data:
            flowCode === 'X'
              ? [{ ...EXPORT_RECORD, ...agg, period: '202102', cmdCode: '854140', primaryValue: 0 }]
              : [],
        });
      }
      return Response.json({ count: 0, data: [] });
    });
    const monthlyRun = runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['202101', '202102', '202103'],
      cmd_code: ['854140', '854143', '999999'],
    });
    await vi.runAllTimersAsync();
    const monthly = await monthlyRun;
    expect(monthly.structuredContent).toMatchObject({
      cmdCodesWithoutRecords: ['999999'],
      periods: [
        { period: '202101' },
        { period: '202102', cmdCodesWithoutRecords: ['854143'] },
        { period: '202103', note: 'No export or import data found for this period.' },
      ],
    });
    const monthlyPeriods = (monthly.structuredContent as { periods: Record<string, unknown>[] })
      .periods;
    expect(monthlyPeriods[0]).not.toHaveProperty('cmdCodesWithoutRecords');
    expect(monthlyPeriods[2]).not.toHaveProperty('cmdCodesWithoutRecords');

    // 2. AG4 selector matching by native level
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      const period = url.searchParams.get('period');
      const flowCode = url.searchParams.get('flowCode');
      const agg = { motCode: 0, customsCode: 'C00', partner2Code: 0 };
      if (period === '2021') {
        return Response.json({
          count: 1,
          data: [
            {
              ...(flowCode === 'X' ? EXPORT_RECORD : IMPORT_RECORD),
              ...agg,
              period: '2021',
              cmdCode: '8541',
              primaryValue: 50,
            },
          ],
        });
      }
      return Response.json({
        count: 1,
        data: [
          {
            ...(flowCode === 'X' ? EXPORT_RECORD : IMPORT_RECORD),
            ...agg,
            period: '2022',
            cmdCode: '8542',
            primaryValue: 50,
          },
        ],
      });
    });
    const agRun = runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2021', '2022'],
      cmd_code: ['AG4', '8542'],
    });
    await vi.runAllTimersAsync();
    const ag = await agRun;
    expect(ag.structuredContent).toMatchObject({
      periods: [{ period: '2021', cmdCodesWithoutRecords: ['8542'] }, { period: '2022' }],
    });
    expect(
      (ag.structuredContent as { periods: Record<string, unknown>[] }).periods[1],
    ).not.toHaveProperty('cmdCodesWithoutRecords');

    // 3. Truncated suppresses per-period cmdCodesWithoutRecords
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      const period = url.searchParams.get('period');
      const flowCode = url.searchParams.get('flowCode');
      const agg = { motCode: 0, customsCode: 'C00', partner2Code: 0 };
      return Response.json({
        count: period === '2021' ? 500 : 1,
        data: [
          {
            ...(flowCode === 'X' ? EXPORT_RECORD : IMPORT_RECORD),
            ...agg,
            period,
            cmdCode: period === '2021' ? '854140' : '854143',
          },
        ],
      });
    });
    const truncatedRun = runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2021', '2022'],
      cmd_code: ['854140', '854143'],
    });
    await vi.runAllTimersAsync();
    const truncated = await truncatedRun;
    for (const p of (truncated.structuredContent as { periods: Record<string, unknown>[] })
      .periods) {
      expect(p).not.toHaveProperty('cmdCodesWithoutRecords');
    }

    // 4. Omitted cmd_code suppresses per-period cmdCodesWithoutRecords
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      const period = url.searchParams.get('period');
      const flowCode = url.searchParams.get('flowCode');
      const agg = { motCode: 0, customsCode: 'C00', partner2Code: 0 };
      return Response.json({
        count: period === '2021' ? 1 : 0,
        data:
          period === '2021'
            ? [
                {
                  ...(flowCode === 'X' ? EXPORT_RECORD : IMPORT_RECORD),
                  ...agg,
                  period: '2021',
                  cmdCode: 'TOTAL',
                },
              ]
            : [],
      });
    });
    const omittedRun = runToolContract(getTradeBalanceTool, {
      reporter_code: 840,
      period: ['2021', '2022'],
    });
    await vi.runAllTimersAsync();
    const omitted = await omittedRun;
    for (const p of (omitted.structuredContent as { periods: Record<string, unknown>[] }).periods) {
      expect(p).not.toHaveProperty('cmdCodesWithoutRecords');
    }
  });
});

describe('getTradeBalanceTool HS edition diagnosis (#89)', () => {
  const HS_CATALOG_ROWS: Record<string, { id: string; text: string }[]> = {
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
    vi.spyOn(ComtradeDataService.prototype, 'balanceRequestsPerPeriod').mockReturnValue(2);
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

  function stubRouted(options: {
    preview: (url: URL) => Promise<Response> | Response;
    getDA?: (url: URL) => Promise<Response> | Response;
    failCatalog?: string;
    hangCatalog?: boolean;
    onCatalogStart?: () => void;
  }) {
    const calls = { preview: 0, getDA: 0, getDAUrls: [] as URL[], catalogs: [] as string[] };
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

  async function run(args: Parameters<typeof runToolContract<typeof getTradeBalanceTool>>[1]) {
    const pending = runToolContract(getTradeBalanceTool, args);
    await vi.runAllTimersAsync();
    return pending;
  }

  it.each([{ period: ['1985'] }, { period: ['1985', '2022'] }])(
    'checks only missing HS TOTAL periods for $period across partners, including no_data',
    async ({ period }) => {
      const { calls } = stubRouted({
        preview: (url) =>
          Response.json(
            url.searchParams.get('period') === '2022'
              ? {
                  count: 1,
                  data: [
                    {
                      reporterCode: 842,
                      partnerCode: 0,
                      flowCode: url.searchParams.get('flowCode'),
                      period: 2022,
                      classificationCode: 'H6',
                      cmdCode: 'TOTAL',
                      primaryValue: 100,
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
              ? [
                  {
                    reporterCode: 842,
                    reporterDesc: 'USA',
                    period: 1985,
                    classificationCode: 'S2',
                    isOriginalClassification: true,
                  },
                ]
              : [],
          }),
      });
      const result = await run({ reporter_code: 842, partner_code: [0, 276], period });
      const message = expect.stringContaining('USA (842) 1985');
      if (period.length === 1)
        expect(result.structuredContent).toMatchObject({
          error: { message, data: { reason: 'no_data' } },
        });
      else expect(result.structuredContent).toMatchObject({ notice: message });
      expect(JSON.stringify(result.content)).toContain('S2 (original)');
      expect(calls.getDAUrls.map((url) => url.searchParams.get('period'))).toEqual([
        '1985',
        '1985',
      ]);
    },
  );

  it('explains HS edition mismatch in no_data message and recovery hint for China 2022 854140, with #91 partner hint first and 0 getDA for partner-only reporter (#89)', async () => {
    const getda156 = readMetaFixture('getDA-C-A-HS-156-2021-2022.json');
    const { calls } = stubRouted({
      preview: () => Response.json({ count: 0, data: [] }),
      getDA: () => new Response(getda156, { headers: { 'content-type': 'application/json' } }),
    });

    const empty = await run({
      reporter_code: 156,
      period: ['2022'],
      cmd_code: ['854140'],
    });
    expect(empty.isError).toBe(true);
    expect(calls.preview).toBe(2);
    expect(calls.getDA).toBe(1);
    const expectedSentence =
      'HS 854140 is not listed in H6, used by reporter 156 for 2022. Search H6 with comtrade_search_commodities for the matching code.';
    expect(empty.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'no_data',
          recovery: { hint: expect.stringContaining('Search H6 with comtrade_search_commodities') },
        },
        message: expect.stringContaining(expectedSentence),
      },
    });
    const emptyText = textOf(empty);
    expect(emptyText).toContain(expectedSentence);
    expect(emptyText).not.toContain('comtrade_get_data_availability');

    // #91 partner counterpart hint comes first before #89 sentence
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
      period: ['2022'],
      cmd_code: ['854140'],
    });
    const partnerMsg = (withPartner.structuredContent as { error: { message: string } }).error
      .message;
    expect(partnerMsg.indexOf('Retry with partner_code 842.')).toBeGreaterThan(-1);
    expect(partnerMsg.indexOf('Retry with partner_code 842.')).toBeLessThan(
      partnerMsg.indexOf(expectedSentence),
    );

    // Partner-only reporter 250 -> 0 getDA calls
    const beforePo = calls.getDA;
    vi.spyOn(ComtradeReferenceService.prototype, 'getReporterStatus').mockReturnValue({
      referenceStatus: 'partner_only',
      name: 'Metropolitan France',
      suggestedReporterCode: 251,
      suggestionBasis: 'iso3',
      suggestedReporterName: 'France',
    });
    const po = await run({
      reporter_code: 250,
      period: ['2022'],
      cmd_code: ['854140'],
    });
    expect(po.structuredContent).toMatchObject({
      error: { data: { reason: 'partner_only_reporter' } },
    });
    expect(calls.getDA).toBe(beforePo);
  });

  it('replaces empty-period availability notice for China 2021-2022 854140 and reuses returned-row editions with 0 getDA for 854140/854143 (#89)', async () => {
    const getda156 = readMetaFixture('getDA-C-A-HS-156-2021-2022.json');
    const partial = stubRouted({
      preview: (url) => {
        const period = url.searchParams.get('period');
        const flowCode = url.searchParams.get('flowCode');
        if (period === '2021') {
          const fixture = JSON.parse(readPreviewFixture('preview-87-chn-2021-854140-x.json')) as {
            count: number;
            data: Record<string, unknown>[];
          };
          return Response.json({
            count: fixture.count,
            data: fixture.data.map((r) => ({ ...r, flowCode })),
          });
        }
        return Response.json({ count: 0, data: [] });
      },
      getDA: () => new Response(getda156, { headers: { 'content-type': 'application/json' } }),
    });
    const partialRes = await run({
      reporter_code: 156,
      period: ['2021', '2022'],
      cmd_code: ['854140'],
    });
    expect(partial.calls.getDA).toBe(1);
    expect(partial.calls.getDAUrls[0]?.searchParams.get('period')).toBe('2022');
    const partialNotice = (partialRes.structuredContent as { notice?: string }).notice ?? '';
    expect(partialNotice).toContain(
      'HS 854140 is not listed in H6, used by reporter 156 for 2022. Search H6 with comtrade_search_commodities for the matching code.',
    );
    expect(partialNotice).not.toContain('comtrade_get_data_availability');

    // Repro 4: 2021 returns H5 (854140), 2022 returns H6 (854143) -> 0 getDA calls!
    const reuse = stubRouted({
      preview: (url) => {
        const period = url.searchParams.get('period');
        const flowCode = url.searchParams.get('flowCode');
        const fixture = JSON.parse(
          readPreviewFixture(
            period === '2021'
              ? 'preview-87-chn-2021-854140-854143-m.json'
              : 'preview-87-chn-2022-854140-854143-m.json',
          ),
        ) as { count: number; data: Record<string, unknown>[] };
        return Response.json({
          count: fixture.count,
          data: fixture.data.map((r) => ({ ...r, flowCode })),
        });
      },
    });
    const reuseRes = await run({
      reporter_code: 156,
      period: ['2021', '2022'],
      cmd_code: ['854140', '854143'],
    });
    expect(reuse.calls.getDA).toBe(0);
    const reuseNotice = (reuseRes.structuredContent as { notice?: string }).notice ?? '';
    expect(reuseNotice).toContain(
      'HS 854143 is not listed in H5, used by reporter 156 for 2021. Search H5 with comtrade_search_commodities for the matching code.',
    );
    expect(reuseNotice).toContain(
      'HS 854140 is not listed in H6, used by reporter 156 for 2022. Search H6 with comtrade_search_commodities for the matching code.',
    );
  });

  it('keeps today text when code is listed in edition (090111) or catalog fails, and propagates caller cancellation (#89)', async () => {
    const getda156 = readMetaFixture('getDA-C-A-HS-156-2021-2022.json');
    stubRouted({
      preview: () => Response.json({ count: 0, data: [] }),
      getDA: () => new Response(getda156, { headers: { 'content-type': 'application/json' } }),
    });
    const listed = await run({
      reporter_code: 156,
      period: ['2022'],
      cmd_code: ['090111'],
    });
    expect(listed.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'no_data',
          recovery: { hint: expect.stringContaining('comtrade_get_data_availability') },
        },
      },
    });

    // Catalog failure degrades cleanly to default no_data
    initComtradeReferenceService(mockConfig, mockStorage);
    stubRouted({
      preview: () => Response.json({ count: 0, data: [] }),
      getDA: () => new Response(getda156, { headers: { 'content-type': 'application/json' } }),
      failCatalog: 'H6.json',
    });
    const degraded = await run({
      reporter_code: 156,
      period: ['2022'],
      cmd_code: ['854140'],
    });
    expect(degraded.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'no_data',
          recovery: { hint: expect.stringContaining('comtrade_get_data_availability') },
        },
      },
    });

    // Caller cancellation propagates during catalog load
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
      getTradeBalanceTool,
      { reporter_code: 156, period: ['2022'], cmd_code: ['854140'] },
      { context: { signal: controller.signal } },
    );
    // Advance past the 4s pacer gap between export and import preview calls so getDA + catalog load start.
    await vi.advanceTimersByTimeAsync(4_100);
    await started.promise;
    controller.abort();
    const cancelled = await pending;
    expect(cancelled.isError).toBe(true);
    expect(cancelled.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.RequestCancelled },
    });
  });
});
