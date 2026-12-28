/**
 * @fileoverview Find SITC datasets for completed reporter-period pairs without HS coverage.
 * @module mcp-server/tools/sitc-coverage
 */
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import {
  getComtradeMetaService,
  SITC_EDITIONS,
} from '@/services/comtrade-meta/comtrade-meta-service.js';
import type { DataAvailabilityRecord } from '@/services/comtrade-meta/types.js';
import { getComtradeReferenceService } from '@/services/comtrade-reference/comtrade-reference-service.js';

interface CoverageOptions {
  deadlineAt: number;
  eligible?: (reporterCode: number, period: string) => boolean;
  freqCode: 'A' | 'M';
  hsRows?: DataAvailabilityRecord[];
  periods?: string[] | undefined;
  reporters?: number[] | undefined;
  returned?: readonly { reporterCode: number; period: string }[];
  signal: AbortSignal;
  target?: 'commodity' | 'reporter';
}

interface Coverage {
  hsRows?: DataAvailabilityRecord[];
  notice?: string;
}

/** Optional coverage failed, independently of the primary retrieval. */
export const SITC_COVERAGE_UNAVAILABLE =
  'Could not check SITC coverage. Use comtrade_get_data_availability with classification "SS" to check separately.';

function describeEditions(rows: DataAvailabilityRecord[]): string {
  const byEdition = new Map<string, string>();
  const suggestions = new Set<string>();
  for (const { classificationCode: edition, isOriginalClassification: original } of rows) {
    const basis = original === undefined ? 'origin unknown' : original ? 'original' : 'converted';
    byEdition.set(edition, `${edition} (${basis})`);
    suggestions.add(`classification: "${original ? 'SS' : edition}"`);
  }
  return `${[...byEdition.values()].sort().join(', ')} — try ${[...suggestions].sort().join(' or ')}`;
}

/** Reuse the HS read for edition checks. Optional metadata gets at most 10 s of the caller's remaining budget. */
export async function checkSitcCoverage({
  deadlineAt,
  signal,
  freqCode,
  periods,
  reporters,
  hsRows,
  returned,
  eligible,
  target,
}: CoverageOptions): Promise<Coverage> {
  signal.throwIfAborted();
  const deadline = Math.min(deadlineAt, Date.now() + 10_000);
  const params = {
    typeCode: 'C' as const,
    freqCode,
    ...(periods && { period: periods }),
    ...(reporters && { reporterCode: reporters }),
  };
  const svc = getComtradeMetaService();
  let sitcRows: DataAvailabilityRecord[];
  const covered = new Set(returned?.map((row) => `${row.reporterCode}/${row.period}`));
  const missing = (code: number, period: string) =>
    !covered.has(`${code}/${period}`) && (!eligible || eligible(code, period));
  try {
    hsRows ??= await svc.getDataAvailability(
      { ...params, classificationCode: 'HS' },
      signal,
      deadline,
    );
    signal.throwIfAborted();
    for (const row of hsRows) {
      if (
        row.classificationCode.startsWith('H') &&
        row.typeCode === 'C' &&
        row.freqCode === freqCode
      )
        covered.add(`${row.reporterCode}/${row.period}`);
    }
    const unresolved =
      reporters && periods
        ? reporters.filter((code) => periods.some((period) => missing(code, period)))
        : reporters;
    if (unresolved?.length === 0) return { hsRows };
    sitcRows = await svc.getDataAvailability(
      { ...params, classificationCode: 'SS', ...(unresolved && { reporterCode: unresolved }) },
      signal,
      deadline,
    );
    signal.throwIfAborted();
  } catch (error) {
    signal.throwIfAborted();
    if (
      (error instanceof Error && error.name === 'AbortError') ||
      (error instanceof McpError && error.code === JsonRpcErrorCode.RequestCancelled)
    )
      throw error;
    return { ...(hsRows && { hsRows }), notice: SITC_COVERAGE_UNAVAILABLE };
  }

  const reference = getComtradeReferenceService();
  const candidates = sitcRows.filter((row) => {
    if (
      !SITC_EDITIONS.has(row.classificationCode) ||
      row.freqCode !== freqCode ||
      row.typeCode !== 'C' ||
      !row.period ||
      !row.reporterCode
    )
      return false;
    if (periods && !periods.includes(row.period)) return false;
    if (reporters && !reporters.includes(row.reporterCode)) return false;
    if (target === 'reporter') {
      const area = reference.getCountryByCode(row.reporterCode);
      if (area?.validAsReporter && area.isGroup && row.reporterCode !== 490) return false;
    }
    return missing(row.reporterCode, row.period);
  });
  if (!candidates.length) return { hsRows };
  const groups: string[] = [];
  for (const [code, rows] of Map.groupBy(candidates, (row) => row.reporterCode)) {
    const name = rows[0]?.reporterDesc || reference.getCountryByCode(code)?.name;
    const editions = new Map<string, string[]>();
    for (const [period, records] of Map.groupBy(rows, (row) => row.period)) {
      const label = describeEditions(records);
      const list = editions.get(label);
      if (list) list.push(period);
      else editions.set(label, [period]);
    }
    groups.push(
      `${name ? escapeMarkdownInline(name) : 'Reporter'} (${code}) ${Array.from(editions, ([label, years]) => `${years.sort().join(', ')} — ${label}`).join('; ')}`,
    );
  }
  const hint =
    target === 'commodity'
      ? 'For SITC categories use comtrade_get_trade_flows with cmd_code "AG1" or "AG2".'
      : 'Use SITC codes or TOTAL instead of HS codes.';
  return {
    hsRows,
    notice: `UN Comtrade lists SITC datasets without matching as-reported HS datasets for ${groups.join('; ')}. ${hint} Availability does not guarantee matching trade rows.`,
  };
}
