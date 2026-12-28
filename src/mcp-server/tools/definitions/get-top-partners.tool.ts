/**
 * @fileoverview Tool for ranking trading partners by trade value for a given commodity.
 * @module mcp-server/tools/definitions/get-top-partners.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  codeSchema,
  flowSchema,
  goodsClassificationSchema,
  m49Schema,
  periodFrequency,
  periodSchema,
  SINGLE_GOODS_CODE_SHAPE_MESSAGE,
  singleGoodsCodeMatchesClassification,
} from '@/mcp-server/tools/comtrade-input.js';
import { diagnoseHsEditionMismatches } from '@/mcp-server/tools/hs-edition-notice.js';
import { reporterCounterpartNotice } from '@/mcp-server/tools/reporter-notice.js';
import { sumUsd, tradeNumberFormat } from '@/mcp-server/tools/trade-values.js';
import {
  getComtradeDataService,
  TRADE_DATA_DEADLINE_MS,
} from '@/services/comtrade-data/comtrade-data-service.js';
import { getComtradeReferenceService } from '@/services/comtrade-reference/comtrade-reference-service.js';
import { singlePeriodFailure } from './commodity-ranking.js';

interface PartnerIdentity {
  partnerCode: number;
  partnerDesc: string;
}

function uniformClassificationCode(
  records: readonly { classificationCode?: string }[],
): string | undefined {
  if (records.length === 0) return undefined;
  const first = records[0]?.classificationCode?.trim();
  if (!first) return undefined;
  return records.every((row) => row.classificationCode?.trim() === first) ? first : undefined;
}

export const getTopPartnersTool = tool('comtrade_get_top_partners', {
  title: 'Get Top Trading Partners',
  description:
    'Rank trading partners for a reporter by trade value for a given commodity and flow direction. Returns the top N retrieved partners with known values, sorted by descending value, and lists partners with unknown values separately. Check coverageNotice before interpreting ranks, totals, or shares. Takes an HS or SITC code in the selected classification; omit cmd_code to rank partners for total trade.',
  annotations: { readOnlyHint: true, openWorldHint: true },
  errors: [
    {
      reason: 'keyless_hs_edition_unsupported',
      code: JsonRpcErrorCode.ValidationError,
      when: 'An explicit HS edition H0–H6 requires authenticated access.',
      recovery:
        'Use HS for as-reported rows or configure authenticated access for an explicit edition.',
      thrownBy: 'service',
    },
    {
      reason: 'invalid_reporter_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Reporter omission lacks an explicit partner.',
      recovery: 'Supply one reporter_code for this partner ranking query.',
      thrownBy: 'service',
    },
    {
      reason: 'upstream_validation',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'UN Comtrade rejects the query dimensions.',
      recovery: 'Check reporter, commodity, flow and period before retrying.',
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
      reason: 'rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      when: 'UN Comtrade rate-limited the ranking request through its retries.',
      recovery: 'Wait the number of seconds the error states, then retry the ranking.',
      retryable: true,
      thrownBy: 'service',
    },
    {
      reason: 'upstream_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The ranking request hit a UN Comtrade server error or network failure through its retries.',
      recovery: 'Wait a minute and retry the same call.',
      retryable: true,
      thrownBy: 'service',
    },
    {
      reason: 'deadline_exceeded',
      code: JsonRpcErrorCode.Timeout,
      when: "The ranking request did not complete within the call's time budget.",
      recovery: 'Retry the ranking in a few seconds; it did not finish within its time budget.',
      retryable: true,
      thrownBy: 'service',
    },
  ],

  input: z
    .object({
      reporter_code: m49Schema.describe('M49 numeric code of the reporting country (0–999).'),
      flow_code: flowSchema.describe('Trade flow: M=imports, X=exports.'),
      period: periodSchema.describe(
        'Single period: annual YYYY or monthly YYYYMM, month 01–12; frequency is inferred.',
      ),
      cmd_code: codeSchema
        .optional()
        .describe(
          'Single goods code in the selected classification: HS (e.g. "84", "8471") or SITC (e.g. "071"). Omit or pass "TOTAL" to rank partners for total merchandise trade.',
        ),
      classification: goodsClassificationSchema
        .default('HS')
        .describe(
          'Goods classification: HS as reported, H0–H6 with authenticated access, or SITC S1–S4/SS.',
        ),
      limit: z
        .number()
        .int()
        .min(1)
        .default(10)
        .describe(
          'Number of top partners to return; totalPartners counts every partner retrieved.',
        ),
    })
    .refine(singleGoodsCodeMatchesClassification, {
      path: ['cmd_code'],
      message: SINGLE_GOODS_CODE_SHAPE_MESSAGE,
    }),

  output: z.object({
    partners: z
      .array(
        z
          .object({
            rank: z.number().describe('Rank (1 = largest trade value).'),
            partnerCode: z.number().describe('M49 partner code.'),
            partnerDesc: z.string().describe('Partner country/area name.'),
            primaryValueUsd: z
              .number()
              .optional()
              .describe(
                'Trade value in USD. Exports use FOB. Imports use CIF when available, otherwise FOB.',
              ),
            sharePercent: z
              .number()
              .optional()
              .describe(
                'Share of the known trade value across retrieved partners, as a percentage.',
              ),
          })
          .describe('A single ranked trading partner entry.'),
      )
      .describe('Top partners sorted by descending trade value.'),
    unrankedPartners: z
      .array(
        z
          .object({
            partnerCode: z.number().describe('M49 partner code.'),
            partnerDesc: z.string().describe('Partner country/area name.'),
          })
          .describe('A retrieved partner without a known trade value.'),
      )
      .optional()
      .describe(
        'Retrieved partners whose trade value is unknown. These do not count toward limit.',
      ),
    coverageNotice: z
      .string()
      .optional()
      .describe(
        'Explains when ranks, totals or shares describe a partial retrieval or known values only.',
      ),
    reporterCode: z.number().describe('M49 reporter code.'),
    reporterDesc: z.string().describe('Reporter country name.'),
    period: z.string().describe('Period queried.'),
    flowCode: z.string().describe('Flow direction queried.'),
    cmdCode: z.string().describe('Commodity code queried (TOTAL when omitted).'),
    classification: z.string().describe('Goods classification the commodity code was read in.'),
    classificationCode: z
      .string()
      .optional()
      .describe(
        'Actual classification edition returned across all retrieved records, when uniform.',
      ),
    totalPartners: z
      .number()
      .describe('Partners retrieved before the limit, excluding the World (0) aggregate.'),
    totalValueUsd: z
      .number()
      .optional()
      .describe('Positive sum of known trade values across all retrieved partners before limit.'),
    truncated: z
      .boolean()
      .describe('True when API returned 500 records and results may be incomplete.'),
  }),

  enrichment: {
    referenceNotice: z
      .string()
      .optional()
      .describe('Reference descriptions unavailable; codes and values retained.'),
    notice: z.string().optional().describe('Recovery hint when no data is returned.'),
  },

  async handler(input, ctx) {
    ctx.log.info('comtrade_get_top_partners', {
      reporter: input.reporter_code,
      flow: input.flow_code,
      period: input.period,
    });

    const cmdCode = input.cmd_code || 'TOTAL';
    const freqCode = periodFrequency(input.period);
    const deadlineAt = Date.now() + TRADE_DATA_DEADLINE_MS;

    const result = await getComtradeDataService()
      .fetchTradeData(
        {
          reporterCode: input.reporter_code,
          flowCode: input.flow_code,
          period: input.period,
          cmdCode,
          classificationCode: input.classification,
          freqCode,
          // No partnerCode filter — get all partners for ranking
        },
        ctx.signal,
        deadlineAt,
      )
      .catch((error: unknown) => {
        throw singlePeriodFailure(error);
      });
    if (result.referenceNotice) ctx.enrich({ referenceNotice: result.referenceNotice });
    const capNotice = result.truncated
      ? 'The preview reached 500 records. Ranks and totals cover retrieved partners only.'
      : undefined;

    if (result.records.length === 0) {
      const periods = [input.period];
      const status = getComtradeReferenceService().getReporterStatus(input.reporter_code, periods);
      const counterpart = reporterCounterpartNotice(input.reporter_code, status, 'C', periods);
      if (!result.truncated && !result.failedPeriods?.length) {
        const editionDiagnosis = await diagnoseHsEditionMismatches({
          classification: input.classification,
          deadlineAt,
          freqCode,
          missingSlices: [
            { reporterCode: input.reporter_code, period: input.period, cmdCodes: [cmdCode] },
          ],
          records: [],
          signal: ctx.signal,
        });
        const nextParts = [...(counterpart ? [counterpart] : []), ...editionDiagnosis.sentences];
        if (nextParts.length === 0) {
          nextParts.push('Use comtrade_get_data_availability to verify data exists.');
        }
        ctx.enrich.notice(
          `No partner data found for reporter ${input.reporter_code}, flow=${input.flow_code}, period=${input.period}. ${nextParts.join(' ')}`,
        );
      }
      return {
        partners: [],
        reporterCode: input.reporter_code,
        reporterDesc:
          status.referenceStatus === 'unknown' ? String(input.reporter_code) : status.name,
        period: input.period,
        flowCode: input.flow_code,
        cmdCode,
        classification: input.classification,
        totalPartners: 0,
        truncated: result.truncated,
        ...(capNotice && { coverageNotice: capNotice }),
      };
    }

    const classificationCode = uniformClassificationCode(result.records);
    const reporterDesc = result.records[0]?.reporterDesc ?? String(input.reporter_code);

    const ranked: (PartnerIdentity & { primaryValue: number })[] = [];
    const unrankedPartners: PartnerIdentity[] = [];
    for (const { partnerCode, partnerDesc, primaryValue } of result.records) {
      if (partnerCode === 0) continue;
      if (primaryValue === undefined) unrankedPartners.push({ partnerCode, partnerDesc });
      else ranked.push({ partnerCode, partnerDesc, primaryValue });
    }
    ranked.sort((a, b) => b.primaryValue - a.primaryValue);

    const totalValueUsd = sumUsd(ranked.map((row) => row.primaryValue));
    const totalPartners = ranked.length + unrankedPartners.length;
    const unknownCount = unrankedPartners.length;
    const unknownNotice =
      unknownCount > 0
        ? `${unknownCount === 1 ? '1 partner has an unknown trade value' : `${unknownCount} partners have unknown trade values`}. Totals and shares use known values only.`
        : undefined;
    const coverageNotice = [capNotice, unknownNotice].filter(Boolean).join(' ');

    return {
      partners: ranked.slice(0, input.limit).map((r, i) => ({
        rank: i + 1,
        partnerCode: r.partnerCode,
        partnerDesc: r.partnerDesc,
        primaryValueUsd: r.primaryValue,
        ...(totalValueUsd > 0 && {
          sharePercent: Number(((r.primaryValue / totalValueUsd) * 100).toFixed(2)),
        }),
      })),
      reporterCode: input.reporter_code,
      reporterDesc,
      period: input.period,
      flowCode: input.flow_code,
      cmdCode,
      classification: input.classification,
      ...(classificationCode !== undefined && { classificationCode }),
      totalPartners,
      ...(totalValueUsd > 0 && { totalValueUsd }),
      truncated: result.truncated,
      ...(unknownCount > 0 && { unrankedPartners }),
      ...(coverageNotice && { coverageNotice }),
    };
  },

  format: (result) => {
    const flowLabel = result.flowCode === 'X' ? 'Export' : 'Import';
    const lines = [
      `## Top ${flowLabel} Partners: ${result.reporterDesc} (reporterCode: ${result.reporterCode}) | ${result.period} | ${result.classification} ${result.cmdCode} | flowCode: ${result.flowCode}`,
      `**Total Partners:** ${result.totalPartners}` +
        (result.totalValueUsd != null
          ? ` | **Total Value:** $${tradeNumberFormat.format(result.totalValueUsd)} USD`
          : ''),
    ];
    if (result.classificationCode) {
      lines.push(`**Classification edition:** ${result.classificationCode}`);
    }
    lines.push(`**Upstream truncated:** ${result.truncated}`);
    if (result.coverageNotice) lines.push(`> ${result.coverageNotice}`);
    for (const p of result.partners) {
      lines.push(`\n**#${p.rank}. ${p.partnerDesc}** (code ${p.partnerCode})`);
      if (p.primaryValueUsd != null) {
        lines.push(`  Value: $${tradeNumberFormat.format(p.primaryValueUsd)} USD`);
      }
      if (p.sharePercent != null) {
        lines.push(`  Share: ${p.sharePercent}%`);
      }
    }
    if (result.unrankedPartners?.length) {
      lines.push('\n**Unranked partners:**');
      for (const p of result.unrankedPartners)
        lines.push(`- ${p.partnerDesc} (code ${p.partnerCode})`);
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
