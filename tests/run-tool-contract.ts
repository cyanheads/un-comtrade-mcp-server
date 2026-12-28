/**
 * @fileoverview Exercise tool contracts with the deployed argument handling.
 * @module tests/run-tool-contract
 */
import { runToolContract as runContract } from '@cyanheads/mcp-ts-core/testing';
import { toolInput } from '@/config/tool-input.js';

/** Use the same input repairs as createApp for every call. */
export const runToolContract: typeof runContract = (definition, input, options) =>
  runContract(definition, input, { ...options, input: toolInput });
