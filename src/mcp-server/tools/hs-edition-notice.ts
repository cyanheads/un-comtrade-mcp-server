/**
 * @fileoverview HS edition mismatch diagnosis for missing codes/periods and cross-edition
 * reporting-area omission checks for as-reported HS queries.
 * @module mcp-server/tools/hs-edition-notice
 */

import type { TradeFlowRecord } from '@/services/comtrade-data/types.js';
import { getComtradeMetaService } from '@/services/comtrade-meta/comtrade-meta-service.js';
import type { DataAvailabilityRecord } from '@/services/comtrade-meta/types.js';
import { getComtradeReferenceService } from '@/services/comtrade-reference/comtrade-reference-service.js';
import { type CommodityCode, HS_EDITIONS } from '@/services/comtrade-reference/types.js';

export type HsEdition = (typeof HS_EDITIONS)[number];

/** True when `code` names one of the concrete H0–H6 HS editions. */
function isHsEdition(code: string | undefined): code is HsEdition {
  return code !== undefined && (HS_EDITIONS as readonly string[]).includes(code);
}

/** True for an explicit HS commodity code (excluding blank, TOTAL, and AG<n> selectors). */
function isExplicitHsCode(code: string): boolean {
  return code !== '' && code !== 'TOTAL' && !code.startsWith('AG');
}

export interface MissingHsSlice {
  cmdCodes: readonly string[];
  period: string;
  reporterCode: number;
}

export interface DiagnoseHsEditionOptions {
  classification: string;
  deadlineAt: number;
  freqCode: 'A' | 'M';
  missingSlices: readonly MissingHsSlice[];
  records: readonly TradeFlowRecord[];
  signal: AbortSignal;
}

export interface HsEditionDiagnosis {
  /** True when every missing slice had at least one code and every code in every slice was explained. */
  allExplained: boolean;
  /** Distinct editions in H0–H6 order with at least one unlisted code. */
  editions: HsEdition[];
  /** Commodity codes confirmed unlisted in every missing slice where they appeared. */
  explainedCodes: Set<string>;
  /** Periods where every missing code across every slice for that period was explained. */
  explainedPeriods: Set<string>;
  /** One formatted sentence per edition naming each reporter with its periods and codes. */
  sentences: string[];
}

const EMPTY_DIAGNOSIS: HsEditionDiagnosis = {
  allExplained: false,
  editions: [],
  explainedCodes: new Set(),
  explainedPeriods: new Set(),
  sentences: [],
};

/**
 * Diagnose missing explicit HS codes for named reporters in completed, untruncated periods.
 * Reuses unambiguous H0–H6 editions from returned rows for the same `(reporter, period)` before
 * making at most one batched `getDA` request for unexplained pairs (skipping partner-only
 * reporters), then loads only the H0–H6 catalogs returned for those pairs within `deadlineAt`.
 * Fails silently to an empty diagnosis on network/timeout errors while propagating caller abort.
 */
export async function diagnoseHsEditionMismatches({
  classification,
  deadlineAt,
  freqCode,
  missingSlices,
  records,
  signal,
}: DiagnoseHsEditionOptions): Promise<HsEditionDiagnosis> {
  if (classification !== 'HS' || missingSlices.length === 0) return EMPTY_DIAGNOSIS;
  const activeSlices = missingSlices.filter((slice) => slice.cmdCodes.length > 0);
  if (activeSlices.length === 0) return EMPTY_DIAGNOSIS;
  if (!activeSlices.some((slice) => slice.cmdCodes.some(isExplicitHsCode))) {
    return EMPTY_DIAGNOSIS;
  }

  signal.throwIfAborted();
  const reference = getComtradeReferenceService();

  // Reuse unambiguous H0–H6 editions already present on returned rows for the same (reporter, period).
  const knownEditions = new Map<string, HsEdition | 'ambiguous'>();
  for (const row of records) {
    if (!isHsEdition(row.classificationCode)) continue;
    const key = `${row.reporterCode}\0${row.period}`;
    const prev = knownEditions.get(key);
    if (prev === undefined) knownEditions.set(key, row.classificationCode);
    else if (prev !== row.classificationCode) knownEditions.set(key, 'ambiguous');
  }

  const partnerOnlyReporters = new Set<number>();
  const needReporters = new Set<number>();
  const needPeriods = new Set<string>();
  const needKeys = new Set<string>();

  for (const slice of activeSlices) {
    if (!slice.cmdCodes.some(isExplicitHsCode)) continue;
    if (
      reference.getReporterStatus(slice.reporterCode, [slice.period]).referenceStatus ===
      'partner_only'
    ) {
      partnerOnlyReporters.add(slice.reporterCode);
      continue;
    }
    const key = `${slice.reporterCode}\0${slice.period}`;
    const known = knownEditions.get(key);
    if (known === undefined || known === 'ambiguous') {
      needReporters.add(slice.reporterCode);
      needPeriods.add(slice.period);
      needKeys.add(key);
    }
  }

  if (needKeys.size > 0) {
    try {
      const daRows = await getComtradeMetaService().getDataAvailability(
        {
          typeCode: 'C',
          freqCode,
          classificationCode: 'HS',
          reporterCode: [...needReporters],
          period: [...needPeriods],
        },
        signal,
        deadlineAt,
      );
      const daEditions = new Map<string, { edition: HsEdition | 'ambiguous'; original: boolean }>();
      for (const row of daRows) {
        const key = `${row.reporterCode}\0${row.period}`;
        if (!needKeys.has(key) || !isHsEdition(row.classificationCode)) continue;
        const original = row.isOriginalClassification === true;
        const existing = daEditions.get(key);
        if (!existing || (original && !existing.original)) {
          daEditions.set(key, { edition: row.classificationCode, original });
        } else if (existing.original === original && existing.edition !== row.classificationCode) {
          daEditions.set(key, { edition: 'ambiguous', original });
        }
      }
      for (const [key, { edition }] of daEditions) {
        if (edition !== 'ambiguous') knownEditions.set(key, edition);
      }
    } catch (error) {
      if (signal.aborted) throw error;
      // Degrade cleanly on getDA failure or deadline expiry.
    }
    signal.throwIfAborted();
  }

  const editionsToLoad = new Set<HsEdition>();
  for (const slice of activeSlices) {
    if (partnerOnlyReporters.has(slice.reporterCode) || !slice.cmdCodes.some(isExplicitHsCode)) {
      continue;
    }
    const edition = knownEditions.get(`${slice.reporterCode}\0${slice.period}`);
    if (edition && edition !== 'ambiguous') editionsToLoad.add(edition);
  }
  if (editionsToLoad.size === 0) return EMPTY_DIAGNOSIS;

  const remainingMs = deadlineAt - Date.now();
  const catalogs = new Map<HsEdition, Map<string, CommodityCode>>();
  if (remainingMs > 1) {
    const budget = new AbortController();
    const timer = setTimeout(
      () => budget.abort(new DOMException('HS catalog load timed out.', 'TimeoutError')),
      remainingMs,
    );
    try {
      const combined = AbortSignal.any([signal, budget.signal]);
      const editionList = [...editionsToLoad];
      const results = await Promise.allSettled(
        editionList.map((edition) => reference.getCommodityCodes(edition, combined)),
      );
      signal.throwIfAborted();
      editionList.forEach((edition, index) => {
        const settled = results[index];
        if (settled?.status === 'fulfilled' && settled.value.size > 0) {
          catalogs.set(edition, settled.value);
        }
      });
    } finally {
      clearTimeout(timer);
    }
  }
  if (catalogs.size === 0) return EMPTY_DIAGNOSIS;

  const byEdition = new Map<
    HsEdition,
    { codes: string[]; period: string; reporterCode: number }[]
  >();
  const everExplainedCodes = new Set<string>();
  const unexplainedCodes = new Set<string>();
  const everExplainedPeriods = new Set<string>();
  const unexplainedPeriods = new Set<string>();
  let allSlicesFullyExplained = true;
  let anyExplained = false;

  for (const slice of activeSlices) {
    const edition = partnerOnlyReporters.has(slice.reporterCode)
      ? undefined
      : knownEditions.get(`${slice.reporterCode}\0${slice.period}`);
    const catalog = edition && edition !== 'ambiguous' ? catalogs.get(edition) : undefined;
    const unlisted: string[] = [];

    for (const code of slice.cmdCodes) {
      if (catalog && isExplicitHsCode(code) && !catalog.has(code)) {
        unlisted.push(code);
        everExplainedCodes.add(code);
      } else {
        allSlicesFullyExplained = false;
        unexplainedCodes.add(code);
        unexplainedPeriods.add(slice.period);
      }
    }

    if (unlisted.length > 0 && edition && edition !== 'ambiguous') {
      anyExplained = true;
      everExplainedPeriods.add(slice.period);
      const list = byEdition.get(edition);
      const item = { reporterCode: slice.reporterCode, period: slice.period, codes: unlisted };
      if (list) list.push(item);
      else byEdition.set(edition, [item]);
    }
  }

  if (!anyExplained) return EMPTY_DIAGNOSIS;

  const editions: HsEdition[] = [];
  const sentences: string[] = [];

  for (const edition of HS_EDITIONS) {
    const entries = byEdition.get(edition);
    if (!entries?.length) continue;
    editions.push(edition);
    sentences.push(formatEditionMismatchSentence(edition, entries));
  }

  return {
    allExplained: allSlicesFullyExplained,
    editions,
    explainedCodes: everExplainedCodes.difference(unexplainedCodes),
    explainedPeriods: everExplainedPeriods.difference(unexplainedPeriods),
    sentences,
  };
}

function formatEditionMismatchSentence(
  edition: HsEdition,
  entries: readonly { codes: string[]; period: string; reporterCode: number }[],
): string {
  // Merge multiple periods for the same reporter and identical missing code list.
  const byReporterAndCodes = new Map<
    string,
    { codeKey: string; codes: string[]; periods: string[]; reporterCode: number }
  >();
  for (const entry of entries) {
    const codeKey = entry.codes.join(',');
    const groupKey = `${entry.reporterCode}\0${codeKey}`;
    const existing = byReporterAndCodes.get(groupKey);
    if (existing) {
      if (!existing.periods.includes(entry.period)) existing.periods.push(entry.period);
    } else {
      byReporterAndCodes.set(groupKey, {
        codeKey,
        codes: entry.codes,
        periods: [entry.period],
        reporterCode: entry.reporterCode,
      });
    }
  }
  const merged = [...byReporterAndCodes.values()];

  const [first] = merged;
  if (first && merged.every((item) => item.codeKey === first.codeKey)) {
    const { codes } = first;
    const verb = codes.length === 1 ? 'is' : 'are';
    const noun = codes.length === 1 ? 'code' : 'codes';
    const usedBy = merged
      .map((item) => `reporter ${item.reporterCode} for ${item.periods.join(', ')}`)
      .join('; ');
    return `HS ${codes.join(', ')} ${verb} not listed in ${edition}, used by ${usedBy}. Search ${edition} with comtrade_search_commodities for the matching ${noun}.`;
  }

  const clauses = merged
    .map(
      (item) =>
        `HS ${item.codes.join(', ')} (reporter ${item.reporterCode} for ${item.periods.join(', ')})`,
    )
    .join('; ');
  return `${clauses} are not listed in ${edition}. Search ${edition} with comtrade_search_commodities for the matching codes.`;
}

/**
 * Notice for `comtrade_get_trade_flows` when `reporter_code` is omitted and at least one explicit
 * HS code belongs to a proper subset of H0–H6. Makes zero `getDA` calls; omits the notice on
 * catalog load failure or deadline expiry while propagating caller cancellation.
 */
export async function allReportersSubsetEditionNotice(
  classification: string,
  codes: readonly string[] | undefined,
  signal: AbortSignal,
  deadlineAt: number,
): Promise<string | undefined> {
  if (classification !== 'HS' || !codes?.length) return undefined;
  const explicitCodes = codes.filter(isExplicitHsCode);
  if (explicitCodes.length === 0) return undefined;

  const { matches, unavailableCatalogs } = await getComtradeReferenceService().tagHsEditions(
    explicitCodes.map((id) => ({ id })),
    signal,
    deadlineAt,
  );
  if (unavailableCatalogs.length > 0) return undefined;

  const byEditions = new Map<string, { codes: string[]; editionsKey: string }>();
  for (const match of matches) {
    const editions = match.editions ?? [];
    if (editions.length === 0 || editions.length === HS_EDITIONS.length) continue;
    const editionsKey = editions.join(', ');
    const existing = byEditions.get(editionsKey);
    if (existing) existing.codes.push(match.id);
    else byEditions.set(editionsKey, { codes: [match.id], editionsKey });
  }
  const groups = [...byEditions.values()];
  if (groups.length === 0) return undefined;

  const [only] = groups;
  if (groups.length === 1 && only) {
    const verb = only.codes.length === 1 ? 'is' : 'are';
    return `HS ${only.codes.join(', ')} ${verb} listed only in ${only.editionsKey}; reporting areas publishing in other HS editions cannot appear in this result.`;
  }

  const clauses = groups.map((group) => `HS ${group.codes.join(', ')} (${group.editionsKey})`);
  return `${clauses.join('; ')} are listed only in those HS editions; reporting areas publishing in other HS editions cannot appear for codes omitted by their edition.`;
}

export interface ReportersInOtherEdition {
  classificationCode: HsEdition;
  reporterCodes: number[];
}

export type OtherEditionsCheckResult =
  | { status: 'not_applicable' }
  | { status: 'incomplete' }
  | {
      listingEditions: HsEdition[];
      reportersInOtherEditions: ReportersInOtherEdition[];
      status: 'checked';
    };

export interface FindReportersInOtherEditionsOptions {
  classification: string;
  cmdCode: string;
  deadlineAt: number;
  freqCode: 'A' | 'M';
  period: string;
  returnedReporterCodes: ReadonlySet<number>;
  signal: AbortSignal;
}

/**
 * For an as-reported `HS` reporter ranking on a code listed in a proper subset of H0–H6, check
 * `getDA` once for the period/frequency and group eligible reporting areas published in non-listing
 * HS editions. Checks `tagHsEditions` first so universal, unlisted, TOTAL, and non-HS queries make
 * zero `getDA` calls. Applies the ranking's eligibility filter (excludes 0, EU 97, ASEAN 975;
 * retains 490). Degrades cleanly on catalog/getDA failure or deadline expiry; caller abort throws.
 */
export async function findReportersInOtherEditions({
  classification,
  cmdCode,
  deadlineAt,
  freqCode,
  period,
  returnedReporterCodes,
  signal,
}: FindReportersInOtherEditionsOptions): Promise<OtherEditionsCheckResult> {
  if (classification !== 'HS' || !isExplicitHsCode(cmdCode)) {
    return { status: 'not_applicable' };
  }

  const reference = getComtradeReferenceService();
  const { matches, unavailableCatalogs } = await reference.tagHsEditions(
    [{ id: cmdCode }],
    signal,
    deadlineAt,
  );
  if (unavailableCatalogs.length > 0) return { status: 'incomplete' };

  const listingEditions = matches[0]?.editions ?? [];
  if (listingEditions.length === 0 || listingEditions.length === HS_EDITIONS.length) {
    return { status: 'not_applicable' };
  }

  let daRows: DataAvailabilityRecord[];
  try {
    daRows = await getComtradeMetaService().getDataAvailability(
      {
        typeCode: 'C',
        freqCode,
        classificationCode: 'HS',
        period,
      },
      signal,
      deadlineAt,
    );
  } catch (error) {
    if (signal.aborted) throw error;
    return { status: 'incomplete' };
  }
  signal.throwIfAborted();

  const listingSet = new Set<string>(listingEditions);
  const inListingEdition = new Set<number>();
  for (const row of daRows) {
    if (row.period === period && listingSet.has(row.classificationCode)) {
      inListingEdition.add(row.reporterCode);
    }
  }

  const byEdition = new Map<HsEdition, Set<number>>();
  for (const row of daRows) {
    if (row.period !== period || !isHsEdition(row.classificationCode)) continue;
    if (listingSet.has(row.classificationCode)) continue;
    const code = row.reporterCode;
    if (code === 0 || returnedReporterCodes.has(code) || inListingEdition.has(code)) continue;
    const area = reference.getCountryByCode(code);
    if (area?.validAsReporter && area.isGroup && code !== 490) continue;

    const set = byEdition.get(row.classificationCode);
    if (set) set.add(code);
    else byEdition.set(row.classificationCode, new Set([code]));
  }

  const reportersInOtherEditions: ReportersInOtherEdition[] = [];
  for (const edition of HS_EDITIONS) {
    const codes = byEdition.get(edition);
    if (!codes?.size) continue;
    reportersInOtherEditions.push({
      classificationCode: edition,
      reporterCodes: [...codes].sort((a, b) => a - b),
    });
  }

  return {
    status: 'checked',
    listingEditions,
    reportersInOtherEditions,
  };
}
