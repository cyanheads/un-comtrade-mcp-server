/**
 * @fileoverview Advertised and accepted trade filters under both compatibility settings.
 * @module tests/tools/expanded-selectors.test
 */
import { afterEach, expect, it, vi } from 'vitest';

const { add } = vi.hoisted(() => ({ add: vi.fn() }));
vi.mock('@cyanheads/mcp-ts-core/utils', async (original) => ({
  ...(await original<object>()),
  createCounter: (name: string) => ({
    add: name === 'comtrade.selectors.expanded' ? add : vi.fn(),
  }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  add.mockClear();
});

it.each([undefined, 'false', 'true'])(
  'selects schemas at registration with COMTRADE_EXPANDED_SELECTORS=%s',
  async (value) => {
    vi.stubEnv('COMTRADE_EXPANDED_SELECTORS', value);
    vi.resetModules();
    const { z } = await import('@cyanheads/mcp-ts-core');
    const { getTradeFlowsTool: goods } = await import(
      '@/mcp-server/tools/definitions/get-trade-flows.tool.js'
    );
    const { getServicesTradeTool: services } = await import(
      '@/mcp-server/tools/definitions/get-services-trade.tool.js'
    );
    const { getTradeBalanceTool: balance } = await import(
      '@/mcp-server/tools/definitions/get-trade-balance.tool.js'
    );
    const { getDataAvailabilityTool: availability } = await import(
      '@/mcp-server/tools/definitions/get-data-availability.tool.js'
    );
    const enabled = value !== 'false';
    const common = { reporter_code: 276, period: ['2022'], partner_code: 0 };
    const flows = { ...common, flow_code: 'X' };
    for (const [tool, args, key, list] of [
      [goods, flows, 'partner_code', [0, 826]],
      [goods, flows, 'flow_code', ['M', 'X']],
      [services, flows, 'partner_code', [826]],
      [services, flows, 'flow_code', ['X']],
      [services, flows, 'service_code', ['SG', 'S']],
      [balance, common, 'partner_code', [0]],
      [availability, { period: '2022' }, 'period', ['2022']],
    ] as const) {
      const field = z.toJSONSchema(tool.input, { io: 'input' }).properties?.[key];
      expect(JSON.stringify(field).includes('"type":"array"'), `${tool.name}.${key}`).toBe(enabled);
      expect(tool.input.safeParse(args).success).toBe(true);
      expect(tool.input.safeParse({ ...args, [key]: list }).success).toBe(enabled);
      expect(tool.input.safeParse({ ...args, [key]: [] }).success).toBe(false);
    }
    for (const flow_code of ['DX', 'FM', 'MIP', 'MOP', 'XIP', 'XOP']) {
      expect(goods.input.safeParse({ ...flows, flow_code }).success).toBe(enabled);
      expect(services.input.safeParse({ ...flows, flow_code }).success).toBe(false);
    }
    for (const flow_code of ['RX', 'RM'])
      expect(goods.input.safeParse({ ...flows, flow_code }).success).toBe(true);
  },
);

it('counts each expanded request once even when several filters use lists', async () => {
  vi.stubEnv('COMTRADE_EXPANDED_SELECTORS', 'true');
  vi.resetModules();
  const { createMockContext } = await import('@cyanheads/mcp-ts-core/testing');
  const { getTradeFlowsTool: goods } = await import(
    '@/mcp-server/tools/definitions/get-trade-flows.tool.js'
  );
  const { initComtradeDataService, getComtradeDataService } = await import(
    '@/services/comtrade-data/comtrade-data-service.js'
  );
  const { initComtradeReferenceService } = await import(
    '@/services/comtrade-reference/comtrade-reference-service.js'
  );
  const config = {} as Parameters<typeof initComtradeDataService>[0];
  const storage = {} as Parameters<typeof initComtradeDataService>[1];
  initComtradeReferenceService(config, storage);
  initComtradeDataService(config, storage);
  const service = getComtradeDataService();
  vi.spyOn(service, 'fetchTradeData').mockResolvedValue({
    records: [],
    totalCount: 500,
    truncated: true,
  });
  const ctx = createMockContext({ errors: goods.errors });
  const info = vi.spyOn(ctx.log, 'info');
  const input = { reporter_code: 276, period: ['2022'], partner_code: 0, flow_code: 'X' };
  await goods.handler(goods.input.parse(input), ctx);
  expect(add).not.toHaveBeenCalled();
  await goods.handler(
    goods.input.parse({ ...input, partner_code: [0, 826], flow_code: ['M', 'X'] }),
    ctx,
  );
  expect(add).toHaveBeenCalledExactlyOnceWith(1, { 'mcp.tool.name': 'comtrade_get_trade_flows' });
  expect(info).toHaveBeenCalledWith('Expanded Comtrade selectors used', {
    toolName: 'comtrade_get_trade_flows',
  });
  await goods.handler(goods.input.parse({ ...input, flow_code: 'DX' }), ctx);
  expect(add).toHaveBeenCalledTimes(2);
  service.dispose();
});
