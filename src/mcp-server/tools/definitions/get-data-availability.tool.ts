/**
 * @fileoverview Tool for checking data availability before constructing trade queries.
 * @module mcp-server/tools/definitions/get-data-availability.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import {
  frequencySchema,
  m49Schema,
  periodSchema,
  periodsMatchFrequency,
  reporterCodeSchema,
  resolveFrequency,
} from '@/mcp-server/tools/comtrade-input.js';
import {
  expandedSelector,
  observeExpandedSelectors,
} from '@/mcp-server/tools/expanded-selectors.js';
import {
  periodCounterparts,
  periodReporterFields,
  type ReporterWithoutRecords,
  renderReportersWithoutRecords,
  reporterCounterpartNotice,
  reporterWithoutRecordsItemSchema,
} from '@/mcp-server/tools/reporter-notice.js';
import { checkSitcCoverage } from '@/mcp-server/tools/sitc-coverage.js';
import { tradeNumberFormat } from '@/mcp-server/tools/trade-values.js';
import {
  DEFAULT_META_DEADLINE_MS,
  getComtradeMetaService,
  resolveAvailabilityClassification,
  SITC_EDITIONS,
} from '@/services/comtrade-meta/comtrade-meta-service.js';
import type {
  DataAvailabilityRecord,
  DatasetMetadataRecord,
  ReportingBasis,
} from '@/services/comtrade-meta/types.js';
import { getComtradeReferenceService } from '@/services/comtrade-reference/comtrade-reference-service.js';

const SS_FALLBACK_CLASSIFICATIONS = new Set(['SS', ...SITC_EDITIONS, 'B4', 'B5']);

const ReportingBasisPublicationSchema = z.object({
  date: z.string().describe('Publication date (YYYY-MM-DD) supplied by UN Comtrade.'),
  note: z
    .string()
    .optional()
    .describe('Publication or revision note supplied by UN Comtrade, omitted when blank or N/A.'),
});

const ReportingBasisSchema = z.object({
  tradeSystem: z
    .string()
    .optional()
    .describe('Trade system (for example General or Special), when supplied.'),
  importValuation: z
    .string()
    .optional()
    .describe('Import valuation basis (for example CIF or CIF/FOB), when supplied.'),
  exportValuation: z
    .string()
    .optional()
    .describe('Export valuation basis (for example FOB or CIF/FOB), when supplied.'),
  importPartnerAttribution: z
    .string()
    .optional()
    .describe(
      'Import partner attribution rule (for example Origin or Consignment), when supplied.',
    ),
  exportPartnerAttribution: z
    .string()
    .optional()
    .describe(
      'Export partner attribution rule (for example Last Known Destination), when supplied.',
    ),
  publications: z
    .array(ReportingBasisPublicationSchema.describe('A publication or revision entry.'))
    .optional()
    .describe('Chronological publication and revision entries supplied by UN Comtrade.'),
});

function isCallerCancellation(error: unknown, signal: AbortSignal): boolean {
  return (
    signal.aborted ||
    (error instanceof Error && error.name === 'AbortError') ||
    (error instanceof McpError && error.code === JsonRpcErrorCode.RequestCancelled)
  );
}

/**
 * Match a page row to a metadata entry by exact `datasetCode`, falling back to the sole
 * `(reporterCode, period)` entry (for converted datasets such as BEC). Returns `{ matched: false }`
 * when no unique entry matches so callers can attempt an SS fallback where applicable.
 */
function matchMetadataEntry(
  row: DataAvailabilityRecord,
  byDatasetCode: ReadonlyMap<string, DatasetMetadataRecord[]>,
  byReporterPeriod: ReadonlyMap<string, DatasetMetadataRecord[]>,
): { matched: true; reportingBasis?: ReportingBasis | undefined } | { matched: false } {
  if (row.datasetCode !== undefined) {
    const codeMatches = byDatasetCode.get(row.datasetCode);
    if (codeMatches && codeMatches.length > 0) {
      return codeMatches.length === 1
        ? { matched: true, reportingBasis: codeMatches[0]?.reportingBasis }
        : { matched: true };
    }
  }
  const rpMatches = byReporterPeriod.get(`${row.reporterCode}/${row.period}`);
  if (rpMatches?.length === 1) {
    return { matched: true, reportingBasis: rpMatches[0]?.reportingBasis };
  }
  return { matched: false };
}

function indexMetadata(entries: readonly DatasetMetadataRecord[]) {
  const byDatasetCode = new Map<string, DatasetMetadataRecord[]>();
  const byReporterPeriod = new Map<string, DatasetMetadataRecord[]>();
  for (const entry of entries) {
    if (entry.datasetCode !== undefined) {
      const list = byDatasetCode.get(entry.datasetCode) ?? [];
      list.push(entry);
      byDatasetCode.set(entry.datasetCode, list);
    }
    if (entry.reporterCode === undefined || entry.period === undefined) continue;
    const rpKey = `${entry.reporterCode}/${entry.period}`;
    const rpList = byReporterPeriod.get(rpKey) ?? [];
    rpList.push(entry);
    byReporterPeriod.set(rpKey, rpList);
  }
  return { byDatasetCode, byReporterPeriod };
}

export const getDataAvailabilityTool = tool('comtrade_get_data_availability', {
  title: 'Check Data Availability',
  description:
    'Check which reporter/period/classification combinations have published data before querying trade. Accepts a single M49 reporter code or an array of codes in one call, returning datasets ordered by reporter code, newest period first within each reporter, with classification, record count and release dates where available. Set include_reporting_basis=true to also fetch each dataset’s reporting basis (trade system, import/export valuation, partner attribution, and publication history) from UN Comtrade metadata. Annual data is typically published 3–12 months after the reference year and some reporters skip years. Omit filters to browse the index, 50 rows by default. Continue with nextOffset using the same filters and limit.',
  annotations: { readOnlyHint: true, openWorldHint: true },
  errors: [
    {
      reason: 'upstream_validation',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'UN Comtrade rejects the availability query dimensions.',
      recovery: 'Check reporter, classification, trade type, frequency and period before retrying.',
      thrownBy: 'service',
    },
    {
      reason: 'invalid_upstream_response',
      code: JsonRpcErrorCode.SerializationError,
      when: 'UN Comtrade returns malformed availability data.',
      recovery: 'Retry later when UN Comtrade returns valid availability data.',
      retryable: false,
      thrownBy: 'service',
    },
  ],

  input: z
    .object({
      limit: z
        .number()
        .int()
        .positive()
        .default(50)
        .describe('Maximum datasets returned per page; defaults to 50.'),
      offset: z
        .number()
        .int()
        .nonnegative()
        .default(0)
        .describe('Number of matching datasets to skip; use nextOffset to continue.'),
      reporter_code: reporterCodeSchema(
        z.array(m49Schema).min(1).describe('Reporter codes to query together.'),
      )
        .optional()
        .describe(
          'M49 reporter code or nonempty array of codes to check in one call. Omit to browse availability across all reporters; codes from an array with no matching datasets are listed in reportersWithoutRecords.',
        ),
      period: expandedSelector(
        periodSchema
          .optional()
          .describe('One YYYY or YYYYMM period. Omit for all periods at the selected frequency.'),
        z
          .union([
            periodSchema.describe('One year or month.'),
            z.array(periodSchema).min(1).describe('Years or months at one frequency.'),
          ])
          .optional()
          .describe(
            'One period or a nonempty list, all YYYY or all YYYYMM. Omit for all periods at the selected frequency.',
          ),
      ),
      freq: frequencySchema
        .optional()
        .describe(
          'Frequency: A=annual YYYY, M=monthly YYYYMM (01–12). Omit to infer it from period, or annual when period is omitted too; an explicit value must match period.',
        ),
      type_code: z
        .string()
        .trim()
        .toUpperCase()
        .pipe(z.enum(['C', 'S']))
        .default('C')
        .describe('Trade type: C=commodities (goods), S=services.'),
      classification: z
        .string()
        .trim()
        .toUpperCase()
        .regex(
          /^(?:[A-Z][A-Z0-9]*)?$/,
          'Use a classification identifier containing letters and digits, such as HS, B4, B5, or EB10.',
        )
        .optional()
        .describe(
          'Omitted or blank selects as-reported HS for goods or EB for services. SS lists all published SITC editions (S1–S4), including conversions. Specify EB10 or EB02 for that services series.',
        ),
      include_reporting_basis: z
        .boolean()
        .default(false)
        .describe(
          'When true, also fetch each served dataset’s reporting basis (trade system, valuation, partner attribution, publication history) from UN Comtrade metadata.',
        ),
    })
    .refine(periodsMatchFrequency, {
      path: ['period'],
      message:
        'Use a YYYY period for annual or YYYYMM for monthly frequency, matching any explicit freq.',
    }),

  output: z.object({
    datasets: z
      .array(
        z
          .object({
            reporterCode: z.number().describe('M49 reporter code.'),
            reporterDesc: z.string().describe('Reporter country name.'),
            period: z.string().describe('Period (YYYY or YYYYMM).'),
            freqCode: z.string().describe('Frequency: A or M.'),
            classificationCode: z.string().describe('Classification code.'),
            isOriginalClassification: z
              .boolean()
              .optional()
              .describe(
                'True for the original reporting classification, false for a converted dataset.',
              ),
            typeCode: z.string().describe('Trade type: C or S.'),
            totalRecords: z
              .number()
              .optional()
              .describe('Number of records available in this dataset.'),
            firstReleased: z
              .string()
              .optional()
              .describe('First release timestamp supplied by UN Comtrade.'),
            lastReleased: z
              .string()
              .optional()
              .describe('Latest release or revision timestamp supplied by UN Comtrade.'),
            reportingBasis: ReportingBasisSchema.optional().describe(
              'Reporting basis metadata (trade system, valuation, partner attribution, publication history) when include_reporting_basis=true and matched.',
            ),
          })
          .describe('A single data availability record.'),
      )
      .describe('Available datasets matching the query.'),
    totalDatasets: z.number().describe('Total number of available dataset records.'),
    truncated: z
      .boolean()
      .describe('Whether this page contains only part of the matching dataset list.'),
    offset: z.number().describe('Number of matching datasets skipped for this page.'),
    shown: z.number().describe('Number of datasets returned on this page.'),
    nextOffset: z
      .number()
      .optional()
      .describe('Offset for the next page; absent when no rows remain.'),
  }),

  enrichment: {
    periodGaps: z
      .array(
        z
          .object({
            ...periodReporterFields,
            reporterCode: z.number().describe('Requested M49 reporter code.'),
            period: z.string().describe('Requested period without a matching dataset.'),
          })
          .describe('One missing reporter and period.'),
      )
      .optional()
      .describe(
        'Missing periods from an explicit list for selected reporters with other matching datasets, before paging.',
      ),
    reportersWithoutRecords: z
      .array(reporterWithoutRecordsItemSchema)
      .optional()
      .describe(
        'Codes from a reporter_code array with no matching availability records in the full upstream response, before limit/offset paging.',
      ),
    notice: z
      .string()
      .optional()
      .describe(
        'Recovery hint when no records match, the offset is past the end, or reporting-basis metadata could not be loaded.',
      ),
  },

  enrichmentTrailer: {
    periodGaps: {
      render: (gaps) => {
        if (!gaps?.length) return '';
        const summary = `**Missing periods by reporter:** ${gaps.map((gap) => `${gap.reporterCode} (${gap.period})`).join(', ')}.`;
        return [summary, ...gaps.map((gap) => gap.counterpartNotice)].filter(Boolean).join(' ');
      },
    },
    reportersWithoutRecords: { render: renderReportersWithoutRecords },
  },

  async handler(input, ctx) {
    ctx.log.info('comtrade_get_data_availability', {
      reporter: input.reporter_code,
      period: input.period,
      includeReportingBasis: input.include_reporting_basis,
    });

    const svc = getComtradeMetaService();
    const deadlineAt = Date.now() + DEFAULT_META_DEADLINE_MS;
    const freqCode = resolveFrequency(input);
    const classificationCode = resolveAvailabilityClassification(
      input.type_code,
      input.classification,
    );
    const reporters = Array.isArray(input.reporter_code)
      ? [...new Set(input.reporter_code)]
      : input.reporter_code;
    const period = Array.isArray(input.period) ? [...new Set(input.period)] : input.period;
    if (Array.isArray(period)) observeExpandedSelectors(ctx, 'comtrade_get_data_availability');

    const records = await svc.getDataAvailability(
      {
        freqCode,
        typeCode: input.type_code,
        classificationCode,
        ...(reporters !== undefined && { reporterCode: reporters }),
        ...(period && { period }),
      },
      ctx.signal,
      deadlineAt,
    );
    ctx.signal.throwIfAborted();

    const periods = typeof period === 'string' ? [period] : period;
    if (Array.isArray(period) && reporters !== undefined) {
      const published = Map.groupBy(records, (row) => row.reporterCode);
      const reference = getComtradeReferenceService();
      const periodGaps = (Array.isArray(reporters) ? reporters : [reporters]).flatMap(
        (reporterCode) => {
          const rows = published.get(reporterCode);
          if (!rows) return [];
          const answered = new Set(rows.map((row) => row.period));
          return period
            .filter((value) => !answered.has(value))
            .map((period) => ({
              reporterCode,
              period,
              ...periodCounterparts(reference, period, reporterCode, undefined, input.type_code),
            }));
        },
      );
      if (periodGaps.length) ctx.enrich({ periodGaps });
    }
    if (Array.isArray(reporters)) {
      const answered = new Set(records.map((record) => record.reporterCode));
      const reference = getComtradeReferenceService();
      const reportersWithoutRecords: ReporterWithoutRecords[] = reporters
        .filter((code) => !answered.has(code))
        .map((reporterCode) => {
          const status = reference.getReporterStatus(reporterCode, periods);
          const includeSuggestion =
            status.referenceStatus !== 'unknown' &&
            status.suggestedReporterCode !== undefined &&
            !(input.type_code === 'S' && status.suggestionBasis === 'published_under');
          return {
            reporterCode,
            referenceStatus: status.referenceStatus,
            ...(status.referenceStatus !== 'unknown' && { name: status.name }),
            ...(includeSuggestion && { suggestedReporterCode: status.suggestedReporterCode }),
          };
        });
      if (reportersWithoutRecords.length > 0) ctx.enrich({ reportersWithoutRecords });
    }

    const notices: string[] = [];
    if (records.length === 0) {
      const counterpart =
        typeof reporters === 'number'
          ? reporterCounterpartNotice(
              reporters,
              getComtradeReferenceService().getReporterStatus(reporters, periods),
              input.type_code,
              periods,
            )
          : undefined;
      const reporterLabel =
        reporters === undefined
          ? undefined
          : Array.isArray(reporters)
            ? `${reporters.length === 1 ? 'reporter' : 'reporters'} ${reporters.join(', ')}`
            : `reporter ${reporters}`;
      notices.push(
        `No data availability records found for ${[
          ...(reporterLabel !== undefined ? [reporterLabel] : []),
          ...(periods
            ? [`${periods.length === 1 ? 'period' : 'periods'} ${periods.join(', ')}`]
            : []),
          `classification ${classificationCode}`,
        ].join(', ')}. ${counterpart ?? 'Try a different reporter, period, or classification.'}`,
      );
    } else if (input.offset >= records.length) {
      notices.push(
        `This offset is past the end of the matching datasets. The largest offset that returns a row is ${records.length - 1}.`,
      );
    }

    const ordered = records.toSorted(
      (a, b) =>
        a.reporterCode - b.reporterCode ||
        b.period.localeCompare(a.period) ||
        a.classificationCode.localeCompare(b.classificationCode) ||
        a.typeCode.localeCompare(b.typeCode) ||
        a.freqCode.localeCompare(b.freqCode),
    );
    const page = ordered.slice(input.offset, input.offset + input.limit);
    const nextOffset = input.offset + page.length;

    const basisByIndex = new Map<number, ReportingBasis>();
    if (input.include_reporting_basis && page.length > 0) {
      const pageReporters = [...new Set(page.map((row) => row.reporterCode))];
      const pagePeriods = [...new Set(page.map((row) => row.period).filter(Boolean))];
      const primaryMetaClass = input.type_code === 'S' ? 'EB' : 'HS';
      try {
        const primaryEntries = await svc.getMetadata(
          {
            typeCode: input.type_code,
            freqCode,
            classificationCode: primaryMetaClass,
            reporterCode: pageReporters,
            period: pagePeriods,
          },
          ctx.signal,
          deadlineAt,
        );
        ctx.signal.throwIfAborted();
        const primaryIndex = indexMetadata(primaryEntries);
        const unmatched: Array<{ index: number; row: DataAvailabilityRecord }> = [];

        for (const [index, row] of page.entries()) {
          const match = matchMetadataEntry(
            row,
            primaryIndex.byDatasetCode,
            primaryIndex.byReporterPeriod,
          );
          if (match.matched) {
            if (match.reportingBasis) basisByIndex.set(index, match.reportingBasis);
          } else {
            unmatched.push({ index, row });
          }
        }

        if (
          input.type_code === 'C' &&
          SS_FALLBACK_CLASSIFICATIONS.has(classificationCode) &&
          unmatched.length > 0
        ) {
          const fallbackEntries = await svc.getMetadata(
            {
              typeCode: 'C',
              freqCode,
              classificationCode: 'SS',
              reporterCode: [...new Set(unmatched.map(({ row }) => row.reporterCode))],
              period: [...new Set(unmatched.map(({ row }) => row.period).filter(Boolean))],
            },
            ctx.signal,
            deadlineAt,
          );
          ctx.signal.throwIfAborted();
          const fallbackIndex = indexMetadata(fallbackEntries);
          for (const { index, row } of unmatched) {
            const match = matchMetadataEntry(
              row,
              fallbackIndex.byDatasetCode,
              fallbackIndex.byReporterPeriod,
            );
            if (match.matched && match.reportingBasis) {
              basisByIndex.set(index, match.reportingBasis);
            }
          }
        }
      } catch (error) {
        if (isCallerCancellation(error, ctx.signal)) {
          ctx.signal.throwIfAborted();
          throw error;
        }
        ctx.log.warning('Failed to load reporting basis metadata; returning datasets without it', {
          classification: classificationCode,
          error: error instanceof Error ? error.message : String(error),
        });
        notices.push(
          'Reporting basis metadata could not be loaded from UN Comtrade; affected datasets are returned without reportingBasis.',
        );
      }
    }

    if (input.type_code === 'C' && classificationCode === 'HS') {
      if (reporters === undefined && periods === undefined) {
        notices.push(
          'This index covers HS. Use classification "SS" to browse all published SITC editions.',
        );
      } else {
        const { notice } = await checkSitcCoverage({
          hsRows: records,
          freqCode,
          deadlineAt,
          signal: ctx.signal,
          periods,
          reporters: typeof reporters === 'number' ? [reporters] : reporters,
        });
        if (notice) notices.push(notice);
      }
    }
    if (notices.length > 0) ctx.enrich.notice(notices.join(' '));

    return {
      datasets: page.map((r, index) => {
        const reportingBasis = basisByIndex.get(index);
        return {
          reporterCode: r.reporterCode,
          reporterDesc: r.reporterDesc,
          period: r.period,
          freqCode: r.freqCode,
          classificationCode: r.classificationCode,
          ...(r.isOriginalClassification != null && {
            isOriginalClassification: r.isOriginalClassification,
          }),
          typeCode: r.typeCode,
          ...(r.totalRecords != null && { totalRecords: r.totalRecords }),
          ...(r.firstReleased && { firstReleased: r.firstReleased }),
          ...(r.lastReleased && { lastReleased: r.lastReleased }),
          ...(reportingBasis !== undefined && { reportingBasis }),
        };
      }),
      totalDatasets: records.length,
      truncated: page.length < records.length,
      offset: input.offset,
      shown: page.length,
      ...(nextOffset < records.length && { nextOffset }),
    };
  },

  format: (result) => {
    const lines = [
      `## Data Availability`,
      `**Datasets Found:** ${result.totalDatasets}`,
      `**Partial page:** ${result.truncated}`,
      `**Offset:** ${result.offset}`,
      `**Shown:** ${result.shown}`,
    ];
    if (result.nextOffset !== undefined) {
      lines.push(`Continue with offset=${result.nextOffset}, keeping the same filters and limit.`);
    }
    for (const d of result.datasets) {
      lines.push(
        `\n**${d.reporterDesc}** (${d.reporterCode}) | ${d.period} | ${d.classificationCode} | freq:${d.freqCode} | typeCode:${d.typeCode}`,
      );
      if (d.isOriginalClassification !== undefined) {
        lines.push(`  isOriginalClassification: ${d.isOriginalClassification}`);
      }
      if (d.totalRecords != null)
        lines.push(`  Records: ${tradeNumberFormat.format(d.totalRecords)}`);
      if (d.firstReleased) lines.push(`  First Released: ${d.firstReleased}`);
      if (d.lastReleased) lines.push(`  Last Released: ${d.lastReleased}`);
      if (d.reportingBasis) {
        const rb = d.reportingBasis;
        if (rb.tradeSystem) lines.push(`  Trade System: ${rb.tradeSystem}`);
        if (rb.importValuation) lines.push(`  Import Valuation: ${rb.importValuation}`);
        if (rb.exportValuation) lines.push(`  Export Valuation: ${rb.exportValuation}`);
        if (rb.importPartnerAttribution)
          lines.push(`  Import Partner Attribution: ${rb.importPartnerAttribution}`);
        if (rb.exportPartnerAttribution)
          lines.push(`  Export Partner Attribution: ${rb.exportPartnerAttribution}`);
        if (rb.publications?.length) {
          lines.push('  Publications:');
          for (const pub of rb.publications) {
            lines.push(pub.note ? `  - ${pub.date}: ${pub.note}` : `  - ${pub.date}`);
          }
        }
      }
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
