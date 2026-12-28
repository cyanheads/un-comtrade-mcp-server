/** tests/tools/trade-selections.test.ts — expanded selectors through the HTTP boundary. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as config from '@/config/server-config.js';
import { getServicesTradeTool } from '@/mcp-server/tools/definitions/get-services-trade.tool.js';
import { getTradeBalanceTool } from '@/mcp-server/tools/definitions/get-trade-balance.tool.js';
import { getTradeFlowsTool } from '@/mcp-server/tools/definitions/get-trade-flows.tool.js';
import {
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
import { runToolContract } from '../run-tool-contract.js';

const app = {} as Parameters<typeof initComtradeDataService>[0];
const storage = {} as Parameters<typeof initComtradeDataService>[1];
const row = {
  reporterCode: 276,
  reporterDesc: 'Germany',
  partnerCode: 0,
  partnerDesc: 'World',
  period: '2022',
  flowCode: 'M',
  cmdCode: 'TOTAL',
  motCode: 0,
  customsCode: 'C00',
  partner2Code: 0,
  primaryValue: 10,
};
const args = { reporter_code: 276, period: ['2022'] };
const uk = { ...row, partnerCode: 826, partnerDesc: 'United Kingdom' };
const requests: URLSearchParams[] = [];
const reply = vi.fn<(params: URLSearchParams) => Response>();
beforeEach(() => {
  vi.useFakeTimers();
  initComtradeDataService(app, storage);
  initComtradeReferenceService(app, storage);
  initComtradeMetaService(app, storage);
  vi.spyOn(ComtradeMetaService.prototype, 'getDataAvailability').mockResolvedValue([]);
  vi.spyOn(config, 'getServerConfig').mockReturnValue({
    ...config.getServerConfig(),
    subscriptionKey: '',
  });
  requests.length = 0;
  reply.mockImplementation(() => Response.json({ data: [] }));
  vi.stubGlobal('fetch', async (input: string) => {
    const params = new URL(input).searchParams;
    requests.push(params);
    return reply(params);
  });
});
afterEach(() => {
  getComtradeDataService().dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function finish<T>(run: Promise<T>) {
  await vi.runAllTimersAsync();
  return run;
}

it('combines World exports and imports for eight keyless periods, preserving gaps and deadlines', async () => {
  reply.mockImplementation((params) => {
    const period = params.get('period');
    if (period === '2020') return new Response('', { status: 503 });
    return Response.json({
      data: [
        { ...row, period },
        ...(period === '2021' ? [] : [{ ...row, period, flowCode: 'X', primaryValue: 15 }]),
      ],
    });
  });
  const result = await finish(
    runToolContract(getTradeBalanceTool, {
      ...args,
      period: ['2022', '2022', '2021', '2020', '2019', '2018', '2017', '2016', '2015', '2014'],
    }),
  );
  expect(requests[0]?.get('flowCode')).toBe('M,X');
  expect(requests[0]?.get('breakdownMode')).toBe('classic');
  expect(result.structuredContent).toMatchObject({
    partnerCode: 0,
    unservedPeriods: ['2020', '2014'],
    periods: expect.arrayContaining([
      expect.objectContaining({ period: '2022', balanceUsd: 5 }),
      expect.objectContaining({
        period: '2021',
        note: expect.stringContaining('Import data only'),
      }),
      expect.objectContaining({ period: '2015', balanceUsd: 5 }),
    ]),
  });
  expect(JSON.stringify(result.content)).toContain('2020, 2014');
});

it('separates partners, commodity gaps and missing sides before computing balances', async () => {
  reply.mockImplementation(() =>
    Response.json({
      data: [
        { ...row, cmdCode: '01' },
        { ...row, cmdCode: '01', flowCode: 'X', primaryValue: 25 },
        { ...uk, cmdCode: '02', flowCode: 'X', primaryValue: 34 },
        { ...uk, cmdCode: '02', flowCode: 'X', motCode: 10, primaryValue: 111 },
      ],
    }),
  );
  const result = await finish(
    runToolContract(getTradeBalanceTool, {
      ...args,
      partner_code: [0, ' 826 ', 826, 999],
      cmd_code: ['01', '02'],
    }),
  );
  expect(requests).toHaveLength(1);
  expect(requests[0]?.get('partnerCode')).toBe('0,826,999');
  expect(result.structuredContent).not.toHaveProperty('partnerCode');
  expect(result.structuredContent).toMatchObject({
    periods: [
      { partnerCode: 0, partnerDesc: 'World', balanceUsd: 15, cmdCodesWithoutRecords: ['02'] },
      {
        partnerCode: 826,
        partnerDesc: 'United Kingdom',
        exportsUsd: 34,
        note: expect.stringContaining('Export data only'),
        cmdCodesWithoutRecords: ['01'],
      },
      { partnerCode: 999, note: expect.stringContaining('No export or import') },
    ],
    partnersWithoutRecords: [{ partnerCode: 999, referenceStatus: 'unknown' }],
  });
  for (const field of [
    'World (partner 0) overlaps',
    'United Kingdom',
    '999',
    'Export data only',
    'Commodity codes without records',
  ])
    expect(JSON.stringify(result.content)).toContain(field);
});

it.each([499, 500])('retains raw cap evidence when %i rows reduce to two totals', async (count) => {
  reply.mockImplementation(() =>
    Response.json({
      data: [row, { ...row, flowCode: 'X' }, ...Array(count - 2).fill({ ...row, motCode: 1 })],
    }),
  );
  const result = await finish(runToolContract(getTradeBalanceTool, { ...args, partner_code: [0] }));
  const output = getTradeBalanceTool.output.parse(result.structuredContent);
  expect(output.partnerCode).toBeUndefined();
  expect(output.periods[0]).toMatchObject({ partnerCode: 0, exportsUsd: 10, importsUsd: 10 });
  expect(output.periods[0]?.balanceUsd).toBe(count === 500 ? undefined : 0);
  if (count === 500) expect(JSON.stringify(result.content)).toContain('500 records');
});

it.each([499, 500])(
  'distinguishes a missing partner or side from a capped preview at %i rows',
  async (count) => {
    reply.mockImplementation(() => Response.json({ count, data: [row, { ...uk, flowCode: 'X' }] }));
    const result = await finish(
      runToolContract(getTradeBalanceTool, { ...args, partner_code: [0, 826, 156] }),
    );
    const output = getTradeBalanceTool.output.parse(result.structuredContent);
    const text = JSON.stringify(result.content);
    expect(output.periods).toHaveLength(3);
    if (count === 500) {
      for (const period of output.periods) expect(period.note).toContain('coverage is unknown');
      expect(result.structuredContent).not.toHaveProperty('partnersWithoutRecords');
      expect(text).toContain('coverage is unknown');
      expect(text).not.toMatch(/data only|no .*data found/i);
    } else {
      expect(output.periods[0]?.note).toContain('Import data only');
      expect(output.periods[1]?.note).toContain('Export data only');
      expect(output.periods[2]?.note).toContain('No export or import data');
      expect(text).not.toContain('coverage is unknown');
    }
  },
);

it.each([276, 250])(
  'keeps every unserved selection on empty balance errors for reporter %i',
  async (reporter_code) => {
    vi.spyOn(ComtradeReferenceService.prototype, 'getReporterStatus').mockImplementation((code) =>
      code === 250
        ? { referenceStatus: 'partner_only', name: 'Metropolitan France' }
        : { referenceStatus: 'unknown' },
    );
    const result = await finish(
      runToolContract(getTradeBalanceTool, {
        reporter_code,
        period: ['2020', '2021', '2022', '2023', '2024'],
        cmd_code: Array.from({ length: 21 }, (_, i) => String(10 + i)),
        partner_code: Array.from({ length: 21 }, (_, i) => 100 + i),
      }),
    );
    expect(result.structuredContent).toMatchObject({
      error: {
        data: {
          reason: reporter_code === 250 ? 'partner_only_reporter' : 'no_data',
          unservedPartners: [120],
          unservedCmdCodes: ['30'],
          unservedPeriods: ['2024'],
        },
      },
    });
    for (const value of ['120', '2024', '30'])
      expect(JSON.stringify(result.content)).toContain(value);
  },
);

it.each([{ partner_code: 490 }, { partner_code: [490] }, { partner_code: [0, 490] }])(
  'preserves scheme guidance alongside area advice for Taiwan services (%j)',
  async ({ partner_code }) => {
    vi.spyOn(ComtradeReferenceService.prototype, 'getReporterStatus').mockImplementation((code) =>
      code === 250
        ? {
            referenceStatus: 'partner_only',
            name: 'Metropolitan France',
            suggestedReporterCode: 251,
            suggestionBasis: 'iso3',
            suggestedReporterName: 'France',
          }
        : { referenceStatus: 'unknown' },
    );
    vi.spyOn(ComtradeReferenceService.prototype, 'getServiceCategories').mockResolvedValue({
      status: 'tagged',
      categories: [{ id: 'SG', text: 'Financial services', schemes: ['EB10S'] }],
    });
    const result = await finish(
      runToolContract(getServicesTradeTool, {
        ...args,
        reporter_code: 250,
        partner_code,
        service_code: ['SG'],
        flow_code: ['M', 'X'],
      }),
    );
    for (const phrase of [
      '251',
      'Taiwan services',
      'SG belongs to EB10S',
      'comtrade_get_data_availability',
    ]) {
      expect(result.structuredContent).toMatchObject({ notice: expect.stringContaining(phrase) });
      expect(JSON.stringify(result.content)).toContain(phrase);
    }
  },
);

it.each(['balance', 'goods', 'services'])(
  'never interprets an unidentified %s period as an empty year',
  async (kind) => {
    vi.spyOn(config, 'getServerConfig').mockReturnValue({
      ...config.getServerConfig(),
      subscriptionKey: 'test',
    });
    reply.mockImplementation((query) =>
      Response.json({ data: [{ ...row, flowCode: query.get('flowCode'), period: undefined }] }),
    );
    const call = (period: string[]) => {
      const selection = { ...args, period, partner_code: 0, flow_code: 'M' };
      if (kind === 'balance') return runToolContract(getTradeBalanceTool, { ...args, period });
      if (kind === 'goods') return runToolContract(getTradeFlowsTool, selection);
      return runToolContract(getServicesTradeTool, selection);
    };
    const ambiguous = await finish(call(['2022', '2023']));
    expect(ambiguous.structuredContent).toMatchObject({
      error: { data: { reason: 'invalid_upstream_response' } },
    });
    expect(JSON.stringify(ambiguous.content)).toContain('invalid_upstream_response');
    const identified = await finish(call(['2022']));
    expect(identified.isError).not.toBe(true);
    expect(identified.structuredContent).toMatchObject({
      [kind === 'balance' ? 'periods' : 'records']: [{ period: '2022' }],
    });
    expect(JSON.stringify(identified.content)).toContain('2022');
  },
);

it.each([{ partner_code: 381 }, { partner_code: [381] }, { partner_code: [381, 826] }])(
  'keeps a different UN partner identity visible in the balance for %j',
  async ({ partner_code }) => {
    const italy = { ...row, partnerCode: 380, partnerDesc: 'Italy' };
    reply.mockImplementation(() =>
      Response.json({
        data: [
          italy,
          { ...italy, flowCode: 'X', primaryValue: 14 },
          ...(Array.isArray(partner_code) && partner_code.includes(826)
            ? [uk, { ...uk, flowCode: 'X', primaryValue: 8 }]
            : []),
        ],
      }),
    );
    const result = await finish(runToolContract(getTradeBalanceTool, { ...args, partner_code }));
    expect(result.isError).not.toBe(true);
    const output = getTradeBalanceTool.output.parse(result.structuredContent);
    if (Array.isArray(partner_code)) {
      expect(output.periods).toContainEqual(
        expect.objectContaining({ partnerCode: 380, balanceUsd: 4 }),
      );
      expect(output.periods.find((item) => item.partnerCode === 381)).not.toHaveProperty(
        'balanceUsd',
      );
      if (partner_code.includes(826))
        expect(output.periods).toContainEqual(
          expect.objectContaining({ partnerCode: 826, balanceUsd: -2 }),
        );
    } else {
      expect(output).toMatchObject({ partnerCode: 380, periods: [{ balanceUsd: 4 }] });
    }
    expect(result.structuredContent).toMatchObject({ notice: expect.stringContaining('380') });
    expect(JSON.stringify(result.content)).toContain('Italy');
    expect(JSON.stringify(result.content)).toContain('381');
  },
);

it('keeps the actual reporter code when UN Comtrade returns a different area', async () => {
  const italy = { ...row, reporterCode: 380, reporterDesc: 'Italy' };
  reply.mockImplementation(() =>
    Response.json({ data: [italy, { ...italy, flowCode: 'X', primaryValue: 40 }] }),
  );
  const result = await finish(
    runToolContract(getTradeBalanceTool, { ...args, reporter_code: 381 }),
  );
  expect(result.structuredContent).toMatchObject({
    reporterCode: 380,
    reporterDesc: 'Italy',
    periods: [{ balanceUsd: 30 }],
    notice: expect.stringContaining('381'),
  });
  expect(JSON.stringify(result.content)).toContain('380');
});

it.each([{ partnerCode: 380 }, { reporterCode: 380 }])(
  'never merges conflicting scalar balance identities %j',
  async (extra) => {
    reply.mockImplementation(() =>
      Response.json({ data: [row, { ...row, flowCode: 'X', ...extra }] }),
    );
    const result = await finish(runToolContract(getTradeBalanceTool, args));
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason: 'invalid_upstream_response' } },
    });
    expect(JSON.stringify(result.content)).toContain('invalid_upstream_response');
  },
);

it('rejects combined balance rows lacking flow identity on both surfaces', async () => {
  reply.mockImplementation(() => Response.json({ data: [{ ...row, flowCode: undefined }] }));
  const result = await finish(runToolContract(getTradeBalanceTool, args));
  expect(result.structuredContent).toMatchObject({
    error: {
      data: {
        reason: 'invalid_upstream_response',
        recovery: { hint: expect.stringContaining('Retry') },
      },
    },
  });
  expect(JSON.stringify(result.content)).toContain('invalid_upstream_response');
});

it.each([
  ['HS', 'AG2', 2, 1],
  ['HS', 'AG2', 3, 2],
  ['HS', 'AG4', 1, 2],
  ['HS', 'AG6', 1, 2],
  ['S4', 'AG1', 20, 1],
  ['S2', 'AG2', 2, 1],
  ['S1', 'AG2', 3, 2],
  ['SS', 'AG3', 1, 2],
] as const)(
  'bounds %s %s for %i partners before requesting data',
  async (classification, code, count, expected) => {
    const partners = Array.from({ length: count }, (_, index) => index);
    await finish(
      runToolContract(getTradeBalanceTool, {
        ...args,
        classification,
        cmd_code: [code],
        partner_code: partners,
      }),
    );
    expect(requests.map((query) => query.get('flowCode'))).toEqual(
      expected === 1 ? ['M,X'] : ['X', 'M'],
    );
  },
);

it('splits a 520-tuple query but combines 480 tuples', async () => {
  const partners = Array.from({ length: 13 }, (_, index) => index);
  const codes = Array.from({ length: 20 }, (_, index) => String(index + 10));
  await finish(
    runToolContract(getTradeBalanceTool, {
      ...args,
      classification: 'B4',
      cmd_code: codes,
      partner_code: partners.slice(0, 12),
    }),
  );
  await finish(
    runToolContract(getTradeBalanceTool, {
      ...args,
      classification: 'B4',
      cmd_code: codes,
      partner_code: partners,
    }),
  );
  expect(requests.map((query) => query.get('flowCode'))).toEqual(['M,X', 'X', 'M']);
});

it('matches separate authenticated flow arithmetic, withholding only the unknown pair', async () => {
  const data = [
    row,
    { ...row, flowCode: 'X', primaryValue: 0 },
    uk,
    { ...uk, flowCode: 'X', primaryValue: null },
  ];
  reply.mockImplementation((query) =>
    Response.json({
      data: data.filter((record) => query.get('flowCode')?.split(',').includes(record.flowCode)),
    }),
  );
  const input = { ...args, partner_code: [0, 826] };
  const combined = await finish(runToolContract(getTradeBalanceTool, input));
  vi.spyOn(config, 'getServerConfig').mockReturnValue({
    ...config.getServerConfig(),
    subscriptionKey: 'test',
  });
  const split = await finish(runToolContract(getTradeBalanceTool, input));
  expect(requests.map((query) => query.get('flowCode'))).toEqual(['M,X', 'X', 'M']);
  expect(combined.structuredContent).toEqual(split.structuredContent);
  expect(combined.content).toEqual(split.content);
  const output = getTradeBalanceTool.output.parse(combined.structuredContent);
  expect(output.periods[0]).toMatchObject({ partnerCode: 0, balanceUsd: -10, coverageRatio: 0 });
  expect(output.periods[1]).not.toHaveProperty('balanceUsd');
  expect(output.periods[1]?.note).toContain('unknown');
});

it('retains the no_data error and distinguishes catalog roles on an empty list query', async () => {
  vi.spyOn(ComtradeReferenceService.prototype, 'isPartnerCode').mockImplementation(
    (code) => code === 0,
  );
  vi.spyOn(ComtradeReferenceService.prototype, 'getReporterStatus').mockImplementation((code) =>
    code === 0
      ? { referenceStatus: 'partner_only', name: 'World' }
      : code === 999
        ? { referenceStatus: 'unknown' }
        : { referenceStatus: 'reporter', name: 'Reported area' },
  );
  const result = await finish(
    runToolContract(getTradeBalanceTool, { ...args, partner_code: [0, 100, 999] }),
  );
  expect(result.structuredContent).toMatchObject({
    error: {
      data: {
        reason: 'no_data',
        partnersWithoutRecords: [
          { partnerCode: 0, referenceStatus: 'partner', name: 'World' },
          { partnerCode: 100, referenceStatus: 'reporter_only' },
          { partnerCode: 999, referenceStatus: 'unknown' },
        ],
      },
    },
  });
  for (const fragment of ['no_data', 'World', 'reporter_only', '999', 'unknown'])
    expect(JSON.stringify(result.content)).toContain(fragment);
});

it('batches twelve authenticated periods with expanded filters and keeps balance split', async () => {
  vi.spyOn(config, 'getServerConfig').mockReturnValue({
    ...config.getServerConfig(),
    subscriptionKey: 'test',
  });
  const period = Array.from({ length: 13 }, (_, index) => String(2022 - index));
  reply.mockImplementation((params) =>
    Response.json({ data: [{ ...row, flowCode: params.get('flowCode') === 'M' ? 'M' : 'X' }] }),
  );
  const input = { ...args, period, partner_code: [0, 826] };
  const balance = await finish(runToolContract(getTradeBalanceTool, input));
  expect(balance.structuredContent).toMatchObject({ unservedPeriods: ['2010'] });
  await finish(runToolContract(getTradeFlowsTool, { ...input, flow_code: [' xop ', 'X', 'XOP'] }));
  expect(requests.map((query) => query.get('flowCode'))).toEqual(['X', 'M', 'XOP,X']);
  for (const query of requests) {
    expect(query.get('period')).toBe(period.slice(0, 12).join(','));
    expect(query.get('partnerCode')).toBe('0,826');
  }
});

it('normalizes before both 20-code caps, and checks partner, flow and scheme gaps before paging', async () => {
  vi.spyOn(ComtradeReferenceService.prototype, 'getServiceCategories').mockResolvedValue({
    status: 'tagged',
    categories: [
      { id: 'SG', text: 'Financial', schemes: ['EB10S'] },
      { id: '7', text: 'Financial', schemes: ['EB10'] },
    ],
  });
  vi.spyOn(ComtradeReferenceService.prototype, 'isPartnerCode').mockImplementation(
    (code) => code === 490,
  );
  vi.spyOn(ComtradeReferenceService.prototype, 'getReporterStatus').mockImplementation((code) =>
    code === 490
      ? { referenceStatus: 'reporter', name: 'Other Asia, nes' }
      : { referenceStatus: 'unknown' },
  );
  reply.mockImplementation(() =>
    Response.json({
      data: [
        { ...row, cmdCode: 'S' },
        { ...uk, cmdCode: 'SG' },
      ],
    }),
  );
  const extra = Array.from({ length: 18 }, (_, i) => i + 200);
  const result = await finish(
    runToolContract(getServicesTradeTool, {
      ...args,
      flow_code: [' m ', 'M', 'x'],
      partner_code: [0, ' 826 ', 826, 490, ...extra],
      service_code: [' s ', 'S', ' sg ', '7', ...extra.map(String)],
      limit: 1,
    }),
  );
  expect(requests[0]?.get('partnerCode')).toBe([0, 826, 490, ...extra.slice(0, 17)].join(','));
  expect(requests[0]?.get('cmdCode')).toBe(['S', 'SG', '7', ...extra.slice(0, 17)].join(','));
  expect(requests[0]?.get('flowCode')).toBe('M,X');
  expect(result.structuredContent).toMatchObject({
    unservedPartners: [217],
    unservedServiceCodes: ['217'],
    flowsWithoutRecords: ['X'],
    shown: 1,
    partnersWithoutRecords: expect.arrayContaining([
      {
        partnerCode: 490,
        referenceStatus: 'partner',
        name: 'Other Asia, nes',
        suggestedPartnerCode: 158,
      },
    ]),
    serviceCodesWithoutRecords: ['7', ...extra.slice(0, 17).map(String)],
  });
  for (const text of [
    'World (partner 0)',
    'Taiwan services',
    'Unserved service codes:** 217',
    'Unserved partners:** 217',
    'Flows without records:** X',
    'Other Asia, nes',
    'Service code 7 belongs to EB10',
  ])
    expect(JSON.stringify(result.content)).toContain(text);
});

it.each(['complete', 'capped', 'failed'])(
  'reports gaps only for a %s selection regardless of page',
  async (mode) => {
    reply.mockImplementation((query) =>
      query.get('period') === '2021'
        ? new Response('', { status: 503 })
        : Response.json({
            count: mode === 'capped' ? 500 : 2,
            data: [row, { ...uk, flowCode: 'X' }],
          }),
    );
    const result = await finish(
      runToolContract(getTradeFlowsTool, {
        ...args,
        period: mode === 'failed' ? ['2022', '2021'] : args.period,
        flow_code: ['M', 'X', 'DX'],
        partner_code: [0, 826, 999],
        offset: 2,
      }),
    );
    expect(result.structuredContent).toMatchObject({ shown: 0 });
    if (mode === 'complete') {
      expect(result.structuredContent).toMatchObject({
        flowsWithoutRecords: ['DX'],
        partnersWithoutRecords: [{ partnerCode: 999 }],
      });
      expect(JSON.stringify(result.content)).toContain('need not publish every flow');
    } else {
      expect(result.structuredContent).not.toHaveProperty('flowsWithoutRecords');
      expect(result.structuredContent).not.toHaveProperty('partnersWithoutRecords');
    }
  },
);
