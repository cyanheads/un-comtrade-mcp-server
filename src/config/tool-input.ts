/**
 * @fileoverview Argument handling shared by the server and contract tests.
 * @module config/tool-input
 */
import { z } from '@cyanheads/mcp-ts-core';
import { parseEnvConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';

/** A blank reporter_code must never turn a filtered request into one for every reporter. */
export const toolInput = { blankAsUnset: false } as const;

/** Tool definitions need the switch at import. Defer errors to the framework's setup boundary. */
function readSelectorPolicy(): boolean | McpError {
  try {
    return parseEnvConfig(z.object({ expanded: z.stringbool().default(true) }), {
      expanded: 'COMTRADE_EXPANDED_SELECTORS',
    }).expanded;
  } catch (error) {
    if (error instanceof McpError && error.code === JsonRpcErrorCode.ConfigurationError)
      return error;
    throw error;
  }
}

/** The same process-wide policy selects the advertised schema and the parser. */
export const selectorPolicy = readSelectorPolicy();
