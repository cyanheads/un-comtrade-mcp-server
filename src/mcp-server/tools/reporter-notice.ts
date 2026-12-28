/**
 * @fileoverview Empty-result notices naming the code to query instead, shared by the trade tools:
 * for partner-only or out-of-period reporter codes, and for partner codes with a valid counterpart.
 * @module mcp-server/tools/reporter-notice
 */
import { z } from '@cyanheads/mcp-ts-core';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import type { ComtradeReferenceService } from '@/services/comtrade-reference/comtrade-reference-service.js';
import type { ReporterStatus } from '@/services/comtrade-reference/types.js';

/** Schema for a single served reporter with no records, classified by the reference catalogs. */
export const reporterWithoutRecordsItemSchema = z
  .object({
    reporterCode: z.number().describe('Served reporter code that returned no records.'),
    name: z
      .string()
      .optional()
      .describe('Reference catalog name; absent when the code is in neither catalog.'),
    referenceStatus: z
      .enum(['reporter', 'partner_only', 'unknown'])
      .describe(
        'reporter: a reporting entity with nothing published here; partner_only: a code UN Comtrade lists only as a partner; unknown: in neither reference catalog.',
      ),
    suggestedReporterCode: z
      .number()
      .optional()
      .describe(
        'Reporter-valid code to query instead of a partner_only code or a reporter code not valid for the completed periods: the ISO-3 sibling valid for those periods (356 → 699, 250 → 251), or the code UN Comtrade publishes its trade under (158 → 490).',
      ),
  })
  .describe('A served reporter with no records, classified by the reference catalogs.');

export type ReporterWithoutRecords = z.infer<typeof reporterWithoutRecordsItemSchema>;

/** Render the reportersWithoutRecords enrichment trailer for content[] parity. */
export function renderReportersWithoutRecords(
  reporters: readonly ReporterWithoutRecords[] | undefined,
): string {
  return reporters
    ? `**Reporters without records:** ${reporters
        .map(
          (r) =>
            `${r.reporterCode}${r.name === undefined ? '' : ` ${escapeMarkdownInline(r.name)}`} (${r.referenceStatus}${r.suggestedReporterCode === undefined ? '' : `, suggestedReporterCode ${r.suggestedReporterCode}`})`,
        )
        .join('; ')}.`
    : '';
}

type TradeType = 'C' | 'S';

/** Fields common to per-period gaps where an area code changed. */
export const periodReporterFields = {
  suggestedReporterCode: z
    .number()
    .optional()
    .describe('Alternative reporter code for this period, when identified.'),
  counterpartNotice: z
    .string()
    .optional()
    .describe(
      'Area codes and names to check for this period. A valid code does not imply published data.',
    ),
};

/** A replacement partner is unambiguous only for a gap scoped to one partner. */
export const periodAreaFields = {
  ...periodReporterFields,
  suggestedPartnerCode: z
    .number()
    .optional()
    .describe('Alternative partner code for this period when the gap concerns one partner.'),
};

/**
 * Classify each gap independently. An area that is valid for one year of a series can have a
 * different code for every other year. Keep multiple partner suggestions paired in the notice.
 */
export function periodCounterparts(
  reference: Pick<ComtradeReferenceService, 'getReporterStatus'>,
  period: string,
  reporterCode: number | undefined,
  partnerCode: number | readonly number[] | undefined,
  tradeType: TradeType,
): { suggestedReporterCode?: number; suggestedPartnerCode?: number; counterpartNotice?: string } {
  const partners = typeof partnerCode === 'number' ? [partnerCode] : (partnerCode ?? []);
  const hints: string[] = [];
  const codes: { suggestedReporterCode?: number; suggestedPartnerCode?: number } = {};
  function check(code: number, role: 'reporter' | 'partner') {
    if (tradeType === 'S' && role === 'partner' && code === 490) {
      hints.push(
        'for Taiwan services, replace partner 490 (Other Asia, nes) with partner_code 158 (Taiwan)',
      );
      if (partners.length === 1) codes.suggestedPartnerCode = 158;
      return;
    }
    const status = reference.getReporterStatus(code, [period], role);
    if (status.referenceStatus === 'unknown' || status.suggestedReporterCode === undefined) return;
    if (tradeType === 'S' && status.suggestionBasis === 'published_under') return;
    const alternative = status.suggestedReporterCode;
    if (role === 'reporter') codes.suggestedReporterCode = alternative;
    else if (partners.length === 1) codes.suggestedPartnerCode = alternative;
    hints.push(
      `for ${role} ${code} (${escapeMarkdownInline(status.name)}), try ${role}_code ${alternative} (${escapeMarkdownInline(status.suggestedReporterName)})`,
    );
  }
  if (reporterCode !== undefined) check(reporterCode, 'reporter');
  for (const code of partners) check(code, 'partner');
  return hints.length ? { ...codes, counterpartNotice: `In ${period}, ${hints.join('; ')}.` } : {};
}

/** Why a reporter-valid code got a counterpart suggestion: out of the requested period(s), or expired when no period was requested. */
function validityQualifier(periods?: readonly string[]): string {
  if (!periods || periods.length === 0) return 'is an expired code in UN Comtrade reference data';
  return `is not valid for the requested ${periods.length === 1 ? 'period' : 'periods'} in UN Comtrade reference data`;
}

/** A list or unrestricted breakdown can include World alongside its components. */
export function mixedPartnerBreakdownNotice(
  partnerCode: number | readonly number[] | undefined,
  records: readonly { partnerCode: number }[],
): string | undefined {
  if (
    typeof partnerCode !== 'number' &&
    records.some((row) => row.partnerCode === 0) &&
    records.some((row) => row.partnerCode !== 0)
  ) {
    return 'World (partner 0) overlaps the partner breakdown. Exclude World when summing partner rows. The breakdown may cover only part of World and may itself include aggregates.';
  }
  return;
}

/**
 * The sentence an empty result for a reporter code ends with when `status` flags a partner-only
 * code or an out-of-period/expired reporter with an ISO-3 counterpart: the code UN Comtrade
 * publishes its trade under, the reporter-valid code sharing its ISO-3 identity, or a pointer to
 * reporter lookup when a partner-only code has neither. Undefined for valid and unknown codes.
 */
export function reporterCounterpartNotice(
  code: number,
  status: ReporterStatus,
  tradeType: TradeType = 'C',
  periods?: readonly string[],
): string | undefined {
  if (status.referenceStatus === 'unknown') return;
  if (status.referenceStatus === 'partner_only') {
    const entity = `Reporter ${code} (${escapeMarkdownInline(status.name)}) is a partner-only code in UN Comtrade reference data`;
    if (status.suggestedReporterCode === undefined)
      return `${entity} and has no reporter-valid counterpart. Find a reporter with comtrade_lookup_countries using role "reporter".`;
    if (tradeType === 'S' && status.suggestionBasis === 'published_under') return;
    const suggested = status.suggestedReporterCode;
    const suggestedName = escapeMarkdownInline(status.suggestedReporterName);
    return status.suggestionBasis === 'published_under'
      ? `${entity}; UN Comtrade publishes its trade under reporter ${suggested} (${suggestedName}). Retry with reporter_code ${suggested}.`
      : `${entity}; reporter ${suggested} (${suggestedName}) shares its ISO-3 identity. Retry with reporter_code ${suggested}.`;
  }
  if (status.suggestedReporterCode === undefined) return;
  if (tradeType === 'S' && status.suggestionBasis === 'published_under') return;
  const entity = `Reporter ${code} (${escapeMarkdownInline(status.name)}) ${validityQualifier(periods)}`;
  const suggested = status.suggestedReporterCode;
  const suggestedName = escapeMarkdownInline(status.suggestedReporterName);
  return `${entity}; reporter ${suggested} (${suggestedName}) shares its ISO-3 identity. Retry with reporter_code ${suggested}.`;
}

/**
 * The sentence an empty result for a partner code ends with when `status` names a valid
 * counterpart: the code UN Comtrade publishes the partner's trade under (158 → 490) or the ISO-3
 * sibling valid for the requested period(s) (840 → 842, 356 → 699). Undefined for every other
 * code, World (0) among them.
 */
export function partnerCounterpartNotice(
  code: number,
  status: ReporterStatus,
  tradeType: TradeType = 'C',
  periods?: readonly string[],
): string | undefined {
  if (status.referenceStatus === 'unknown' || status.suggestedReporterCode === undefined) return;
  if (tradeType === 'S' && status.suggestionBasis === 'published_under') return;
  const partner = `${code} (${escapeMarkdownInline(status.name)})`;
  const suggested = status.suggestedReporterCode;
  const suggestedName = escapeMarkdownInline(status.suggestedReporterName);
  if (status.suggestionBasis === 'published_under') {
    return `UN Comtrade publishes the trade of partner ${partner} under ${suggested} (${suggestedName}). Retry with partner_code ${suggested}.`;
  }
  return status.referenceStatus === 'partner_only'
    ? `Partner ${partner} shares its ISO-3 identity with ${suggested} (${suggestedName}). Retry with partner_code ${suggested}.`
    : `Partner ${partner} ${validityQualifier(periods)}; ${suggested} (${suggestedName}) shares its ISO-3 identity. Retry with partner_code ${suggested}.`;
}

/**
 * The sentences an empty result ends with, reporter's first: `reporterCounterpartNotice` for a
 * single `reporterCode` and `partnerCounterpartNotice` for `partnerCode`, evaluated against
 * `periods` when supplied. Empty when neither code triggers a notice.
 */
export function counterpartNotices(
  reference: Pick<ComtradeReferenceService, 'getReporterStatus'>,
  reporterCode: number | undefined,
  partnerCode: number | undefined,
  tradeType: TradeType = 'C',
  periods?: readonly string[],
): string[] {
  return [
    reporterCode === undefined
      ? undefined
      : reporterCounterpartNotice(
          reporterCode,
          reference.getReporterStatus(reporterCode, periods, 'reporter'),
          tradeType,
          periods,
        ),
    partnerCode === undefined
      ? undefined
      : partnerCounterpartNotice(
          partnerCode,
          reference.getReporterStatus(partnerCode, periods, 'partner'),
          tradeType,
          periods,
        ),
  ].filter((sentence) => sentence !== undefined);
}
