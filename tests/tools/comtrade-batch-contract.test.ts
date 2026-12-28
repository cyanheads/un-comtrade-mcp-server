/**
 * @fileoverview Both-surface contracts for defaults, read caps, and coverage notices.
 * @module tests/tools/comtrade-batch-contract.test
 */
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as serverConfig from '@/config/server-config.js';
import { getDataAvailabilityTool } from '@/mcp-server/tools/definitions/get-data-availability.tool.js';
import { getServicesTradeTool } from '@/mcp-server/tools/definitions/get-services-trade.tool.js';
import { getTopCommoditiesTool } from '@/mcp-server/tools/definitions/get-top-commodities.tool.js';
import { getTopPartnersTool } from '@/mcp-server/tools/definitions/get-top-partners.tool.js';
import { getTradeBalanceTool } from '@/mcp-server/tools/definitions/get-trade-balance.tool.js';
import { getTradeFlowsTool } from '@/mcp-server/tools/definitions/get-trade-flows.tool.js';
import { listServiceCategoriesTool } from '@/mcp-server/tools/definitions/list-service-categories.tool.js';
import { searchCommoditiesTool } from '@/mcp-server/tools/definitions/search-commodities.tool.js';
import {
  ComtradeDataService,
  initComtradeDataService,
  periodFailureError,
} from '@/services/comtrade-data/comtrade-data-service.js';
import {
  ComtradeMetaService,
  initComtradeMetaService,
} from '@/services/comtrade-meta/comtrade-meta-service.js';
import {
  ComtradeReferenceService,
  initComtradeReferenceService,
} from '@/services/comtrade-reference/comtrade-reference-service.js';
import { runToolContract } from '../run-tool-contract.js';

const config = {} as Parameters<typeof initComtradeDataService>[0];
const storage = {} as Parameters<typeof initComtradeDataService>[1];
const record = {
  reporterCode: 842,
  reporterDesc: 'United States',
  partnerCode: 0,
  partnerDesc: 'World',
  flowCode: 'X',
  cmdCode: '11',
  cmdDesc: 'Beverages',
  period: '2022',
  primaryValue: 10,
  aggrLevel: 2,
};
const periods = Array.from({ length: 13 }, (_, i) => String(2000 + i));
const codes = Array.from({ length: 21 }, (_, i) => String(i).padStart(2, '0'));
const { countExpansion } = vi.hoisted(() => ({ countExpansion: vi.fn() }));
vi.mock('@cyanheads/mcp-ts-core/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@cyanheads/mcp-ts-core/utils')>()),
  createCounter: () => ({ add: countExpansion }),
}));
beforeEach(() => {
  countExpansion.mockClear();
  initComtradeDataService(config, storage);
  initComtradeMetaService(config, storage);
  initComtradeReferenceService(config, storage);
  vi.spyOn(ComtradeMetaService.prototype, 'getDataAvailability').mockResolvedValue([]);
  vi.spyOn(ComtradeReferenceService.prototype, 'getCommodityCodes').mockResolvedValue(new Map());
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockRejectedValue(new Error('Unexpected live fetch')),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  getTradeFlowsTool,
  getServicesTradeTool,
  getTradeBalanceTool,
  getTopPartnersTool,
  getTopCommoditiesTool,
])('$name declares upstream_unavailable as the data service throws it', (definition) => {
  const { code, data } = periodFailureError([
    { period: '2022', reason: 'upstream_unavailable', status: 503 },
  ]);
  expect(definition.errors?.find((entry) => entry.reason === 'upstream_unavailable')).toEqual(
    expect.objectContaining({
      code,
      retryable: data?.retryable,
      recovery: (data?.recovery as { hint: string } | undefined)?.hint,
      thrownBy: 'service',
    }),
  );
});

it.each([undefined, 0, 156])(
  'uses AG selectors and World default with partner %s',
  async (partner_code) => {
    // Upstream TOTAL rows without the aggregate row identify no edition, so the AG selector runs.
    const spy = vi
      .spyOn(ComtradeDataService.prototype, 'fetchTradeData')
      .mockResolvedValue({ records: [], totalCount: 2, truncated: false });
    await getTopCommoditiesTool.handler(
      getTopCommoditiesTool.input.parse({
        reporter_code: 842,
        flow_code: 'X',
        period: '2022',
        aggr_level: 4,
        partner_code,
      }),
      createMockContext({ errors: getTopCommoditiesTool.errors }),
    );
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ cmdCode: 'AG4', partnerCode: partner_code ?? 0 }),
      expect.anything(),
      expect.any(Number),
    );
    expect(spy.mock.calls[0]![0]).not.toHaveProperty('aggrLevel');
  },
);
it('keeps preview cap disclosure in every empty record/ranking surface', async () => {
  vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockResolvedValue({
    records: [],
    totalCount: 500,
    truncated: true,
    truncationHint: 'may be incomplete',
  });
  const runs = [
    await runToolContract(getTradeFlowsTool, {
      reporter_code: 842,
      flow_code: 'X',
      period: ['2022'],
    }),
    await runToolContract(getServicesTradeTool, {
      reporter_code: 842,
      flow_code: 'X',
      period: ['2022'],
    }),
    await runToolContract(getTopPartnersTool, {
      reporter_code: 842,
      flow_code: 'X',
      period: '2022',
    }),
    await runToolContract(getTopCommoditiesTool, {
      reporter_code: 842,
      flow_code: 'X',
      period: '2022',
    }),
  ];
  for (const result of runs) {
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ truncated: true });
    expect(JSON.stringify(result.content)).toMatch(/incomplete|truncated/i);
  }
});
it('capped empty balance explains uncertainty in its no_data error', async () => {
  vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockResolvedValue({
    records: [],
    totalCount: 500,
    truncated: true,
  });
  const result = await runToolContract(getTradeBalanceTool, {
    reporter_code: 842,
    period: ['2022'],
  });
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    error: { data: { reason: 'no_data', truncated: true } },
  });
  expect(JSON.stringify(result.content)).toContain('may be incomplete');
});
it.each(['S1', 'S2', 'S3', 'S4', 'SS'])(
  'balance forwards goods %s and discloses capped/reference results',
  async (classification) => {
    vi.spyOn(ComtradeDataService.prototype, 'balanceRequestsPerPeriod').mockReturnValue(2);
    const spy = vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockResolvedValue({
      records: [record],
      totalCount: 500,
      truncated: true,
      referenceNotice: 'Reference descriptions unavailable',
    });
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 842,
      period: ['2022'],
      classification,
    });
    // Both flows share one deadline (epoch ms) passed as the third argument.
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ classificationCode: classification, typeCode: 'C' }),
      expect.anything(),
      expect.any(Number),
    );
    expect(spy.mock.calls[0]![2]).toBe(spy.mock.calls[1]![2]);
    expect(result.isError).not.toBe(true);
    expect(JSON.stringify(result.structuredContent)).toContain('may be partial');
    expect(JSON.stringify(result.content)).toContain('may be partial');
    expect(JSON.stringify(result.structuredContent)).toContain(
      'Reference descriptions unavailable',
    );
    expect(JSON.stringify(result.content)).toContain('Reference descriptions unavailable');
  },
);
it('returns unrounded goods unit values only for known value and positive net weight', async () => {
  const { primaryValue: _, ...missing } = record;
  const records = [
    { ...record, primaryValue: 5977169197.71, netWgt: 120435360, isNetWgtEstimated: true },
    { ...record, primaryValue: 0, netWgt: 10 },
    { ...record, netWgt: 0 },
    { ...record, netWgt: -1 },
    { ...record, qty: 10, grossWgt: 10 },
    { ...missing, netWgt: 1 },
  ].map((entry, partnerCode) => ({ ...entry, partnerCode }));
  vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockResolvedValue({
    records,
    totalCount: 6,
    truncated: false,
  });
  const args = { reporter_code: 842, flow_code: 'X', period: ['2022'] };
  const result = await runToolContract(getTradeFlowsTool, args);
  const rows = getTradeFlowsTool.output.parse(result.structuredContent).records;
  expect(rows[0]).toMatchObject({ unitValueUsdPerKg: 49.629686810501504, isNetWgtEstimated: true });
  expect(rows[1]).toMatchObject({ unitValueUsdPerKg: 0 });
  for (const entry of rows.slice(2)) expect(entry).not.toHaveProperty('unitValueUsdPerKg');
  expect(JSON.stringify(result.content)).toContain('49.629686810501504');
  expect(JSON.stringify(await runToolContract(getServicesTradeTool, args))).not.toContain(
    'unitValueUsdPerKg',
  );
});

it('SITC flows preserve levels without HS labels and disclose reference failure on both surfaces', async () => {
  vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockResolvedValue({
    records: [record],
    totalCount: 1,
    truncated: false,
    referenceNotice: 'Reference descriptions unavailable',
  });
  const result = await runToolContract(getTradeFlowsTool, {
    reporter_code: 842,
    flow_code: 'X',
    period: ['2022'],
    classification: 'S4',
  });
  expect(result.structuredContent).toMatchObject({
    records: [expect.objectContaining({ aggrLevel: 2, primaryValue: 10 })],
  });
  expect(JSON.stringify(result.content)).toContain('primaryValue | aggrLevel |');
  expect(JSON.stringify(result.content)).toContain('`10` | `2` |');
  expect(JSON.stringify(result.content)).not.toContain('HS-');
  for (const surface of [result.structuredContent, result.content])
    expect(JSON.stringify(surface)).toContain('Reference descriptions unavailable');
});
it('bounded arrays serve their caps and name unserved inputs on both surfaces', async () => {
  vi.spyOn(ComtradeDataService.prototype, 'balanceRequestsPerPeriod').mockReturnValue(2);
  const spy = vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockResolvedValue({
    records: [{ ...record, period: '2000' }],
    totalCount: 1,
    truncated: false,
  });
  const runs = [
    await runToolContract(getTradeFlowsTool, {
      reporter_code: 842,
      flow_code: 'X',
      period: periods,
      cmd_code: codes,
    }),
    await runToolContract(getTradeBalanceTool, {
      reporter_code: 842,
      period: periods,
      cmd_code: codes,
    }),
    await runToolContract(getServicesTradeTool, {
      reporter_code: 842,
      flow_code: 'X',
      period: periods,
    }),
  ];
  // Keyless: flows and services serve 8 periods (one request each), balance 4 (two each).
  for (const [result, served] of [
    [runs[0]!, 8],
    [runs[1]!, 4],
    [runs[2]!, 8],
  ] as const) {
    const unserved = periods.slice(served);
    expect(result.isError).not.toBe(true);
    expect(result.content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'text',
          text: expect.stringContaining(
            `**Unserved periods:** ${unserved.join(', ')}. Query them separately.`,
          ),
        }),
      ]),
    );
    expect(result.structuredContent).toMatchObject({ unservedPeriods: unserved });
  }
  for (const result of runs.slice(0, 2)) {
    expect(result.structuredContent).toMatchObject({ unservedCmdCodes: ['20'] });
    expect(result.structuredContent).toHaveProperty(
      'cmdCodesWithoutRecords',
      codes.slice(0, 20).filter((code) => code !== '11'),
    );
    expect(result.content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'text',
          text: expect.stringContaining('**Unserved commodity codes:** 20. Query them separately.'),
        }),
      ]),
    );
  }
  expect(spy.mock.calls.map(([params]) => params.period.split(',').length)).toEqual([8, 4, 4, 8]);
  for (const [params] of spy.mock.calls)
    if (params.cmdCode) expect(params.cmdCode.split(',')).toHaveLength(20);
});

it('records an expanded read once and discloses the distinct unserved suffixes', async () => {
  const spy = vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockResolvedValue({
    records: [record],
    totalCount: 1,
    truncated: false,
  });
  const reporters = Array.from({ length: 21 }, (_, index) => 842 + index);
  const args = {
    reporter_code: [...Array<number>(180).fill(842), ...reporters],
    period: [...Array<string>(108).fill('2000'), ...periods],
    cmd_code: [...Array<string>(180).fill('00'), ...codes],
    flow_code: 'X',
  };
  const result = await runToolContract(getTradeFlowsTool, args);
  expect(spy).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      reporterCode: reporters.slice(0, 20),
      period: periods.slice(0, 8).join(','),
      cmdCode: codes.slice(0, 20).join(','),
    }),
    expect.anything(),
    expect.any(Number),
  );
  expect(result.structuredContent).toMatchObject({
    unservedPeriods: periods.slice(8),
    unservedCmdCodes: ['20'],
    unservedReporters: [862],
  });
  const content = JSON.stringify(result.content);
  expect(content).toContain(periods.slice(8).join(', '));
  expect(content).toContain('Unserved commodity codes:** 20');
  expect(content).toContain('Unserved reporters:** 862');
  expect(countExpansion).toHaveBeenCalledExactlyOnceWith(1, {
    'mcp.tool.name': 'comtrade_get_trade_flows',
  });

  vi.spyOn(serverConfig, 'clampTradeLimits').mockReturnValue(false);
  const strict = await runToolContract(getTradeFlowsTool, args);
  expect(strict.structuredContent).toMatchObject({
    error: { data: { reason: 'invalid_arguments' } },
  });
  expect(JSON.stringify(strict.content)).toContain('expected array to have <=120 items');
  expect(spy).toHaveBeenCalledTimes(1);
  expect(countExpansion).toHaveBeenCalledTimes(1);
});
it.each([
  { selectors: ['11'], records: [], truncated: false, missing: ['11'] },
  { selectors: ['11'], records: [], truncated: true, missing: undefined },
  { selectors: [' '], records: [], truncated: false, missing: undefined },
])(
  'flows coverage distinguishes empty, truncated and default slices ($selectors, $truncated)',
  async ({ selectors, records, truncated, missing }) => {
    vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockResolvedValue({
      records,
      totalCount: truncated ? 500 : 0,
      truncated,
    });
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: 842,
      flow_code: 'X',
      period: ['2022'],
      cmd_code: selectors,
    });
    const text = JSON.stringify(result.content);
    expect(
      (result.structuredContent as { cmdCodesWithoutRecords?: string[] } | undefined)
        ?.cmdCodesWithoutRecords,
    ).toEqual(missing);
    expect(text.includes('**Commodity codes without records:** 11')).toBe(missing !== undefined);
    expect(text).not.toContain('comtrade_search_commodities');
  },
);

it.each([getTradeFlowsTool, getServicesTradeTool])(
  '$name warns about World alongside the breakdown and preserves period and cap disclosures',
  async (definition) => {
    vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockResolvedValue({
      records: [record, { ...record, partnerCode: 156, partnerDesc: 'China' }],
      totalCount: 500,
      truncated: true,
      truncationHint: 'may be incomplete',
      referenceNotice: 'Reference descriptions are unavailable.',
      failedPeriods: [{ period: '2023', reason: 'upstream_unavailable', status: 503 }],
    });
    const result = await runToolContract(definition, {
      reporter_code: 842,
      flow_code: 'X',
      period: ['2022', '2023'],
      offset: 1,
      limit: 1,
    });
    for (const surface of [result.structuredContent, result.content]) {
      const data = JSON.stringify(surface);
      expect(data).toContain('World (partner 0) overlaps the partner breakdown');
      expect(data).toContain('503');
      expect(data).toContain('Reference descriptions are unavailable.');
      expect(data).toContain('may be incomplete');
    }
    expect(result.structuredContent).toMatchObject({
      shown: 1,
      records: [expect.objectContaining({ partnerCode: 156 })],
      unservedPeriods: ['2023'],
    });
  },
);

it('trade flows disclose missing served codes alongside the World warning and edition guidance', async () => {
  vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockResolvedValue({
    records: [
      { ...record, classificationCode: 'H6', primaryValue: 0 },
      { ...record, classificationCode: 'H6', partnerCode: 156, cmdCode: '12' },
    ],
    totalCount: 2,
    truncated: false,
  });
  const result = await runToolContract(getTradeFlowsTool, {
    reporter_code: 842,
    flow_code: 'X',
    period: ['2022'],
    cmd_code: [' ag2 ', '11', '12', '15', '15'],
    offset: 1,
    limit: 1,
  });
  expect(result.structuredContent).toMatchObject({
    cmdCodesWithoutRecords: ['15'],
    records: [expect.objectContaining({ partnerCode: 156, cmdCode: '12' })],
  });
  for (const surface of [result.structuredContent, result.content]) {
    const data = JSON.stringify(surface);
    expect(data).toContain('World (partner 0) overlaps the partner breakdown');
    expect(data).toContain('comtrade_search_commodities');
    expect(data).toContain('H6');
  }
  expect(JSON.stringify(result.content)).toContain('**Commodity codes without records:** 15');
});

it('balance checks both flows in retained periods and keeps the requested commodity list', async () => {
  vi.spyOn(ComtradeDataService.prototype, 'balanceRequestsPerPeriod').mockReturnValue(2);
  vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockImplementation(async (query) =>
    query.flowCode === 'X'
      ? {
          records: [{ ...record, classificationCode: 'H6', primaryValue: 0 }],
          totalCount: 1,
          truncated: false,
          failedPeriods: [{ period: '2023', reason: 'deadline_exceeded' }],
        }
      : {
          records: [
            { ...record, cmdCode: '12', classificationCode: 'H6' },
            { ...record, period: '2023', cmdCode: '15', classificationCode: 'H5' },
          ],
          totalCount: 2,
          truncated: false,
        },
  );
  const result = await runToolContract(getTradeBalanceTool, {
    reporter_code: 842,
    period: ['2022', '2023', '2024'],
    cmd_code: ['11', '12', '15'],
  });
  expect(result.structuredContent).toMatchObject({
    cmdCodes: ['11', '12', '15'],
    cmdCodesWithoutRecords: ['15'],
    unservedPeriods: ['2023'],
  });
  for (const surface of [result.structuredContent, result.content]) {
    const data = JSON.stringify(surface);
    expect(data).toContain('comtrade_search_commodities');
    expect(data).toContain('H6');
    expect(data).toContain('2024 returned no export or import data');
  }
  expect(JSON.stringify(result.content)).toContain('**Commodity codes without records:** 15');
});

it.each([
  { editions: ['H6', 'H5'], truncated: false, missing: ['15'] },
  { editions: ['H6', undefined], truncated: false, missing: ['15'] },
  { editions: ['HS', 'HS'], truncated: false, missing: ['15'] },
  { editions: ['H6', 'H6'], truncated: true, missing: undefined },
])(
  'balance omits edition guidance for uncertain slices ($editions, $truncated)',
  async ({ editions, truncated, missing }) => {
    vi.spyOn(ComtradeDataService.prototype, 'balanceRequestsPerPeriod').mockReturnValue(2);
    vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockImplementation(async (query) => {
      const isImport = query.flowCode === 'M';
      const classificationCode = editions[isImport ? 1 : 0];
      return {
        records: [
          { ...record, ...(classificationCode === undefined ? {} : { classificationCode }) },
        ],
        totalCount: isImport && truncated ? 500 : 1,
        truncated: isImport && truncated,
      };
    });
    const result = await runToolContract(getTradeBalanceTool, {
      reporter_code: 842,
      period: ['2022'],
      cmd_code: ['11', '15'],
    });
    expect(
      (result.structuredContent as { cmdCodesWithoutRecords?: string[] } | undefined)
        ?.cmdCodesWithoutRecords,
    ).toEqual(missing);
    for (const surface of [result.structuredContent, result.content])
      expect(JSON.stringify(surface)).not.toContain('comtrade_search_commodities');
  },
);

it('authenticated access serves 12 periods for every period-batching tool', async () => {
  const spy = vi.spyOn(ComtradeDataService.prototype, 'periodsPerCall').mockReturnValue(12);
  const fetchSpy = vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockResolvedValue({
    records: [{ ...record, period: '2000' }],
    totalCount: 1,
    truncated: false,
  });
  for (const [tool, args] of [
    [getTradeFlowsTool, { reporter_code: 842, flow_code: 'X', period: periods }],
    [getTradeBalanceTool, { reporter_code: 842, period: periods }],
    [getServicesTradeTool, { reporter_code: 842, flow_code: 'X', period: periods }],
  ] as const) {
    const result = await runToolContract(tool, args);
    expect(result.structuredContent).toMatchObject({ unservedPeriods: ['2012'] });
  }
  expect(spy).toHaveBeenCalled();
  for (const [params] of fetchSpy.mock.calls) expect(params.period.split(',')).toHaveLength(12);
});
it.each([
  ['C', undefined, 'HS'],
  ['S', undefined, 'EB'],
  ['S', '', 'EB'],
  ['S', 'EB02', 'EB02'],
] as const)('availability forwards %s/%s as %s', async (type_code, classification, expected) => {
  const spy = vi.spyOn(ComtradeMetaService.prototype, 'getDataAvailability').mockResolvedValue([
    {
      reporterCode: 842,
      reporterDesc: 'United States',
      period: '2022',
      freqCode: 'A',
      typeCode: type_code,
      classificationCode: expected,
      firstReleased: '2023-03-09T19:23:39.45',
      lastReleased: '2024-04-01T08:12:00',
    },
  ]);
  const result = await runToolContract(getDataAvailabilityTool, { type_code, classification });
  expect(spy).toHaveBeenCalledWith(
    expect.objectContaining({ classificationCode: expected }),
    expect.anything(),
    expect.any(Number),
  );
  expect(result.structuredContent).toMatchObject({
    datasets: [
      expect.objectContaining({
        firstReleased: '2023-03-09T19:23:39.45',
        lastReleased: '2024-04-01T08:12:00',
      }),
    ],
  });
  for (const surface of [result.structuredContent, result.content]) {
    expect(JSON.stringify(surface)).toContain('2023-03-09T19:23:39.45');
    expect(JSON.stringify(surface)).toContain('2024-04-01T08:12:00');
    expect(JSON.stringify(surface)).not.toContain('publicationDate');
  }
});
it('catalog searches serve oversized limits as exact pages that continue by nextOffset', async () => {
  vi.spyOn(ComtradeReferenceService.prototype, 'searchCommodityCodes').mockResolvedValue({
    matches: Array.from({ length: 220 }, (_, i) => ({
      id: String(i),
      text: 'test',
      aggrLevel: 2,
      isLeaf: false,
      recommendedQueryCode: String(i),
    })),
  });
  vi.spyOn(ComtradeReferenceService.prototype, 'getServiceCategories').mockResolvedValue({
    status: 'tagged',
    categories: Array.from({ length: 520 }, (_, i) => ({
      id: String(i),
      text: 'test',
      schemes: [],
    })),
  });
  type Page = { limit: number; offset?: number };
  for (const [run, key, total, limit] of [
    [
      (page: Page) =>
        runToolContract(searchCommoditiesTool, { query: 'test', classification: 'H6', ...page }),
      'matches',
      220,
      201,
    ],
    [(page: Page) => runToolContract(listServiceCategoriesTool, page), 'categories', 520, 501],
  ] as const) {
    const first = await run({ limit });
    const second = await run({ limit, offset: limit });
    expect(first.structuredContent).toMatchObject({
      totalMatches: total,
      shown: limit,
      truncated: true,
      offset: 0,
      nextOffset: limit,
    });
    expect(second.structuredContent).toMatchObject({
      totalMatches: total,
      shown: total - limit,
      offset: limit,
    });
    expect(second.structuredContent).not.toHaveProperty('nextOffset');
    const ids = [first, second].flatMap((result) =>
      (result.structuredContent as Record<typeof key, { id: string }[]>)[key].map(
        (entry) => entry.id,
      ),
    );
    expect(ids).toEqual(Array.from({ length: total }, (_, i) => String(i)));
    expect(JSON.stringify(first.content)).toContain(`**${limit - 1}** — test`);
    expect(JSON.stringify(first.content)).not.toContain(`**${limit}** — test`);
    expect(JSON.stringify(first.content)).toContain(`offset=${limit}`);
    expect(JSON.stringify(second.content)).toContain(`**${total - 1}** — test`);
    for (const result of [first, second]) expect(result.isError).not.toBe(true);
  }
});
it('rejects atomic-invalid empty periods and absurd arrays before work', async () => {
  const spy = vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData');
  for (const period of [[], Array(1_001).fill('2022')]) {
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: 842,
      flow_code: 'X',
      period,
    });
    expect(result.isError).toBe(true);
  }
  expect(spy).not.toHaveBeenCalled();
  expect(searchCommoditiesTool.input.safeParse({ query: 'test', limit: 0 }).success).toBe(false);
});
