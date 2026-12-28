/** tests/tools/trade-page.test.ts — goods and services paging contract and clamp telemetry. */

import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, getEnrichment } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as serverConfig from '@/config/server-config.js';
import { getServicesTradeTool } from '@/mcp-server/tools/definitions/get-services-trade.tool.js';
import { getTradeFlowsTool } from '@/mcp-server/tools/definitions/get-trade-flows.tool.js';
import { formatTradePage } from '@/mcp-server/tools/trade-page.js';
import {
  ComtradeDataService,
  getComtradeDataService,
  initComtradeDataService,
} from '@/services/comtrade-data/comtrade-data-service.js';
import {
  ComtradeMetaService,
  initComtradeMetaService,
} from '@/services/comtrade-meta/comtrade-meta-service.js';
import { initComtradeReferenceService } from '@/services/comtrade-reference/comtrade-reference-service.js';
import { readTradeTable } from '../fixtures/read-trade-table.js';
import { runToolContract } from '../run-tool-contract.js';

const { add } = vi.hoisted(() => ({ add: vi.fn() }));
vi.mock('@cyanheads/mcp-ts-core/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@cyanheads/mcp-ts-core/utils')>()),
  createCounter: () => ({ add }),
}));

const config = {} as Parameters<typeof initComtradeDataService>[0];
const storage = {} as Parameters<typeof initComtradeDataService>[1];
const args = { reporter_code: 842, flow_code: 'X', period: ['2023'] } as const;
const record = {
  reporterCode: 842,
  reporterDesc: 'United States',
  partnerCode: 276,
  partnerDesc: 'Germany',
  cmdCode: '01',
  cmdDesc: 'A | B\n`second line` \\ <unit>',
  period: '2023',
  flowCode: 'X',
  primaryValue: 0,
  isReported: false,
};

function textOf(result: Awaited<ReturnType<typeof runToolContract>>): string {
  return (result.content ?? []).map((block) => (block as { text: string }).text).join('\n');
}

beforeEach(() => {
  initComtradeDataService(config, storage);
  initComtradeReferenceService(config, storage);
  initComtradeMetaService(config, storage);
  vi.spyOn(ComtradeMetaService.prototype, 'getDataAvailability').mockResolvedValue([]);
  add.mockClear();
});

afterEach(() => {
  getComtradeDataService().dispose();
  vi.restoreAllMocks();
});

it('keeps exact unit values and flow identity in both shared fields and paged rows', async () => {
  const rows = ['M', 'X'].map((flowCode) => ({
    ...record,
    flowCode,
    primaryValue: 390098115,
    netWgt: 60782010,
  }));
  vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockResolvedValue({
    records: rows,
    totalCount: 2,
    truncated: false,
  });
  const expected = rows.map((r) => ({ ...r, unitValueUsdPerKg: 6.417986423943532 }));
  for (const [offset, limit] of [
    [0, 2],
    [1, 1],
    [2, 1],
  ] as const) {
    const result = await runToolContract(getTradeFlowsTool, {
      reporter_code: 842,
      flow_code: ['X', 'M'],
      period: ['2023'],
      offset,
      limit,
    });
    expect(result.structuredContent).toMatchObject({
      records: expected.slice(offset, offset + limit),
    });
    expect(result.structuredContent).not.toHaveProperty('flowsWithoutRecords');
    if (offset < 2)
      expect(readTradeTable(textOf(result))).toEqual(expected.slice(offset, offset + limit));
  }
});

describe.each([getTradeFlowsTool, getServicesTradeTool])('$name', (tool) => {
  it('walks reordered rows through tie breaks and stops at the normalized count', async () => {
    const tied = { ...record, primaryValue: 1 };
    const world = { ...record, partnerCode: 0, partnerDesc: 'World' };
    const expected = [world, record, tied];
    const spy = vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData');
    let offset = 0;
    for (const [index, reordering] of [
      [tied, world, record],
      [tied, record, world],
      [record, world, tied],
    ].entries()) {
      spy.mockResolvedValueOnce({ records: reordering, totalCount: 500, truncated: true });
      const result = await runToolContract(tool, { ...args, period: ['2023'], limit: 1, offset });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        records: [expected[index]],
        offset,
        shown: 1,
        totalCount: 500,
        truncated: true,
      });
      const text = textOf(result);
      expect(readTradeTable(text)).toEqual([expected[index]]);
      expect(text).toContain('Upstream truncated:** true');
      expect(text).toContain('World');
      const next = (result.structuredContent as { nextOffset?: number } | undefined)?.nextOffset;
      if (index < 2) {
        expect(next).toBe(index + 1);
        expect(text).toContain(`offset=${index + 1}`);
        offset = Number(next);
      } else {
        expect(result.structuredContent).not.toHaveProperty('nextOffset');
        expect(text).not.toContain('Continue with');
      }
    }
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it('returns the default page, clamps larger requests, and discloses it on both surfaces', async () => {
    const rows = Array.from({ length: 1_001 }, (_, partnerCode) => ({ ...record, partnerCode }));
    vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockResolvedValue({
      records: rows,
      totalCount: rows.length,
      truncated: false,
    });
    const initial = await runToolContract(tool, { ...args, period: ['2023'] });
    expect(initial.structuredContent).toMatchObject({ shown: 25, offset: 0, nextOffset: 25 });
    const initialText = textOf(initial);
    expect(initialText).toContain('**Same on every row:** ');
    expect(initialText.split('\n').find((line) => line.startsWith('| '))).toBe('| partnerCode |');
    expect(readTradeTable(initialText)).toEqual(rows.slice(0, 25));
    expect(add).not.toHaveBeenCalled();

    const clamped = await runToolContract(tool, { ...args, period: ['2023'], limit: 1_001 });
    expect(clamped.structuredContent).toMatchObject({
      shown: 1_000,
      nextOffset: 1_000,
      truncated: false,
      limitClamp: { requested: 1_001, applied: 1_000 },
    });
    expect(readTradeTable(textOf(clamped))).toHaveLength(1_000);
    expect(textOf(clamped)).toContain('Requested limit 1001 was reduced to 1000.');
    expect(add).toHaveBeenCalledExactlyOnceWith(1, { 'mcp.tool.name': tool.name });
  });

  it('hoists constant fields in content while keeping structuredContent records intact', async () => {
    const first = { ...record, partnerCode: 276, partnerDesc: 'Germany', primaryValue: 0 };
    const second = {
      ...record,
      partnerCode: 392,
      partnerDesc: 'Japan',
      primaryValue: 0,
    };
    vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockResolvedValue({
      records: [first, second],
      totalCount: 2,
      truncated: false,
    });
    const result = await runToolContract(tool, { ...args, period: ['2023'] });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      records: [first, second],
      shown: 2,
      offset: 0,
      totalCount: 2,
    });
    const text = textOf(result);
    const sharedLine = text.split('\n').find((line) => line.startsWith('**Same on every row:** '));
    expect(sharedLine).toBeDefined();
    expect(sharedLine).toContain('reporterCode `842`');
    expect(sharedLine).toContain('primaryValue `0`');
    expect(sharedLine).toContain('isReported `false`');
    expect(text.split('\n').find((line) => line.startsWith('| '))).toBe(
      '| partnerCode | partnerDesc |',
    );
    expect(readTradeTable(text)).toEqual([first, second]);
  });

  it('distinguishes past-end pages from empty results', async () => {
    const spy = vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData');
    spy.mockResolvedValueOnce({
      records: [record, { ...record, partnerCode: 0 }],
      totalCount: 10,
      truncated: false,
    });
    spy.mockResolvedValueOnce({ records: [], totalCount: 0, truncated: false });
    const past = await runToolContract(tool, { ...args, period: ['2023'], offset: 2 });
    expect(past.structuredContent).toMatchObject({
      records: [],
      shown: 0,
      offset: 2,
      totalCount: 10,
      notice: expect.stringContaining('The largest offset that returns a row is 1.'),
    });
    expect(past.structuredContent).not.toHaveProperty('nextOffset');
    expect(textOf(past)).toContain('The largest offset that returns a row is 1.');
    expect(textOf(past)).toContain('World');
    const empty = await runToolContract(tool, { ...args, period: ['2023'], offset: 2 });
    const emptyNotice = (empty.structuredContent as { notice?: string } | undefined)?.notice;
    expect(emptyNotice).toMatch(/No .*records found/);
    expect(textOf(empty)).toContain(String(emptyNotice));
    expect(textOf(empty)).not.toContain('past the end');
  });

  it('validates paging inputs and advertises the enforced strict maximum', async () => {
    const spy = vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData');
    const advertisedLimit = () => z.toJSONSchema(tool.input, { io: 'input' }).properties?.limit;
    expect(advertisedLimit()).toMatchObject({ type: 'integer', minimum: 1, default: 25 });
    expect(advertisedLimit()).not.toHaveProperty('maximum', expect.any(Number));
    vi.spyOn(serverConfig, 'clampTradeLimits').mockReturnValue(false);
    expect(advertisedLimit()).toMatchObject({ maximum: 1_000 });
    expect(tool.input.safeParse({ ...args, limit: 1_000 }).success).toBe(true);
    for (const invalid of [
      { limit: 0 },
      { limit: 1.5 },
      { limit: 1_001 },
      { offset: -1 },
      { offset: 0.5 },
    ]) {
      const result = await runToolContract(tool, { ...args, period: ['2023'], ...invalid });
      expect(result.isError).toBe(true);
      const field = Object.keys(invalid)[0]!;
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.InvalidParams,
          data: { reason: 'invalid_arguments', recovery: { hint: expect.stringContaining(field) } },
        },
      });
      expect(textOf(result)).toContain(field);
    }
    expect(spy).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
  });
});

it('logs a clamp once and bypasses the clamp and fetch when already cancelled', async () => {
  const fetch = vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData').mockResolvedValue({
    records: [],
    totalCount: 0,
    truncated: false,
  });
  const controller = new AbortController();
  const ctx = createMockContext({ errors: getTradeFlowsTool.errors, signal: controller.signal });
  const info = vi.spyOn(ctx.log, 'info');
  const input = getTradeFlowsTool.input.parse({ ...args, limit: 1_001 });
  await getTradeFlowsTool.handler(input, ctx);
  expect(info.mock.calls.filter(([message]) => message === 'Trade page limit clamped')).toEqual([
    ['Trade page limit clamped', { requested: 1_001, applied: 1_000 }],
  ]);
  expect(getEnrichment(ctx).limitClamp).toEqual({ requested: 1_001, applied: 1_000 });
  controller.abort();
  await expect(getTradeFlowsTool.handler(input, ctx)).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(add).toHaveBeenCalledTimes(1);
});

describe('formatTradePage', () => {
  const fields = [
    'reporterCode',
    'reporterDesc',
    'partnerCode',
    'partnerDesc',
    'cmdCode',
    'cmdDesc',
    'period',
    'flowCode',
    'primaryValue',
    'qty',
    'isReported',
  ] as const;

  const render = (
    records: readonly Record<string, string | number | boolean | undefined>[],
    overrides: {
      totalCount?: number;
      offset?: number;
      nextOffset?: number;
      truncated?: boolean;
      truncationHint?: string;
    } = {},
  ) =>
    formatTradePage(
      'Trade Flow Records',
      {
        records,
        totalCount: overrides.totalCount ?? records.length,
        shown: records.length,
        offset: overrides.offset ?? 0,
        nextOffset: overrides.nextOffset,
        truncated: overrides.truncated ?? false,
        truncationHint: overrides.truncationHint,
      },
      fields,
    )[0]!.text;

  it('omits the table and shared line for 0 records', () => {
    const text = render([]);
    expect(text).not.toContain('**Same on every row:**');
    expect(text).not.toContain('| --- |');
    expect(readTradeTable(text)).toEqual([]);
  });

  it('renders a single-row table in field order with escaped literals and no shared line', () => {
    const special = {
      ...record,
      cmdDesc: 'Coffee, roasted | `bold`, "quoted" \\ line\u2028break\u2029end',
      qty: undefined,
    };
    const text = render([special]);
    expect(text).not.toContain('**Same on every row:**');
    expect(text).not.toContain('| qty |');
    const headerLine = text.split('\n').find((line) => line.startsWith('| '));
    expect(headerLine).toBe(
      '| reporterCode | reporterDesc | partnerCode | partnerDesc | cmdCode | cmdDesc | period | flowCode | primaryValue | isReported |',
    );
    const { qty: _omitted, ...expected } = special;
    expect(readTradeTable(text)).toEqual([expected]);
  });

  it('keeps the full table with no shared line when all present fields are identical across rows', () => {
    const text = render([record, { ...record }]);
    expect(text).not.toContain('**Same on every row:**');
    expect(readTradeTable(text)).toEqual([record, record]);
  });

  it('keeps the full table with no shared line when no field is shared across rows', () => {
    const first = {
      reporterCode: 842,
      reporterDesc: 'United States',
      partnerCode: 276,
      partnerDesc: 'Germany',
      cmdCode: '0901',
      cmdDesc: 'Coffee',
      period: '2022',
      flowCode: 'X',
      primaryValue: 100,
      isReported: true,
    };
    const second = {
      reporterCode: 704,
      reporterDesc: 'Viet Nam',
      partnerCode: 392,
      partnerDesc: 'Japan',
      cmdCode: '0902',
      cmdDesc: 'Tea',
      period: '2023',
      flowCode: 'M',
      primaryValue: 200,
      isReported: false,
    };
    const text = render([first, second]);
    expect(text).not.toContain('**Same on every row:**');
    expect(readTradeTable(text)).toEqual([first, second]);
  });

  it('hoists shared fields (including 0, false, and empty string) in schema field order', () => {
    const first = {
      reporterCode: 704,
      reporterDesc: 'Viet Nam',
      partnerCode: 0,
      partnerDesc: 'World',
      cmdCode: '090111',
      cmdDesc: '',
      period: '2023',
      flowCode: 'X',
      primaryValue: 0,
      isReported: false,
    };
    const second = {
      ...first,
      partnerCode: 276,
      partnerDesc: 'Germany',
    };
    const text = render([first, second], {
      nextOffset: 2,
      truncated: true,
      truncationHint: 'Preview capped at 500 records.',
    });
    const lines = text.split('\n');
    const sharedIndex = lines.findIndex((line) => line.startsWith('**Same on every row:** '));
    expect(sharedIndex).toBeGreaterThan(0);
    expect(lines[sharedIndex - 1]).toBe('');
    expect(lines[sharedIndex]).toBe(
      '**Same on every row:** reporterCode `704`, reporterDesc `"Viet Nam"`, cmdCode `"090111"`, cmdDesc `""`, period `"2023"`, flowCode `"X"`, primaryValue `0`, isReported `false`',
    );
    expect(lines[sharedIndex + 1]).toBe('');
    expect(lines[sharedIndex + 2]).toBe('| partnerCode | partnerDesc |');
    expect(readTradeTable(text)).toEqual([first, second]);
  });

  it('keeps fields undefined on any row as table columns even when defined rows match', () => {
    const first = {
      reporterCode: 704,
      reporterDesc: 'Viet Nam',
      partnerCode: 276,
      partnerDesc: 'Germany',
      cmdCode: '090111',
      cmdDesc: 'Coffee',
      period: '2023',
      flowCode: 'X',
      primaryValue: 100,
      qty: undefined,
      isReported: false,
    };
    const second = {
      ...first,
      partnerCode: 392,
      partnerDesc: 'Japan',
      primaryValue: undefined,
      qty: 50,
    };
    const third = {
      ...first,
      partnerCode: 842,
      partnerDesc: 'United States',
      primaryValue: 100,
      qty: 50,
    };
    const text = render([first, second, third]);
    const headerLine = text.split('\n').find((line) => line.startsWith('| '));
    expect(headerLine).toBe('| partnerCode | partnerDesc | primaryValue | qty |');
    const sharedLine = text.split('\n').find((line) => line.startsWith('**Same on every row:** '));
    expect(sharedLine).not.toContain('primaryValue');
    expect(sharedLine).not.toContain('qty');
    const stripUndefined = (row: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined));
    expect(readTradeTable(text)).toEqual([first, second, third].map(stripUndefined));
  });

  it('round-trips commas, pipes, backticks, quotes, backslashes, and line separators in hoisted and varying fields', () => {
    const trickyShared =
      'Coffee; not roasted, decaffeinated | `grade A`, "washed" \\ lot\u20281\u2029\nline 2';
    const first = {
      reporterCode: 704,
      reporterDesc: 'Other Asia, nes',
      partnerCode: 276,
      partnerDesc: 'Germany, `DE` | "EU" \\ 1',
      cmdCode: '090111',
      cmdDesc: trickyShared,
      period: '2023',
      flowCode: 'X',
      primaryValue: 100,
      isReported: false,
    };
    const second = {
      ...first,
      partnerCode: 490,
      partnerDesc: 'Other Asia, nes | `490`',
      primaryValue: 200,
    };
    const text = render([first, second]);
    const sharedLine = text.split('\n').find((line) => line.startsWith('**Same on every row:** '));
    expect(sharedLine).toContain('reporterDesc `"Other Asia, nes"`');
    expect(sharedLine).toContain('\\u007c');
    expect(sharedLine).toContain('\\u0060');
    expect(readTradeTable(text)).toEqual([first, second]);
  });

  it('formats and decodes large special-character strings in linear time', () => {
    const payload = 'a, b | `c`, "d" \\ e\n'.repeat(5_000);
    const first = {
      reporterCode: 704,
      reporterDesc: 'Viet Nam',
      partnerCode: 276,
      partnerDesc: payload,
      cmdCode: '090111',
      cmdDesc: payload,
      period: '2023',
      flowCode: 'X',
      primaryValue: 10,
    };
    const second = {
      ...first,
      partnerCode: 392,
      partnerDesc: `${payload}!`,
      primaryValue: 20,
    };
    const text = render([first, second]);
    expect(readTradeTable(text)).toEqual([first, second]);
  });
});

describe.each([getTradeFlowsTool, getServicesTradeTool])(
  '$name isAggregate hoisting (#90)',
  (tool) => {
    it('hoists uniform isAggregate across rows and keeps varying isAggregate in table columns', async () => {
      const spy = vi.spyOn(ComtradeDataService.prototype, 'fetchTradeData');
      const uniformRows = [
        { ...record, partnerCode: 276, partnerDesc: 'Germany', isAggregate: false },
        { ...record, partnerCode: 392, partnerDesc: 'Japan', isAggregate: false },
      ];
      spy.mockResolvedValueOnce({ records: uniformRows, totalCount: 2, truncated: false });
      const hoisted = await runToolContract(tool, { ...args, period: ['2023'] });
      const hoistedText = textOf(hoisted);
      const sharedLine = hoistedText
        .split('\n')
        .find((line) => line.startsWith('**Same on every row:** '));
      expect(sharedLine).toContain('isAggregate `false`');
      expect(readTradeTable(hoistedText)).toEqual(uniformRows);

      const varyingRows = [
        { ...record, cmdCode: '8541', isReported: false, isAggregate: true },
        { ...record, cmdCode: '854110', isReported: true, isAggregate: false },
      ];
      spy.mockResolvedValueOnce({ records: varyingRows, totalCount: 2, truncated: false });
      const varying = await runToolContract(tool, { ...args, period: ['2023'] });
      const varyingText = textOf(varying);
      const varyingHeader = varyingText.split('\n').find((line) => line.startsWith('| '));
      expect(varyingHeader).toContain('isAggregate');
      expect(readTradeTable(varyingText)).toEqual(varyingRows);
    });
  },
);
