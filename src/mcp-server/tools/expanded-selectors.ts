/**
 * @fileoverview Compatibility and usage reporting for expanded Comtrade filters.
 * @module mcp-server/tools/expanded-selectors
 */
import type { Context, z } from '@cyanheads/mcp-ts-core';
import { ATTR_MCP_TOOL_NAME, createCounter } from '@cyanheads/mcp-ts-core/utils';
import { selectorPolicy } from '@/config/tool-input.js';

/** Select before tool registration so clients also see scalar fields when expansion is off. */
export function expandedSelector<Legacy extends z.ZodType, Expanded extends z.ZodType>(
  legacy: Legacy,
  expanded: Expanded,
): Legacy | Expanded {
  return selectorPolicy === true ? expanded : legacy;
}

let counter: ReturnType<typeof createCounter> | undefined;

/** Once per call using a list or flow that the scalar contract would have refused. */
export function observeExpandedSelectors(ctx: Context, toolName: string): void {
  ctx.signal.throwIfAborted();
  ctx.log.info('Expanded Comtrade selectors used', { toolName });
  counter ??= createCounter(
    'comtrade.selectors.expanded',
    'Calls using expanded Comtrade filters',
    '{calls}',
  );
  counter.add(1, { [ATTR_MCP_TOOL_NAME]: toolName });
}
