/**
 * @fileoverview Tool for computing a country's trade balance (exports minus imports).
 * @module mcp-server/tools/definitions/get-trade-balance.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { selectorPolicy } from '@/config/tool-input.js';
import {
  cmdCodesWithoutRecordsSchema,
  commodityCoverage,
  missingSelectors,
  renderCmdCodesWithoutRecords,
  selectorLevel,
} from '@/mcp-server/tools/commodity-coverage.js';
import {
  codeSchema,
  frequencySchema,
  GOODS_CODE_SHAPE_MESSAGE,
  goodsCodesMatchClassification,
  m49Schema,
  periodSchema,
  periodsMatchFrequency,
  resolveFrequency,
  tradeClassificationSchema,
  tradePartnerSchema,
} from '@/mcp-server/tools/comtrade-input.js';
import { observeExpandedSelectors } from '@/mcp-server/tools/expanded-selectors.js';
import {
  diagnoseHsEditionMismatches,
  type MissingHsSlice,
} from '@/mcp-server/tools/hs-edition-notice.js';
import {
  missingPartners,
  partnerCoverageSchema,
  partnerCoverageTrailer,
} from '@/mcp-server/tools/partner-notice.js';
import {
  mixedPartnerBreakdownNotice,
  partnerCounterpartNotice,
  periodAreaFields,
  periodCounterparts,
  reporterCounterpartNotice,
} from '@/mcp-server/tools/reporter-notice.js';
import {
  observeExpandedTradeBatch,
  selectAreas,
  selectPeriods,
  tradeBatchArray,
} from '@/mcp-server/tools/trade-batch-input.js';
import { sumUsd, tradeNumberFormat } from '@/mcp-server/tools/trade-values.js';
import {
  describePeriodFailures,
  getComtradeDataService,
  malformedResponse,
  periodFailureError,
  periodFailuresOf,
  TRADE_DATA_DEADLINE_MS,
  type TradeQueryResult,
} from '@/services/comtrade-data/comtrade-data-service.js';
import type { TradeDataParams, TradeFlowRecord } from '@/services/comtrade-data/types.js';
import { getComtradeReferenceService } from '@/services/comtrade-reference/comtrade-reference-service.js';

/**
 * Whether distinct codes return overlapping rows, which a balance would sum twice. HS, SITC and BEC
 * nest by prefix, including SITC memorandum `X` codes and legacy `9999AA`. `TOTAL` overlaps everything
 * and each HS/SITC `AG<n>` selector overlaps codes of another length.
 */
function codesOverlap(a: string, b: string): boolean {
  if (a === 'TOTAL' || b === 'TOTAL') return true;
  const levelA = selectorLevel(a);
  const levelB = selectorLevel(b);
  if (levelA !== undefined) return levelB !== undefined || b.length !== levelA;
  if (levelB !== undefined) return a.length !== levelB;
  return a.startsWith(b) || b.startsWith(a);
}

/** The earliest code that overlaps a later one, paired with the first such later code. */
function firstOverlap(codes: readonly string[]): [string, string] | undefined {
  for (const [index, code] of codes.entries()) {
    const other = codes.slice(index + 1).find((later) => codesOverlap(code, later));
    if (other !== undefined) return [code, other];
  }
  return;
}

/** Note for a served period where neither flow returned rows. */
const NEITHER_FLOW_NOTE = 'No export or import data found for this period.';

interface FlowValues {
  hasUnknown: boolean;
  knownValues: number[];
}

/** Unknown values and real zeros have different effects on period coverage. */
function addFlowValue(flow: FlowValues | undefined, value: number | undefined): FlowValues {
  const values = flow ?? { knownValues: [], hasUnknown: false };
  if (value === undefined) values.hasUnknown = true;
  else values.knownValues.push(value);
  return values;
}

function unknownValueNote(label: string, flow: FlowValues | undefined): string | undefined {
  if (!flow?.hasUnknown) return undefined;
  return flow.knownValues.length === 0
    ? `${label} values are unknown for all returned rows.`
    : `${label} sum includes known values only.`;
}

/** Share one deadline and preserve failure precedence across both sides of a balance. */
async function fetchBalanceFlows(
  commonParams: Omit<TradeDataParams, 'flowCode'>,
  requests: 1 | 2,
  caller: AbortSignal,
  deadlineAt: number,
) {
  const svc = getComtradeDataService();
  if (requests === 1) {
    const result = await svc.fetchTradeData(
      { ...commonParams, flowCode: 'M,X', breakdownMode: 'classic' },
      caller,
      deadlineAt,
    );
    return {
      exportResult: { ...result, records: result.records.filter((r) => r.flowCode === 'X') },
      importResult: { ...result, records: result.records.filter((r) => r.flowCode === 'M') },
      failures: result.failedPeriods ?? [],
    };
  }
  // Cancel the sibling on a terminal error. Let transient failures settle so both can be ranked.
  const stop = new AbortController();
  const signal = AbortSignal.any([caller, stop.signal]);
  const fetchFlow = (flowCode: 'X' | 'M'): Promise<TradeQueryResult> =>
    svc.fetchTradeData({ ...commonParams, flowCode }, signal, deadlineAt).catch((error) => {
      if (!periodFailuresOf(error)) stop.abort(error);
      throw error;
    });
  const outcomes = await Promise.allSettled([fetchFlow('X'), fetchFlow('M')]);
  if (stop.signal.aborted) throw stop.signal.reason;
  const [exports, imports] = outcomes;
  const failures = outcomes.flatMap((outcome) =>
    outcome.status === 'rejected'
      ? (periodFailuresOf(outcome.reason) ?? [])
      : (outcome.value.failedPeriods ?? []),
  );
  if (exports.status === 'rejected' || imports.status === 'rejected')
    throw periodFailureError(failures);
  return { exportResult: exports.value, importResult: imports.value, failures };
}

const balanceSelectionTrailer = {
  unservedPeriods: {
    render: (periods: string[] | undefined) =>
      periods ? `**Unserved periods:** ${periods.join(', ')}. Query them separately.` : '',
  },
  unservedCmdCodes: {
    render: (codes: string[] | undefined) =>
      codes ? `**Unserved commodity codes:** ${codes.join(', ')}. Query them separately.` : '',
  },
};

export const getTradeBalanceTool = tool('comtrade_get_trade_balance', {
  title: 'Get Trade Balance',
  description:
    'Compute exports minus imports per partner and period with optional nonoverlapping HS, SITC or BEC codes. Keyless preview serves 8 periods when both flows together are guaranteed below 500 rows, otherwise 4 with separate requests. Starts are at least 4 seconds apart. Authenticated calls batch 12 periods per flow. Sums include known values only. The balance (USD) and coverage ratio (exports / imports) require uncapped results and known values for both flows. Mirror flows may differ. Use comtrade_lookup_countries to resolve codes.',
  annotations: { readOnlyHint: true, openWorldHint: true },

  input: z
    .object({
      reporter_code: m49Schema.describe(
        'M49 numeric code of the reporting country (0–999). A partner-only code (0 World, 250 Metropolitan France, 158 Taiwan, Province of China) with no data fails with partner_only_reporter, naming the code to query instead when one exists: 251 shares the ISO-3 identity of 250, and UN Comtrade publishes the trade of 158 under 490 (Other Asia, nes).',
      ),
      partner_code: tradePartnerSchema
        .default(0)
        .describe(
          `M49 partner code (0–999), default World (0).${selectorPolicy === true ? ' A list returns separate period entries for each of the first 20 distinct partners, even for a singleton list. See unservedPartners for the rest. Do not add World to other partners.' : ''} The balance uses the reporter’s values. When no data is found, no_data names available counterparts (840 → 842, 158 → 490).`,
        ),
      period: tradeBatchArray(
        z.array(periodSchema).min(1),
        'period',
        'Periods, all annual (YYYY) or all monthly (YYYYMM). Serves 8 distinct periods keyless when both flows fit below 500 rows, 4 when split, or 12 authenticated. Later periods and any period with a failed request appear in unservedPeriods.',
      ),
      cmd_code: tradeBatchArray(
        z.array(codeSchema),
        'cmd_code',
        'HS, SITC or BEC commodity codes whose values the balance sums; omit for the overall balance across all commodities. Exact duplicates count once. Overlapping codes are rejected because their shared trade would be summed twice: a code beside one of its sub-codes (27 and 2709), TOTAL beside any other entry, or AG<n> beside another AG selector or a code whose length is not n. Serves the first 20 and discloses the remainder.',
      ).optional(),
      classification: tradeClassificationSchema
        .default('HS')
        .describe('Goods classification: HS/H0–H6, SITC S1–S4/SS, or BEC B4/B5.'),
      freq: frequencySchema
        .optional()
        .describe(
          'Frequency for both flows: A=annual YYYY, M=monthly YYYYMM (01–12). Omit to infer it from the periods; an explicit value must match them.',
        ),
    })
    .refine(periodsMatchFrequency, {
      path: ['period'],
      message:
        'Use only YYYY (annual) or only YYYYMM (monthly) periods in one call; an explicit freq must match them.',
    })
    .refine(goodsCodesMatchClassification, {
      path: ['cmd_code'],
      message: GOODS_CODE_SHAPE_MESSAGE,
    }),

  output: z.object({
    periods: z
      .array(
        z
          .object({
            period: z.string().describe('Period (YYYY or YYYYMM).'),
            ...periodAreaFields,
            partnerCode: z
              .number()
              .optional()
              .describe(
                'M49 partner code, present for list input only. A different code returned by UN Comtrade is listed separately with a notice.',
              ),
            partnerDesc: z
              .string()
              .optional()
              .describe('Partner name or code, present for list input only.'),
            exportsUsd: z
              .number()
              .optional()
              .describe('Sum of known export values in USD for this period.'),
            importsUsd: z
              .number()
              .optional()
              .describe('Sum of known import values in USD for this period.'),
            balanceUsd: z
              .number()
              .optional()
              .describe(
                'Trade balance in USD: exports minus imports, only when both uncapped flows returned data and all contributing values are known. Positive = surplus.',
              ),
            coverageRatio: z
              .number()
              .optional()
              .describe(
                'Export coverage ratio: exports / imports. >1 = surplus, <1 = deficit. Requires both uncapped flows with all values known and imports above zero.',
              ),
            note: z
              .string()
              .optional()
              .describe('Data note for absent flows or unknown values affecting the period.'),
            cmdCodesWithoutRecords: z
              .array(z.string())
              .optional()
              .describe(
                'Served commodity selectors with no row in either flow for this period (excluding codes absent from every completed period, which appear in top-level cmdCodesWithoutRecords). Omitted when truncated, when cmd_code was omitted, or when the period has neither flow.',
              ),
          })
          .describe('Trade balance values for a single reporting period.'),
      )
      .describe('Balance computation per period.'),
    reporterCode: z.number().describe('M49 reporter code used.'),
    reporterDesc: z.string().describe('Reporter country name.'),
    partnerCode: z
      .number()
      .optional()
      .describe('M49 partner code returned by UN Comtrade for scalar or omitted input.'),
    partnerDesc: z
      .string()
      .optional()
      .describe(
        'Partner name supplied by the returned records, or its numeric code when unavailable.',
      ),
    cmdCodes: z
      .array(z.string())
      .optional()
      .describe('Commodity codes used in the query (absent when querying all commodities).'),
    classification: z
      .enum(['B4', 'B5'])
      .optional()
      .describe('BEC revision requested for both flows.'),
    mirrorCaveat: z
      .string()
      .describe(
        "Standard caveat about mirror asymmetry — balance reflects this country's reported values.",
      ),
  }),

  enrichment: {
    ...partnerCoverageSchema,
    notice: z
      .string()
      .optional()
      .describe(
        'Period failures, missing flows, preview caps, differences between requested and returned area codes, and commodity edition guidance.',
      ),
    referenceNotice: z
      .string()
      .optional()
      .describe('Reference descriptions unavailable; codes and trade values retained.'),
    unservedPeriods: z
      .array(z.string())
      .optional()
      .describe(
        'Periods beyond the cap (8 keyless when combined, 4 keyless when split, 12 authenticated) or with a request that was rate limited, failed on a server or network error, or ran out of time. Query them separately.',
      ),
    unservedCmdCodes: z
      .array(z.string())
      .optional()
      .describe('Commodity codes beyond the 20-code work cap; query them separately.'),
    cmdCodesWithoutRecords: cmdCodesWithoutRecordsSchema,
  },
  errors: [
    {
      reason: 'keyless_hs_edition_unsupported',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Explicit HS editions require authenticated data access.',
      recovery:
        'Use HS for as-reported rows or configure authenticated access for an explicit edition.',
      thrownBy: 'service',
    },
    {
      reason: 'invalid_reporter_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Reporter omission lacks an explicit partner.',
      recovery: 'Supply one reporter_code for this balance query.',
      thrownBy: 'service',
    },
    {
      reason: 'overlapping_cmd_codes',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Two cmd_code entries return overlapping rows: a code and one of its sub-codes, TOTAL and another entry, or an AG selector and another level.',
      recovery:
        'Request overlapping codes in separate balance calls, or use comtrade_get_trade_flows for per-code values.',
    },
    {
      reason: 'upstream_validation',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'UN Comtrade rejects the query dimensions.',
      recovery: 'Check reporter, partner, commodity and period before retrying.',
      thrownBy: 'service',
    },
    {
      reason: 'invalid_upstream_response',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'UN Comtrade returns malformed trade data.',
      recovery: 'Retry later when UN Comtrade returns valid trade data.',
      retryable: false,
      thrownBy: 'service',
    },
    {
      reason: 'no_data',
      code: JsonRpcErrorCode.NotFound,
      when: 'No trade data available for the reporter and period combination.',
      recovery:
        'Use comtrade_get_data_availability to verify which periods have published data, then retry with a confirmed available period.',
    },
    {
      reason: 'partner_only_reporter',
      code: JsonRpcErrorCode.NotFound,
      when: 'No served period has data and the reporter code is partner-only in UN Comtrade reference data.',
      recovery: 'Find a reporter with comtrade_lookup_countries using role "reporter".',
    },
    {
      reason: 'rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      when: 'No period was served and UN Comtrade rate-limited a flow through its retries.',
      recovery: 'Wait the number of seconds the error states, then retry with fewer periods.',
      retryable: true,
      thrownBy: 'service',
    },
    {
      reason: 'upstream_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'No requested period completed and at least one request failed on a UN Comtrade server error or network failure after retries.',
      recovery: 'Wait a minute and retry the same call.',
      retryable: true,
      thrownBy: 'service',
    },
    {
      reason: 'deadline_exceeded',
      code: JsonRpcErrorCode.Timeout,
      when: "No period had both flows complete within the call's time budget.",
      recovery:
        'Retry with fewer periods per call, or retry later if UN Comtrade is responding slowly.',
      retryable: true,
      thrownBy: 'service',
    },
  ],

  enrichmentTrailer: {
    ...partnerCoverageTrailer,
    ...balanceSelectionTrailer,
    cmdCodesWithoutRecords: { render: renderCmdCodesWithoutRecords },
  },
  async handler(input, ctx) {
    observeExpandedTradeBatch(input, ctx, 'comtrade_get_trade_balance');
    if (Array.isArray(input.partner_code))
      observeExpandedSelectors(ctx, 'comtrade_get_trade_balance');
    const { served: partners, unserved } = selectAreas(input.partner_code);
    if (unserved.length) ctx.enrich({ unservedPartners: unserved });
    const partnerList = Array.isArray(partners) ? partners : [partners];
    const bec =
      input.classification === 'B4' || input.classification === 'B5'
        ? input.classification
        : undefined;
    ctx.log.info('comtrade_get_trade_balance', {
      reporter: input.reporter_code,
      periods: input.period.length,
    });

    // codeSchema trims and uppercases each entry, so the Set drops exact duplicates, whose rows
    // UN Comtrade returns once. The overlap check spans codes past the cap: a caller adds their
    // follow-up balances to this one.
    const requestedCodes = [...new Set(input.cmd_code?.filter(Boolean))];
    const overlap = firstOverlap(requestedCodes);
    if (overlap)
      throw ctx.fail(
        'overlapping_cmd_codes',
        `cmd_code entries ${overlap[0]} and ${overlap[1]} overlap, so the balance would count their shared trade twice.`,
      );
    const codes = requestedCodes.slice(0, 20);
    const unservedCmdCodes = requestedCodes.slice(20);
    if (unservedCmdCodes.length) ctx.enrich({ unservedCmdCodes });

    const svc = getComtradeDataService();
    const requests = svc.balanceRequestsPerPeriod(input.classification, codes, partnerList.length);
    const batch = selectPeriods(input.period, svc.periodsPerCall(requests));
    const { served: servedPeriods } = batch;
    const selectors = codes.length > 0 ? codes : ['TOTAL'];
    const cmdCode = selectors.join(',');
    const commonParams = {
      reporterCode: input.reporter_code,
      period: servedPeriods.join(','),
      partnerCode: partners,
      cmdCode,
      classificationCode: input.classification,
      typeCode: 'C' as const,
      freqCode: resolveFrequency(input),
    };

    const deadlineAt = Date.now() + TRADE_DATA_DEADLINE_MS;
    const { exportResult, importResult, failures } = await fetchBalanceFlows(
      commonParams,
      requests,
      ctx.signal,
      deadlineAt,
    );
    ctx.signal.throwIfAborted();

    // A period counts only when both flows completed it.
    const { failed, completedPeriods, unservedPeriods } = batch.coverage(failures);
    if (unservedPeriods.length > 0) ctx.enrich({ unservedPeriods });
    const truncated = exportResult.truncated || importResult.truncated;
    const referenceNotice = [
      ...new Set([exportResult.referenceNotice, importResult.referenceNotice].filter(Boolean)),
    ].join(' ');
    if (referenceNotice) ctx.enrich({ referenceNotice });

    // Comtrade can substitute area codes (381 returns Italy, 380). Never charge one area's
    // values to another, even when the two requests of a split balance disagree.
    const rows = [...exportResult.records, ...importResult.records].filter(
      (row) => !failed.has(row.period),
    );
    const reporterCode = rows[0]?.reporterCode ?? input.reporter_code;
    const reporterDesc = rows[0]?.reporterDesc ?? String(reporterCode);
    const actualPartners = new Set(rows.map((row) => row.partnerCode));
    if (
      rows.some((row) => row.reporterCode !== reporterCode) ||
      (!Array.isArray(partners) && actualPartners.size > 1)
    ) {
      throw malformedResponse();
    }
    const extraPartners = [...actualPartners].filter((code) => !partnerList.includes(code));
    const balancePartners = Array.isArray(partners)
      ? [...partnerList, ...extraPartners]
      : [rows[0]?.partnerCode ?? partners];

    const periodMap = new Map<
      string,
      {
        period: string;
        partnerCode: number;
        exports?: FlowValues;
        imports?: FlowValues;
        records: TradeFlowRecord[];
      }
    >();
    const names = new Map<number, string>();
    const reference = getComtradeReferenceService();
    for (const period of completedPeriods)
      for (const partnerCode of balancePartners)
        periodMap.set(`${period}/${partnerCode}`, { period, partnerCode, records: [] });
    for (const [side, result] of [
      ['exports', exportResult],
      ['imports', importResult],
    ] as const) {
      for (const row of result.records) {
        if (failed.has(row.period)) continue;
        const entry = periodMap.get(`${row.period}/${row.partnerCode}`);
        if (!entry) continue;
        entry[side] = addFlowValue(entry[side], row.primaryValue);
        entry.records.push(row);
        if (!names.has(row.partnerCode)) names.set(row.partnerCode, row.partnerDesc);
      }
    }
    const pairs = Array.from(periodMap.values());
    const answered = pairs.flatMap((entry) => entry.records);
    const answeredPeriods = Map.groupBy(answered, (row) => row.period);
    const emptyPeriods = completedPeriods.filter((period) => !answeredPeriods.has(period));
    const { missing: coverageMissing, editionNotice: coverageEditionNotice } = commodityCoverage(
      truncated ? undefined : codes,
      [answered],
      failed,
    );
    const activeCodes = truncated ? [] : codes.filter((code) => !coverageMissing.includes(code));
    const periods = pairs.map(({ period, partnerCode, exports, imports, records }) => {
      const missing = records.length ? missingSelectors(activeCodes, records) : [];
      const exportValues = exports?.knownValues ?? [];
      const importValues = imports?.knownValues ?? [];
      const exportsUsd = exportValues.length ? sumUsd(exportValues) : undefined;
      const importsUsd = importValues.length ? sumUsd(importValues) : undefined;
      const unknownNotes = [
        unknownValueNote('Export', exports),
        unknownValueNote('Import', imports),
      ].filter(Boolean);
      const canBalance =
        !truncated &&
        unknownNotes.length === 0 &&
        exportsUsd !== undefined &&
        importsUsd !== undefined;
      const absentNote =
        (!exports && exportResult.truncated) || (!imports && importResult.truncated)
          ? 'The preview reached its row limit. Missing flow coverage is unknown.'
          : !exports && !imports
            ? NEITHER_FLOW_NOTE
            : !imports
              ? 'Export data only; no import data found for this period.'
              : !exports
                ? 'Import data only; no export data found for this period.'
                : undefined;
      const note = [
        absentNote,
        ...unknownNotes,
        unknownNotes.length > 0 && 'Balance and coverage ratio are unavailable.',
      ]
        .filter(Boolean)
        .join(' ');
      return {
        period,
        ...(!truncated &&
          !exports &&
          !imports &&
          periodCounterparts(reference, period, reporterCode, partnerCode, 'C')),
        ...(Array.isArray(partners) && {
          partnerCode,
          partnerDesc:
            names.get(partnerCode) ??
            reference.getCountryByCode(partnerCode)?.name ??
            String(partnerCode),
        }),
        ...(exportsUsd !== undefined && { exportsUsd }),
        ...(importsUsd !== undefined && { importsUsd }),
        ...(canBalance && {
          balanceUsd: sumUsd([...exportValues, ...importValues.map((amount) => -amount)]),
        }),
        ...(canBalance && importsUsd > 0 && { coverageRatio: exportsUsd / importsUsd }),
        ...(missing.length > 0 && { cmdCodesWithoutRecords: missing }),
        ...(note && { note }),
      };
    });

    if (emptyPeriods.length === completedPeriods.length) {
      // An answered-empty period is not "no data" for the periods that failed.
      if (failures.length > 0)
        throw periodFailureError(
          failures,
          periods.length > 0
            ? {
                lead: `Served period${emptyPeriods.length === 1 ? '' : 's'} ${emptyPeriods.join(', ')} returned no trade data.`,
              }
            : {},
        );
      const lead = `${truncated ? 'No matching rows in the capped preview' : 'No trade data found'} for reporter ${input.reporter_code}${partners === 0 ? '' : ` and partner ${partners}`}, periods [${servedPeriods.join(', ')}]`;
      const status = reference.getReporterStatus(input.reporter_code, servedPeriods);
      const partnerStatuses = partnerList.map((code) => ({
        code,
        status: reference.getReporterStatus(code, servedPeriods, 'partner'),
      }));
      const partnerStatus = partnerStatuses.length === 1 ? partnerStatuses[0]?.status : undefined;
      const selectionDetails = {
        ...(Array.isArray(partners) &&
          !truncated && {
            partnersWithoutRecords: missingPartners(partners, [], servedPeriods, 'C'),
          }),
        ...(unserved.length && { unservedPartners: unserved }),
        ...(unservedPeriods.length && { unservedPeriods }),
        ...(unservedCmdCodes.length && { unservedCmdCodes }),
      };
      const reporterHint = reporterCounterpartNotice(
        input.reporter_code,
        status,
        'C',
        servedPeriods,
      );
      const selectionHint =
        [
          ...partnerStatuses.map(({ code, status }) =>
            partnerCounterpartNotice(code, status, 'C', servedPeriods),
          ),
          partnerCoverageTrailer.partnersWithoutRecords.render(
            selectionDetails.partnersWithoutRecords,
          ),
          partnerCoverageTrailer.unservedPartners.render(selectionDetails.unservedPartners),
          balanceSelectionTrailer.unservedPeriods.render(selectionDetails.unservedPeriods),
          balanceSelectionTrailer.unservedCmdCodes.render(selectionDetails.unservedCmdCodes),
        ]
          .filter(Boolean)
          .join(' ') || undefined;
      const suggestedReporterCode =
        status.referenceStatus === 'unknown' ? undefined : status.suggestedReporterCode;
      const suggestedPartnerCode =
        !partnerStatus || partnerStatus.referenceStatus === 'unknown'
          ? undefined
          : partnerStatus.suggestedReporterCode;
      if (status.referenceStatus === 'partner_only') {
        const partnerRetry =
          suggestedPartnerCode === undefined ? '' : ` and partner_code ${suggestedPartnerCode}`;
        throw ctx.fail(
          'partner_only_reporter',
          [`${lead}.`, reporterHint, selectionHint].filter(Boolean).join(' '),
          {
            ...selectionDetails,
            ...(suggestedReporterCode !== undefined && {
              suggestedReporterCode,
              recovery: {
                hint: `Retry with reporter_code ${suggestedReporterCode}${partnerRetry}.`,
              },
            }),
            ...(suggestedPartnerCode !== undefined && { suggestedPartnerCode }),
          },
        );
      }
      const editionDiagnosis =
        !truncated && input.classification === 'HS'
          ? await diagnoseHsEditionMismatches({
              classification: input.classification,
              deadlineAt,
              freqCode: commonParams.freqCode,
              missingSlices: servedPeriods.map((period) => ({
                reporterCode: input.reporter_code,
                period,
                cmdCodes: selectors,
              })),
              records: [],
              signal: ctx.signal,
            })
          : undefined;
      const sentences = [
        truncated
          ? 'A preview response reached 500 records; coverage may be incomplete. Narrow the commodity query.'
          : undefined,
        reporterHint,
        selectionHint,
        ...(editionDiagnosis?.sentences ?? []),
      ].filter((sentence) => sentence !== undefined);
      const retryParts = [
        ...(suggestedReporterCode !== undefined ? [`reporter_code ${suggestedReporterCode}`] : []),
        ...(suggestedPartnerCode !== undefined ? [`partner_code ${suggestedPartnerCode}`] : []),
      ];
      const editionList = editionDiagnosis?.editions ?? [];
      const editionRecovery =
        editionList.length > 0
          ? `search ${editionList.join(', ')} with comtrade_search_commodities for the matching ${editionList.length === 1 && codes.length === 1 ? 'code' : 'codes'}`
          : undefined;
      const recoveryData =
        retryParts.length > 0
          ? {
              ...(suggestedReporterCode !== undefined && { suggestedReporterCode }),
              ...(suggestedPartnerCode !== undefined && { suggestedPartnerCode }),
              recovery: {
                hint: editionRecovery
                  ? `Retry with ${retryParts.join(' and ')} and ${editionRecovery}.`
                  : `Retry with ${retryParts.join(' and ')}.`,
              },
            }
          : editionDiagnosis?.allExplained && editionRecovery
            ? {
                recovery: {
                  hint: `Search ${editionList.join(', ')} with comtrade_search_commodities for the matching ${editionList.length === 1 && codes.length === 1 ? 'code' : 'codes'}, then retry.`,
                },
              }
            : ctx.recoveryFor('no_data');
      throw ctx.fail('no_data', sentences.length > 0 ? `${lead}. ${sentences.join(' ')}` : lead, {
        ...selectionDetails,
        ...recoveryData,
        ...(truncated && { truncated }),
      });
    }

    const notices = failures.length > 0 ? [describePeriodFailures(failures)] : [];
    if (reporterCode !== input.reporter_code)
      notices.push(
        `UN Comtrade returned reporter ${reporterCode} for reporter_code ${input.reporter_code}. The balance uses the returned code.`,
      );
    if (extraPartners.length)
      notices.push(
        `UN Comtrade returned partner codes outside partner_code [${partnerList.join(', ')}]: ${extraPartners.join(', ')}. Balances use the returned codes.`,
      );
    if (Array.isArray(partners)) {
      const warning = mixedPartnerBreakdownNotice(balancePartners, answered);
      if (warning) notices.push(warning);
      if (!truncated && !failed.size) {
        const gaps = missingPartners(partners, answered, completedPeriods, 'C');
        if (gaps.length) ctx.enrich({ partnersWithoutRecords: gaps });
      }
    }
    let editionDiagnosis: Awaited<ReturnType<typeof diagnoseHsEditionMismatches>> | undefined;

    if (!truncated) {
      if (coverageMissing.length > 0) ctx.enrich({ cmdCodesWithoutRecords: coverageMissing });
      if (input.classification === 'HS') {
        const missingSlices: MissingHsSlice[] = [];
        for (const period of completedPeriods) {
          const sliceMissing = missingSelectors(selectors, answeredPeriods.get(period) ?? []);
          if (sliceMissing.length > 0) {
            missingSlices.push({
              reporterCode,
              period,
              cmdCodes: sliceMissing,
            });
          }
        }
        if (missingSlices.length > 0) {
          editionDiagnosis = await diagnoseHsEditionMismatches({
            classification: input.classification,
            deadlineAt,
            freqCode: commonParams.freqCode,
            missingSlices,
            records: answered,
            signal: ctx.signal,
          });
        }
      }
    }

    const unexplainedEmptyPeriods = emptyPeriods.filter(
      (period) =>
        !editionDiagnosis?.explainedPeriods.has(period) &&
        periods.some((row) => row.period === period && !row.counterpartNotice),
    );
    if (!truncated && unexplainedEmptyPeriods.length > 0)
      notices.push(
        unexplainedEmptyPeriods.length === 1
          ? `Period ${unexplainedEmptyPeriods[0]} returned no export or import data; use comtrade_get_data_availability to check whether it is published.`
          : `Periods ${unexplainedEmptyPeriods.join(', ')} returned no export or import data; use comtrade_get_data_availability to check whether they are published.`,
      );
    if (truncated) {
      const cappedFlows = exportResult.truncated
        ? importResult.truncated
          ? 'export and import'
          : 'export'
        : 'import';
      notices.push(
        `A preview response reached 500 records. Returned ${cappedFlows} sums may be partial. Balance and coverage ratio are unavailable. Narrow the commodity query.`,
      );
    }
    if (
      coverageEditionNotice &&
      !(
        coverageMissing.length > 0 &&
        coverageMissing.every((code) => editionDiagnosis?.explainedCodes.has(code))
      )
    ) {
      notices.push(coverageEditionNotice);
    }
    if (editionDiagnosis?.sentences.length) {
      notices.push(...editionDiagnosis.sentences);
    }
    if (notices.length > 0) ctx.enrich.notice(notices.join(' '));

    return {
      periods,
      reporterCode,
      reporterDesc,
      ...(!Array.isArray(partners) && {
        partnerCode: rows[0]?.partnerCode,
        partnerDesc: rows[0]?.partnerDesc,
      }),
      ...(codes.length > 0 && { cmdCodes: codes }),
      ...(bec && { classification: bec }),
      mirrorCaveat: `Balance ${bec ? 'uses this reporter’s trade values in the selected BEC revision. Check isOriginalClassification on the underlying trade flow rows for the basis when supplied' : 'reflects values as reported by this country'}. Mirror asymmetry is common — the partner country may report different values for the same flow due to CIF/FOB valuation, timing, re-exports, and country definition differences. Use comtrade_get_data_availability with include_reporting_basis=true to check a dataset’s valuation basis, partner attribution rule, and trade system.`,
    };
  },

  format: (result) => {
    const lines = [`## Trade Balance: ${result.reporterDesc} (code ${result.reporterCode})`];
    if (result.partnerCode !== undefined)
      lines.push(`**Partner:** ${result.partnerDesc} (code ${result.partnerCode})`);
    if (result.classification) lines.push(`**Classification:** ${result.classification}`);
    if (result.cmdCodes?.length) {
      lines.push(`**Commodities:** ${result.cmdCodes.join(', ')}`);
    }
    for (const p of result.periods) {
      lines.push(`\n### Period: ${p.period}`);
      if (p.partnerCode !== undefined)
        lines.push(`**Partner:** ${p.partnerDesc} (code ${p.partnerCode})`);
      if (p.exportsUsd != null)
        lines.push(`**Exports:** $${tradeNumberFormat.format(p.exportsUsd)} USD`);
      if (p.importsUsd != null)
        lines.push(`**Imports:** $${tradeNumberFormat.format(p.importsUsd)} USD`);
      if (p.balanceUsd != null) {
        const label = p.balanceUsd > 0 ? ' (Surplus)' : p.balanceUsd < 0 ? ' (Deficit)' : '';
        lines.push(
          `**Balance:** ${p.balanceUsd < 0 ? '-' : ''}$${tradeNumberFormat.format(Math.abs(p.balanceUsd))} USD${label}`,
        );
      }
      if (p.coverageRatio != null) {
        lines.push(`**Coverage Ratio:** ${p.coverageRatio}`);
      }
      if (p.cmdCodesWithoutRecords?.length) {
        lines.push(`**Commodity codes without records:** ${p.cmdCodesWithoutRecords.join(', ')}`);
      }
      if (p.note) lines.push(`> Note: ${p.note}`);
      if (p.counterpartNotice) lines.push(`> ${p.counterpartNotice}`);
      if (p.suggestedReporterCode !== undefined || p.suggestedPartnerCode !== undefined) {
        const filters = {
          period: [p.period],
          reporter_code: p.suggestedReporterCode,
          partner_code: p.suggestedPartnerCode ?? p.partnerCode,
        };
        lines.push(`> Retry this pair with these filter changes: \`${JSON.stringify(filters)}\`.`);
      }
    }
    lines.push(`\n> *${result.mirrorCaveat}*`);
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
