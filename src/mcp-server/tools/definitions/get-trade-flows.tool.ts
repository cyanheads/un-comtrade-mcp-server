/**
 * @fileoverview Primary bilateral trade flow data retrieval tool.
 * @module mcp-server/tools/definitions/get-trade-flows.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { selectorPolicy } from '@/config/tool-input.js';
import {
  cmdCodesWithoutRecordsSchema,
  commodityCoverage,
  findPeriodGaps,
  missingSelectors,
  periodGapsSchema,
  renderCmdCodesWithoutRecords,
  renderPeriodGaps,
} from '@/mcp-server/tools/commodity-coverage.js';
import {
  codeSchema,
  frequencySchema,
  GOODS_CODE_SHAPE_MESSAGE,
  goodsCodesMatchClassification,
  goodsFlowSchema,
  isNewGoodsFlow,
  m49Schema,
  periodSchema,
  periodsMatchFrequency,
  reporterCodeSchema,
  resolveFrequency,
  tradeClassificationSchema,
  tradePartnerSchema,
} from '@/mcp-server/tools/comtrade-input.js';
import { observeExpandedSelectors } from '@/mcp-server/tools/expanded-selectors.js';
import {
  allReportersSubsetEditionNotice,
  diagnoseHsEditionMismatches,
  type MissingHsSlice,
} from '@/mcp-server/tools/hs-edition-notice.js';
import {
  missingPartners,
  partnerCoverageSchema,
  partnerCoverageTrailer,
} from '@/mcp-server/tools/partner-notice.js';
import {
  counterpartNotices,
  mixedPartnerBreakdownNotice,
  periodCounterparts,
  renderReportersWithoutRecords,
  reporterWithoutRecordsItemSchema,
} from '@/mcp-server/tools/reporter-notice.js';
import { checkSitcCoverage } from '@/mcp-server/tools/sitc-coverage.js';
import {
  observeExpandedTradeBatch,
  selectAreas,
  selectPeriods,
  tradeBatchArray,
} from '@/mcp-server/tools/trade-batch-input.js';
import {
  applyTradeLimit,
  flowCoverage,
  flowsWithoutRecordsSchema,
  formatTradePage,
  limitClampSchema,
  renderFlowsWithoutRecords,
  renderLimitClamp,
  tradePage,
  tradePageInput,
  tradePageOutput,
} from '@/mcp-server/tools/trade-page.js';
import {
  describePeriodFailures,
  getComtradeDataService,
  TRADE_DATA_DEADLINE_MS,
} from '@/services/comtrade-data/comtrade-data-service.js';
import { getComtradeReferenceService } from '@/services/comtrade-reference/comtrade-reference-service.js';

const TradeFlowRecordSchema = z.object({
  classificationCode: z
    .string()
    .optional()
    .describe('Actual classification edition supplied by the row.'),
  isOriginalClassification: z
    .boolean()
    .optional()
    .describe('True for the original reporting classification, false for a converted row.'),
  qtyUnitCode: z
    .number()
    .optional()
    .describe('Quantity unit code; omitted when -1 and quantity is absent.'),
  qtyUnitAbbr: z
    .string()
    .optional()
    .describe('Quantity unit abbreviation supplied or resolved from the unit catalog.'),
  altQty: z
    .number()
    .optional()
    .describe('Alternate quantity, in its own unit. Absent when not reported.'),
  altQtyUnitCode: z
    .number()
    .optional()
    .describe('Alternate unit code; omitted when -1 and alternate quantity is absent.'),
  altQtyUnitAbbr: z.string().optional().describe('Alternate quantity unit abbreviation.'),
  isQtyEstimated: z.boolean().optional().describe('Whether quantity is estimated.'),
  isNetWgtEstimated: z.boolean().optional().describe('Whether net weight is estimated.'),
  reporterCode: z.number().describe('M49 reporter code.'),
  reporterDesc: z.string().describe('Reporter country/area name.'),
  partnerCode: z.number().describe('M49 partner code.'),
  partnerDesc: z.string().describe('Partner country/area name.'),
  flowCode: z
    .string()
    .describe('UN Comtrade flow code for this row, including any reported subflow.'),
  cmdCode: z.string().describe('HS, SITC or BEC commodity code or "TOTAL".'),
  cmdDesc: z.string().describe('Commodity description.'),
  period: z.string().describe('Period (YYYY for annual, YYYYMM for monthly).'),
  primaryValue: z
    .number()
    .optional()
    .describe(
      'Primary trade value in USD. Exports use FOB. Imports use CIF when available, otherwise FOB.',
    ),
  fobvalue: z.number().optional().describe('Free-on-board value in USD. Absent when not reported.'),
  cifvalue: z
    .number()
    .optional()
    .describe('Cost-insurance-freight value in USD. Absent when not reported.'),
  qty: z
    .number()
    .optional()
    .describe('Quantity in commodity-specific units. Absent when not reported.'),
  netWgt: z.number().optional().describe('Net weight in kg. Absent when not reported.'),
  unitValueUsdPerKg: z
    .number()
    .optional()
    .describe(
      'Trade unit value in USD/kg, primaryValue divided by positive netWgt. This average differs from a transaction price. It follows primaryValue’s CIF or FOB basis and isNetWgtEstimated applies to the denominator.',
    ),
  grossWgt: z.number().optional().describe('Gross weight in kg. Absent when not reported.'),
  isReported: z
    .boolean()
    .optional()
    .describe(
      "UN Comtrade's isReported flag. false does not mean estimated: with isAggregate: true it is a sum of more detailed records; false with isAggregate: false also occurs (mostly in older data) and UN Comtrade does not say why. isQtyEstimated and isNetWgtEstimated mark estimates.",
    ),
  isAggregate: z
    .boolean()
    .optional()
    .describe(
      'Whether UN Comtrade summed this row from more detailed records, absent when not supplied.',
    ),
  aggrLevel: z.number().optional().describe('Commodity aggregation level supplied by UN Comtrade.'),
});

export const getTradeFlowsTool = tool('comtrade_get_trade_flows', {
  title: 'Get Trade Flow Records',
  description:
    'Fetch bilateral trade flow records with trade value in USD, quantity, net weight, and period/commodity/partner metadata. UN Comtrade uses FOB for export primaryValue and CIF when available, otherwise FOB, for import primaryValue. Check cifvalue and fobvalue when comparing mirror flows. Use comtrade_get_data_availability with include_reporting_basis=true to inspect a dataset’s valuation basis, partner attribution rule, and trade system. Accepts multiple periods and commodity codes per call; pass partner_code 0 to get totals aggregated across all partners. Omit cmd_code or pass "TOTAL" to aggregate all commodities. Follow nextOffset for remaining records; each page repeats the upstream period requests. Keyless preview makes one request per served period, at least 4 seconds apart, with a 500-record cap per request. Use comtrade_lookup_countries to resolve reporter/partner codes and comtrade_search_commodities to find HS, SITC or BEC codes for the selected revision.',
  annotations: { readOnlyHint: true, openWorldHint: true },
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
      recovery: 'Supply reporter_code or explicitly select partner_code for all reporters.',
      thrownBy: 'service',
    },
    {
      reason: 'upstream_validation',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'UN Comtrade rejects the query dimensions.',
      recovery: 'Check reporter, partner, commodity, flow and period before retrying.',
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
      when: 'No served period completed and UN Comtrade rate-limited at least one through its retries.',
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
      when: "No served period completed within the call's time budget.",
      recovery:
        'Retry with fewer periods per call, or retry later if UN Comtrade is responding slowly.',
      retryable: true,
      thrownBy: 'service',
    },
  ],

  input: z
    .object({
      ...tradePageInput,
      reporter_code: reporterCodeSchema(
        tradeBatchArray(
          z.array(m49Schema).min(1),
          'reporter_code',
          'Reporter codes to query together.',
        ),
      )
        .optional()
        .describe(
          'M49 reporter code or nonempty array. Deduplicates and serves the first 20 reporters, disclosing the remainder; served codes of an array that return no records are listed in reportersWithoutRecords. Some codes are partners only (0 World, 250 Metropolitan France, 158 Taiwan, Province of China): France reports as 251, and UN Comtrade publishes the trade of 158 under 490 (Other Asia, nes). Omit only with an explicit partner_code to query all reporters.',
        ),
      flow_code: goodsFlowSchema,
      period: tradeBatchArray(
        z.array(periodSchema).min(1),
        'period',
        'One or more periods to query, all annual "YYYY" (e.g. ["2022", "2023"]) or all monthly "YYYYMM" (e.g. ["202201", "202202"]); mixed lengths are rejected. Serves the first 8 distinct periods keyless (12 with authenticated access); the rest, and any period whose request is rate limited, fails on a UN Comtrade server error or network failure, or runs out of time, are listed in unservedPeriods.',
      ),
      partner_code: tradePartnerSchema
        .optional()
        .describe(
          selectorPolicy === true
            ? 'M49 partner code or list. Serves the first 20 distinct codes and lists the rest in unservedPartners. Use 0 for World. World can overlap the partner breakdown when omitted or selected alongside other codes.'
            : 'M49 code of the trade partner. Use 0 to aggregate across all partners (World total). Omitting it can return World alongside the partner breakdown.',
        ),
      cmd_code: tradeBatchArray(
        z.array(codeSchema),
        'cmd_code',
        'HS, SITC or BEC commodity codes to query. Serves the first 20 distinct codes and discloses the remainder. Pass ["TOTAL"] or omit to aggregate all commodities. Use comtrade_search_commodities for codes in the selected revision.',
      ).optional(),
      classification: tradeClassificationSchema
        .default('HS')
        .describe(
          'Goods classification: HS as reported, H0–H6 with authenticated access, SITC S1–S4/SS, or BEC B4/B5.',
        ),
      freq: frequencySchema
        .optional()
        .describe(
          'Frequency: A=annual YYYY, M=monthly YYYYMM (01–12). Omit to infer it from the periods; an explicit value must match them.',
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
    })
    .refine((input) => input.reporter_code !== undefined || input.partner_code !== undefined, {
      path: ['reporter_code'],
      message: 'Supply a reporter or an explicit partner_code when querying all reporters.',
    }),

  output: z.object({
    records: z
      .array(TradeFlowRecordSchema.describe('A single bilateral trade flow record.'))
      .describe('Trade flow records.'),
    totalCount: z
      .number()
      .describe(
        'Sum of upstream response counts before local filtering; not a full match count when capped.',
      ),
    ...tradePageOutput,
    truncated: z
      .boolean()
      .describe('True when any preview response reached 500 and may be incomplete.'),
    truncationHint: z
      .string()
      .optional()
      .describe('Query narrowing and authenticated access guidance when possibly incomplete.'),
  }),

  enrichment: {
    ...partnerCoverageSchema,
    flowsWithoutRecords: flowsWithoutRecordsSchema,
    limitClamp: limitClampSchema,
    unservedReporters: z
      .array(z.number())
      .optional()
      .describe('Reporter codes beyond the 20-reporter work cap; query them separately.'),
    reportersWithoutRecords: z
      .array(reporterWithoutRecordsItemSchema)
      .optional()
      .describe(
        'Served codes from a reporter_code array with no records in any served period. Omitted when truncated, since a capped response can hide a reporter’s rows.',
      ),
    unservedPeriods: z
      .array(z.string())
      .optional()
      .describe(
        'Periods not served: past the period cap (8 keyless, 12 authenticated) or whose requests were rate limited, failed on a UN Comtrade server error or network failure, or ran out of time; query them separately.',
      ),
    unservedCmdCodes: z
      .array(z.string())
      .optional()
      .describe('Commodity codes beyond the 20-code work cap; query them separately.'),
    cmdCodesWithoutRecords: cmdCodesWithoutRecordsSchema,
    periodGaps: periodGapsSchema,
    referenceNotice: z
      .string()
      .optional()
      .describe(
        'Notice when reference descriptions could not be loaded; codes and trade values remain available.',
      ),
    notice: z
      .string()
      .optional()
      .describe(
        'World overlap warnings, commodity edition guidance, period failures, and recovery for empty results, including counterpart codes for reporter or partner filters.',
      ),
  },

  enrichmentTrailer: {
    ...partnerCoverageTrailer,
    flowsWithoutRecords: { render: renderFlowsWithoutRecords },
    limitClamp: { render: renderLimitClamp },
    unservedReporters: {
      render: (reporters) =>
        reporters
          ? `**Unserved reporters:** ${reporters.join(', ')}. Query them separately with reporter_code.`
          : '',
    },
    reportersWithoutRecords: { render: renderReportersWithoutRecords },
    unservedPeriods: {
      render: (periods) =>
        periods ? `**Unserved periods:** ${periods.join(', ')}. Query them separately.` : '',
    },
    unservedCmdCodes: {
      render: (codes) =>
        codes ? `**Unserved commodity codes:** ${codes.join(', ')}. Query them separately.` : '',
    },
    cmdCodesWithoutRecords: { render: renderCmdCodesWithoutRecords },
    periodGaps: { render: renderPeriodGaps },
  },
  async handler(input, ctx) {
    const limit = applyTradeLimit(input.limit, ctx, 'comtrade_get_trade_flows');
    observeExpandedTradeBatch(input, ctx, 'comtrade_get_trade_flows');
    const expandedFlow = Array.isArray(input.flow_code) || isNewGoodsFlow(input.flow_code);
    if (Array.isArray(input.partner_code) || expandedFlow)
      observeExpandedSelectors(ctx, 'comtrade_get_trade_flows');
    const { served: partners, unserved } = selectAreas(input.partner_code);
    if (unserved.length) ctx.enrich({ unservedPartners: unserved });
    const flows = Array.isArray(input.flow_code)
      ? [...new Set(input.flow_code)]
      : [input.flow_code];
    ctx.log.info('comtrade_get_trade_flows', {
      reporter: input.reporter_code,
      flow: flows.join(','),
      periods: input.period.length,
    });

    const svc = getComtradeDataService();
    const { served: servedReporters, unserved: unservedReporters } = selectAreas(
      input.reporter_code,
    );
    if (unservedReporters.length) ctx.enrich({ unservedReporters });
    const periods = selectPeriods(input.period, svc.periodsPerCall(1));
    const normalizedCodes = input.cmd_code && [...new Set(input.cmd_code.filter(Boolean))];
    const codes = normalizedCodes?.slice(0, 20);
    if (normalizedCodes && normalizedCodes.length > 20)
      ctx.enrich({ unservedCmdCodes: normalizedCodes.slice(20) });
    const freqCode = resolveFrequency(input);
    const deadlineAt = Date.now() + TRADE_DATA_DEADLINE_MS;
    const result = await svc.fetchTradeData(
      {
        ...(servedReporters !== undefined && { reporterCode: servedReporters }),
        flowCode: flows.join(','),
        period: periods.served.join(','),
        ...(partners !== undefined && { partnerCode: partners }),
        cmdCode: codes?.length ? codes.join(',') : 'TOTAL',
        typeCode: 'C',
        classificationCode: input.classification,
        freqCode,
      },
      ctx.signal,
      deadlineAt,
    );
    ctx.signal.throwIfAborted();
    if (result.referenceNotice) ctx.enrich({ referenceNotice: result.referenceNotice });
    const { failed, completedPeriods, unservedPeriods } = periods.coverage(result.failedPeriods);
    if (unservedPeriods.length > 0) ctx.enrich({ unservedPeriods });
    const reference = getComtradeReferenceService();
    // Records come only from completed periods. A capped response can hide a reporter's rows.
    const missingReporters = new Set<number>();
    if (Array.isArray(servedReporters) && !result.truncated) {
      const answered = new Set(result.records.map((record) => record.reporterCode));
      const reportersWithoutRecords = servedReporters
        .filter((code) => !answered.has(code))
        .map((reporterCode) => {
          missingReporters.add(reporterCode);
          return {
            reporterCode,
            ...reference.getReporterStatus(reporterCode, completedPeriods),
          };
        });
      if (reportersWithoutRecords.length > 0) ctx.enrich({ reportersWithoutRecords });
    }

    const notices = result.failedPeriods ? [describePeriodFailures(result.failedPeriods)] : [];
    if (!result.truncated && !failed.size) {
      if (Array.isArray(partners)) {
        const gaps = missingPartners(partners, result.records, completedPeriods, 'C');
        if (gaps.length) ctx.enrich({ partnersWithoutRecords: gaps });
      }
      if (expandedFlow) {
        const gaps = flowCoverage(flows, result.records, notices);
        if (gaps.length) ctx.enrich({ flowsWithoutRecords: gaps });
      }
    }
    if (flows.length > 1 && flows.some((code) => code !== 'M' && code !== 'X'))
      notices.push('Totals and subflows can overlap. Do not sum values across these flows.');
    const mixedBreakdown = mixedPartnerBreakdownNotice(partners, result.records);
    if (mixedBreakdown) notices.push(mixedBreakdown);

    let editionDiagnosis: Awaited<ReturnType<typeof diagnoseHsEditionMismatches>> | undefined;
    if (!result.truncated && completedPeriods.length > 0) {
      const { missing, editionNotice } = commodityCoverage(codes, [result.records], failed);
      if (missing.length > 0) ctx.enrich({ cmdCodesWithoutRecords: missing });

      if (servedReporters === undefined && input.classification === 'HS') {
        const { notice } = await checkSitcCoverage({
          deadlineAt,
          signal: ctx.signal,
          freqCode,
          periods: completedPeriods,
          returned: result.records,
        });
        if (notice) notices.push(notice);
      } else if (servedReporters !== undefined && input.classification === 'HS') {
        const reporterList = Array.isArray(servedReporters) ? servedReporters : [servedReporters];
        const byReporterPeriod = Map.groupBy(
          result.records.filter((row) => !failed.has(row.period)),
          (row) => `${row.reporterCode}\0${row.period}`,
        );
        const missingSlices: MissingHsSlice[] = [];
        for (const reporterCode of reporterList) {
          for (const period of completedPeriods) {
            const sliceMissing = missingSelectors(
              codes?.length ? codes : ['TOTAL'],
              byReporterPeriod.get(`${reporterCode}\0${period}`) ?? [],
            );
            if (sliceMissing.length > 0) {
              missingSlices.push({ reporterCode, period, cmdCodes: sliceMissing });
            }
          }
        }
        if (missingSlices.length > 0) {
          editionDiagnosis = await diagnoseHsEditionMismatches({
            classification: input.classification,
            deadlineAt,
            freqCode,
            missingSlices,
            records: result.records,
            signal: ctx.signal,
          });
        }
      }

      if (
        editionNotice &&
        !(missing.length > 0 && missing.every((code) => editionDiagnosis?.explainedCodes.has(code)))
      ) {
        notices.push(editionNotice);
      }

      const periodGaps = findPeriodGaps({
        completedPeriods,
        servedReporters,
        servedCodes: codes,
        records: result.records,
        excludedCodes: new Set(missing),
        excludedReporters: missingReporters,
      }).map((gap) => ({
        ...gap,
        ...periodCounterparts(reference, gap.period, gap.reporterCode, partners, 'C'),
      }));
      if (periodGaps.length > 0) ctx.enrich({ periodGaps });

      if (result.records.length > 0 && editionDiagnosis?.sentences.length) {
        notices.push(...editionDiagnosis.sentences);
      }
    }

    if (servedReporters === undefined) {
      const subsetNotice = await allReportersSubsetEditionNotice(
        input.classification,
        codes,
        ctx.signal,
        deadlineAt,
      );
      if (subsetNotice) notices.push(subsetNotice);
    }

    if (result.records.length === 0 && !result.truncated) {
      const counterparts = counterpartNotices(
        reference,
        typeof servedReporters === 'number' ? servedReporters : undefined,
        typeof partners === 'number' ? partners : undefined,
        'C',
        completedPeriods,
      );
      const subject =
        servedReporters === undefined
          ? 'all reporters'
          : `reporter ${Array.isArray(servedReporters) ? servedReporters.join(', ') : servedReporters}`;
      const served = completedPeriods.join(', ');
      const editionSentences = editionDiagnosis?.sentences ?? [];
      const nextParts = [...counterparts, ...editionSentences];
      if (counterparts.length === 0 && !editionDiagnosis?.allExplained) {
        nextParts.push(
          'Use comtrade_get_data_availability to check if data exists for this period.',
        );
      }
      notices.push(
        `No trade flow records found for ${subject}, flow=${flows.join(',')}, periods=[${served}]. ${nextParts.join(' ')}`,
      );
    }
    const page = tradePage(result.records, input.offset, limit, notices);
    if (notices.length > 0) ctx.enrich.notice(notices.join(' '));

    return {
      ...page,
      records: page.records.map((row) =>
        row.primaryValue !== undefined && row.netWgt !== undefined && row.netWgt > 0
          ? { ...row, unitValueUsdPerKg: row.primaryValue / row.netWgt }
          : row,
      ),
      totalCount: result.totalCount,
      truncated: result.truncated,
      ...(result.truncationHint && { truncationHint: result.truncationHint }),
    };
  },

  format: (result) =>
    formatTradePage('Trade Flow Records', result, Object.keys(TradeFlowRecordSchema.shape)),
});
