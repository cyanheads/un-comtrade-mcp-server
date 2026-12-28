/**
 * @fileoverview Coverage of explicit partner lists across completed trade requests.
 * @module mcp-server/tools/partner-notice
 */
import { z } from '@cyanheads/mcp-ts-core';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { getComtradeReferenceService } from '@/services/comtrade-reference/comtrade-reference-service.js';

const missingPartner = z.object({
  partnerCode: z.number().describe('Requested M49 partner code.'),
  name: z.string().optional().describe('Name in UN Comtrade reference data, when listed.'),
  referenceStatus: z
    .enum(['partner', 'reporter_only', 'unknown'])
    .describe('Listed in the partner catalog, only the reporter catalog, or neither.'),
  suggestedPartnerCode: z
    .number()
    .optional()
    .describe('Partner counterpart for the trade type and completed periods.'),
});

/** Partner selection coverage shared by the three bilateral tools. */
export const partnerCoverageSchema = {
  unservedPartners: z
    .array(z.number())
    .optional()
    .describe('Distinct partner codes after the first 20. Query them separately.'),
  partnersWithoutRecords: z
    .array(missingPartner)
    .optional()
    .describe(
      'Partners from a list with no records across the requested and served periods. Omitted for capped or failed retrievals.',
    ),
};

/** Render every partner identity and suggested replacement with the selection gaps. */
export const partnerCoverageTrailer = {
  unservedPartners: {
    render: (codes: number[] | undefined) =>
      codes ? `**Unserved partners:** ${codes.join(', ')}. Query them separately.` : '',
  },
  partnersWithoutRecords: {
    render: (partners: z.output<typeof missingPartner>[] | undefined) =>
      partners
        ? `**Partners without records:** ${partners
            .map(
              ({ partnerCode, name, referenceStatus, suggestedPartnerCode }) =>
                `${partnerCode}${name === undefined ? '' : ` ${escapeMarkdownInline(name)}`} (${referenceStatus}${suggestedPartnerCode === undefined ? '' : `, suggestedPartnerCode ${suggestedPartnerCode}`})`,
            )
            .join('; ')}.`
        : '',
  },
};

/** The partner catalog is independent of reporter eligibility. Taiwan uses 158 in services. */
export function missingPartners(
  partners: number[],
  records: readonly { partnerCode: number }[],
  periods: string[],
  type: 'C' | 'S',
): z.output<typeof missingPartner>[] {
  const ref = getComtradeReferenceService();
  const answered = new Set(records.map((row) => row.partnerCode));
  return partners
    .filter((code) => !answered.has(code))
    .map((partnerCode) => {
      const status = ref.getReporterStatus(partnerCode, periods, 'partner');
      const suggestedPartnerCode =
        type === 'S' && partnerCode === 490
          ? 158
          : status.referenceStatus === 'unknown' ||
              status.suggestedReporterCode === undefined ||
              (type === 'S' && status.suggestionBasis === 'published_under')
            ? undefined
            : status.suggestedReporterCode;
      return {
        partnerCode,
        ...(status.referenceStatus !== 'unknown' && { name: status.name }),
        referenceStatus: ref.isPartnerCode(partnerCode)
          ? 'partner'
          : status.referenceStatus === 'reporter'
            ? 'reporter_only'
            : 'unknown',
        ...(suggestedPartnerCode !== undefined && { suggestedPartnerCode }),
      };
    });
}
