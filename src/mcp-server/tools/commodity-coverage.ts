/**
 * @fileoverview Coverage of explicitly served goods selectors in completed trade data.
 * @module mcp-server/tools/commodity-coverage
 */

import { z } from '@cyanheads/mcp-ts-core';
import { tradeClassificationSchema } from '@/mcp-server/tools/comtrade-input.js';
import type { TradeFlowRecord } from '@/services/comtrade-data/types.js';

export const cmdCodesWithoutRecordsSchema = z
  .array(z.string())
  .optional()
  .describe(
    'Served commodity selectors without records in any completed period. Omitted when the result is truncated.',
  );

const periodGapItemSchema = z
  .object({
    period: z.string().describe('Completed period with missing records (YYYY or YYYYMM).'),
    reporterCode: z
      .number()
      .optional()
      .describe(
        'Served reporter code missing records in this period; omitted when reporter_code was omitted.',
      ),
    cmdCodes: z
      .array(z.string())
      .describe(
        'Served commodity selectors without records in this period (["TOTAL"] when cmd_code was omitted).',
      ),
  })
  .describe('A completed period missing records for a served reporter or commodity selection.');

export type PeriodGap = z.infer<typeof periodGapItemSchema>;

export const periodGapsSchema = z
  .array(periodGapItemSchema)
  .optional()
  .describe(
    'Completed periods missing records for served reporters or commodity selectors that returned rows in other completed periods (or for another served reporter). Omitted when truncated or when every completed period has no records.',
  );

/** The native level requested by an already validated AG selector. */
export function selectorLevel(code: string): number | undefined {
  return code.startsWith('AG') ? Number(code.slice(2)) : undefined;
}

/**
 * Selectors in `codes` not answered by `records`, preserving order. Matches exact `cmdCode` and
 * matches `AG<n>` selectors by native aggregation level (excluding `TOTAL`). Zero-value rows count
 * as records.
 */
export function missingSelectors(
  codes: readonly string[],
  records: readonly TradeFlowRecord[],
): string[] {
  if (codes.length === 0) return [];
  const answered = new Set<string>();
  const levels = new Set<number>();
  for (const row of records) {
    answered.add(row.cmdCode);
    if (row.cmdCode !== 'TOTAL') levels.add(row.aggrLevel ?? row.cmdCode.length);
  }
  return codes.filter((code) => {
    if (answered.has(code)) return false;
    const level = selectorLevel(code);
    return level === undefined || !levels.has(level);
  });
}

/** Missing selectors and applicable edition guidance from the same complete slice. */
export function commodityCoverage(
  codes: readonly string[] | undefined,
  recordGroups: readonly (readonly TradeFlowRecord[])[],
  failedPeriods: ReadonlySet<string>,
): { missing: string[]; editionNotice?: string } {
  if (!codes?.length) return { missing: [] };

  const completedRecords: TradeFlowRecord[] = [];
  const editions = new Set<string | undefined>();
  for (const records of recordGroups) {
    for (const row of records) {
      if (failedPeriods.has(row.period)) continue;
      completedRecords.push(row);
      editions.add(row.classificationCode);
    }
  }
  const missing = missingSelectors(codes, completedRecords);
  const [edition] = editions;
  if (
    missing.length > 0 &&
    editions.size === 1 &&
    edition &&
    edition !== 'HS' &&
    edition !== 'SS' &&
    tradeClassificationSchema.safeParse(edition).data === edition
  ) {
    return {
      missing,
      editionNotice: `Returned rows use ${edition}. Check the missing selectors with comtrade_search_commodities using classification ${edition}.`,
    };
  }
  return { missing };
}

/** Inputs for finding per-period missing reporter/commodity slices in completed trade flows. */
export interface FindPeriodGapsOptions {
  completedPeriods: readonly string[];
  excludedCodes?: ReadonlySet<string>;
  excludedReporters?: ReadonlySet<number>;
  records: readonly TradeFlowRecord[];
  servedCodes: readonly string[] | undefined;
  servedReporters: number | readonly number[] | undefined;
}

/**
 * Completed `(period[, reporterCode], cmdCodes)` slices without records when at least one
 * completed period returned rows. Excludes codes in `excludedCodes` (`cmdCodesWithoutRecords`) and
 * reporters in `excludedReporters` (`reportersWithoutRecords`). When `servedCodes` is omitted, an
 * empty slice reports `["TOTAL"]`.
 */
export function findPeriodGaps({
  completedPeriods,
  servedReporters,
  servedCodes,
  records,
  excludedCodes,
  excludedReporters,
}: FindPeriodGapsOptions): PeriodGap[] {
  if (completedPeriods.length === 0 || records.length === 0) return [];

  const explicitCodes = servedCodes?.length ? servedCodes : undefined;
  const activeCodes = explicitCodes
    ? explicitCodes.filter((code) => !excludedCodes?.has(code))
    : ['TOTAL'];
  if (activeCodes.length === 0) return [];

  const byPeriod = Map.groupBy(records, (row) => row.period);
  const byPeriodReporter =
    servedReporters !== undefined
      ? Map.groupBy(records, (row) => `${row.period}\0${row.reporterCode}`)
      : undefined;

  // All-empty completed series are handled by the empty-result notice instead of periodGaps.
  if (!completedPeriods.some((period) => (byPeriod.get(period)?.length ?? 0) > 0)) return [];

  const missingForSlice = (slice: readonly TradeFlowRecord[] | undefined): string[] => {
    if (!slice?.length) return [...activeCodes];
    return explicitCodes ? missingSelectors(activeCodes, slice) : [];
  };

  const gaps: PeriodGap[] = [];
  if (servedReporters === undefined) {
    for (const period of completedPeriods) {
      const cmdCodes = missingForSlice(byPeriod.get(period));
      if (cmdCodes.length > 0) gaps.push({ period, cmdCodes });
    }
    return gaps;
  }

  const reporters = Array.isArray(servedReporters) ? servedReporters : [servedReporters];
  for (const period of completedPeriods) {
    for (const reporterCode of reporters) {
      if (excludedReporters?.has(reporterCode)) continue;
      const cmdCodes = missingForSlice(byPeriodReporter?.get(`${period}\0${reporterCode}`));
      if (cmdCodes.length > 0) gaps.push({ period, reporterCode, cmdCodes });
    }
  }
  return gaps;
}

/**
 * Per-period missing commodity selectors across combined record groups (e.g. exports + imports in
 * trade balance). Skips periods with no rows in any group (already covered by neither-flow notes)
 * and omits selectors already listed in `excludedCodes`.
 */
export function missingSelectorsByPeriod(
  codes: readonly string[] | undefined,
  recordGroups: readonly (readonly TradeFlowRecord[])[],
  completedPeriods: readonly string[],
  excludedCodes?: ReadonlySet<string>,
): Map<string, string[]> {
  const result = new Map<string, string[]>();
  if (!codes?.length || completedPeriods.length === 0) return result;
  const activeCodes = codes.filter((code) => !excludedCodes?.has(code));
  if (activeCodes.length === 0) return result;

  const byPeriod = Map.groupBy(recordGroups.flat(), (row) => row.period);

  for (const period of completedPeriods) {
    const periodRows = byPeriod.get(period);
    if (!periodRows?.length) continue;
    const missing = missingSelectors(activeCodes, periodRows);
    if (missing.length > 0) result.set(period, missing);
  }
  return result;
}

/** Render the same missing selectors as the structured coverage field. */
export function renderCmdCodesWithoutRecords(codes: string[] | undefined): string {
  return codes ? `**Commodity codes without records:** ${codes.join(', ')}.` : '';
}

/** Render the same period gaps carried in structuredContent. */
export function renderPeriodGaps(gaps: readonly PeriodGap[] | undefined): string {
  if (!gaps?.length) return '';
  return `**Period gaps:** ${gaps
    .map((gap) =>
      gap.reporterCode === undefined
        ? `${gap.period} (${gap.cmdCodes.join(', ')})`
        : `${gap.period} reporter ${gap.reporterCode} (${gap.cmdCodes.join(', ')})`,
    )
    .join('; ')}.`;
}
