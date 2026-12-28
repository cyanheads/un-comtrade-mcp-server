/**
 * @fileoverview Comtrade metadata/availability service. Wraps the public/v1/getDA and
 * public/v1/getMetadata endpoints to check published dataset coverage and reporting basis.
 * @module services/comtrade-meta/comtrade-meta-service
 */

import type { z } from '@cyanheads/mcp-ts-core';
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode, McpError, timeout } from '@cyanheads/mcp-ts-core/errors';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { fetchWithTimeout, requestContextService, withRetry } from '@cyanheads/mcp-ts-core/utils';
import { getServerConfig } from '@/config/server-config.js';
import { upstreamValidationError } from '@/services/comtrade-data/upstream-validation-error.js';
import { getComtradeReferenceService } from '@/services/comtrade-reference/comtrade-reference-service.js';
import { RANKED_GOODS_CLASSIFICATIONS } from '@/services/comtrade-reference/types.js';
import {
  type DataAvailabilityRecord,
  type DatasetMetadataRecord,
  type ReportingBasis,
  type ReportingBasisPublication,
  rawAvailabilitySchema,
  rawMetadataSchema,
} from './types.js';

const FETCH_TIMEOUT_MS = 30_000;

/** Edition-specific SITC availability endpoints. */
export const SITC_EDITIONS: ReadonlySet<string> = new Set(
  RANKED_GOODS_CLASSIFICATIONS.filter((code) => code.startsWith('S') && code !== 'SS'),
);

/** Default total wall-clock budget for metadata/availability calls, under MCP clients' 60 s timeout. */
export const DEFAULT_META_DEADLINE_MS = 52_000;

export interface DataAvailabilityParams {
  classificationCode?: string;
  freqCode?: 'A' | 'M';
  period?: string | string[];
  reporterCode?: number | number[];
  typeCode?: 'C' | 'S';
}

export type MetadataParams = DataAvailabilityParams;

interface JsonReviverContext {
  source?: string;
}

/**
 * Parse Comtrade getDA/getMetadata JSON while keeping 17-digit integer `datasetCode` values
 * (> Number.MAX_SAFE_INTEGER) as exact strings via ES2025 `JSON.parse` source text access.
 */
function parseComtradeMetaJson(text: string): unknown {
  return JSON.parse(text, ((key: string, value: unknown, context?: JsonReviverContext) =>
    key === 'datasetCode' && typeof value === 'number' && context?.source !== undefined
      ? context.source
      : value) as Parameters<typeof JSON.parse>[1]);
}

function serializeReporters(reporterCode: number | number[] | undefined): string | undefined {
  if (reporterCode === undefined) return undefined;
  if (!Array.isArray(reporterCode)) return String(reporterCode);
  const unique = [...new Set(reporterCode)];
  return unique.length > 0 ? unique.join(',') : undefined;
}

function serializePeriods(period: string | string[] | undefined): string | undefined {
  if (period === undefined) return undefined;
  if (!Array.isArray(period)) return period || undefined;
  const unique = [...new Set(period.filter(Boolean))];
  return unique.length > 0 ? unique.join(',') : undefined;
}

/** A filter identifies a sparse row only when it selected exactly one distinct value. */
function soleSelector<T extends string | number>(value: T | T[] | undefined): T | undefined {
  if (!Array.isArray(value)) return value;
  return new Set(value).size === 1 ? value[0] : undefined;
}

function normalizeDatasetCode(value: string | number | null | undefined): string | undefined {
  if (value == null) return undefined;
  const text = String(value).trim();
  return text === '' ? undefined : text;
}

function cleanMetadataText(value: string | null | undefined): string | undefined {
  if (value == null) return undefined;
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.toUpperCase() === 'N/A') return undefined;
  return trimmed;
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

type RawMetadataNote = NonNullable<
  z.output<typeof rawMetadataSchema>['data'][number]['notes']
>[number];

function buildReportingBasis(
  notes: readonly RawMetadataNote[] | null | undefined,
): ReportingBasis | undefined {
  if (!notes || notes.length === 0) return undefined;
  const sorted = notes.toSorted((a, b) => {
    const keyA = a.publicationDate?.trim() || a.publicationDateShort?.trim() || '';
    const keyB = b.publicationDate?.trim() || b.publicationDateShort?.trim() || '';
    return compareAscii(keyA, keyB);
  });
  const newest = sorted.at(-1);
  if (!newest) return undefined;

  const tradeSystem = cleanMetadataText(newest.tradeSystem);
  const importValuation = cleanMetadataText(newest.importValuation);
  const exportValuation = cleanMetadataText(newest.exportValuation);
  const importPartnerAttribution = cleanMetadataText(newest.importPartnerCountry);
  const exportPartnerAttribution = cleanMetadataText(newest.exportPartnerCountry);

  const publications: ReportingBasisPublication[] = [];
  for (const entry of sorted) {
    const date =
      cleanMetadataText(entry.publicationDateShort) ??
      cleanMetadataText(entry.publicationDate)?.slice(0, 10);
    if (!date) continue;
    const note = cleanMetadataText(entry.publicationNote);
    publications.push({
      date,
      ...(note !== undefined && { note }),
    });
  }

  const basis: ReportingBasis = {
    ...(tradeSystem !== undefined && { tradeSystem }),
    ...(importValuation !== undefined && { importValuation }),
    ...(exportValuation !== undefined && { exportValuation }),
    ...(importPartnerAttribution !== undefined && { importPartnerAttribution }),
    ...(exportPartnerAttribution !== undefined && { exportPartnerAttribution }),
    ...(publications.length > 0 && { publications }),
  };

  return Object.keys(basis).length > 0 ? basis : undefined;
}

/** Use the requested series or the as-reported availability series for the trade type. */
export function resolveAvailabilityClassification(
  typeCode: NonNullable<DataAvailabilityParams['typeCode']>,
  classificationCode?: string,
): string {
  return classificationCode?.trim() || (typeCode === 'S' ? 'EB' : 'HS');
}

/** Queries data availability and dataset reporting-basis metadata from the Comtrade API. */
export class ComtradeMetaService {
  // biome-ignore lint/complexity/noUselessConstructor: params reserved for future use
  constructor(_config: AppConfig, _storage: StorageService) {}

  private async fetchMetaText(
    url: string,
    operation: string,
    signal?: AbortSignal,
    deadlineAt?: number,
  ): Promise<string> {
    signal?.throwIfAborted();
    let deadlineMs = DEFAULT_META_DEADLINE_MS;
    if (deadlineAt !== undefined) {
      const remaining = deadlineAt - Date.now();
      if (remaining <= 1) {
        throw timeout(`${operation} did not start before the call deadline.`, {
          reason: 'retry_deadline_exceeded',
        });
      }
      deadlineMs = remaining;
    }

    const serverConfig = getServerConfig();
    return await withRetry(
      async ({ signal: attemptSignal, remainingMs }) => {
        const headers: Record<string, string> = serverConfig.subscriptionKey
          ? { 'Ocp-Apim-Subscription-Key': serverConfig.subscriptionKey }
          : {};
        const fetchCtx = requestContextService.createRequestContext({ operation });
        const fetchOpts = { headers, signal: attemptSignal };
        try {
          const response = await fetchWithTimeout(
            url,
            Math.min(FETCH_TIMEOUT_MS, remainingMs),
            fetchCtx,
            fetchOpts,
          );
          return await response.text();
        } catch (error) {
          throw upstreamValidationError(error);
        }
      },
      {
        operation,
        baseDelayMs: 1500,
        deadlineMs,
        ...(signal && { signal }),
      },
    );
  }

  private async fetchMetaEndpoint<Schema extends z.ZodType>(
    endpointName: 'getDA' | 'getMetadata',
    operation: string,
    label: 'availability' | 'metadata',
    params: DataAvailabilityParams,
    schema: Schema,
    signal?: AbortSignal,
    deadlineAt?: number,
  ): Promise<{
    classCode: string;
    freqCode: 'A' | 'M';
    parsed: z.output<Schema>;
    typeCode: 'C' | 'S';
  }> {
    const baseUrl = getServerConfig().apiBaseUrl;
    const typeCode = params.typeCode ?? 'C';
    const freqCode = params.freqCode ?? 'A';
    const classCode = resolveAvailabilityClassification(typeCode, params.classificationCode);

    const endpoint = `${baseUrl}/public/v1/${endpointName}/${typeCode}/${freqCode}/${classCode}`;
    const queryParams = new URLSearchParams();
    const reporters = serializeReporters(params.reporterCode);
    if (reporters !== undefined) queryParams.set('reporterCode', reporters);
    const periods = serializePeriods(params.period);
    if (periods !== undefined) queryParams.set('period', periods);

    const qs = queryParams.toString();
    const url = qs ? `${endpoint}?${qs}` : endpoint;
    const text = await this.fetchMetaText(url, operation, signal, deadlineAt);

    try {
      return {
        typeCode,
        freqCode,
        classCode,
        parsed: schema.parse(parseComtradeMetaJson(text)),
      };
    } catch (cause) {
      throw new McpError(
        JsonRpcErrorCode.SerializationError,
        `UN Comtrade returned an invalid ${label} response. Retry later or query a different reporter and period.`,
        { reason: 'invalid_upstream_response' },
        { cause },
      );
    }
  }

  /** Check data availability for one or more reporters, optionally bounded by `deadlineAt`. */
  async getDataAvailability(
    params: DataAvailabilityParams,
    signal?: AbortSignal,
    deadlineAt = Date.now() + DEFAULT_META_DEADLINE_MS,
  ): Promise<DataAvailabilityRecord[]> {
    const sitc = params.typeCode !== 'S' && params.classificationCode?.trim() === 'SS';
    // SS mixes classification families for selected reporters and misses entire editions globally.
    if (sitc && serializeReporters(params.reporterCode) === undefined) {
      const siblings = new AbortController();
      const combined = signal ? AbortSignal.any([signal, siblings.signal]) : siblings.signal;
      try {
        const batches = await Promise.all(
          Array.from(SITC_EDITIONS, async (classificationCode) => {
            const rows = await this.fetchAvailability(
              { ...params, classificationCode },
              combined,
              deadlineAt,
            );
            return rows.filter((row) => row.classificationCode === classificationCode);
          }),
        );
        combined.throwIfAborted();
        return batches.flat();
      } finally {
        siblings.abort();
      }
    }
    const rows = await this.fetchAvailability(params, signal, deadlineAt);
    return sitc ? rows.filter((row) => SITC_EDITIONS.has(row.classificationCode)) : rows;
  }

  private async fetchAvailability(
    params: DataAvailabilityParams,
    signal: AbortSignal | undefined,
    deadlineAt: number,
  ): Promise<DataAvailabilityRecord[]> {
    const {
      typeCode,
      freqCode,
      classCode,
      parsed: raw,
    } = await this.fetchMetaEndpoint(
      'getDA',
      'ComtradeMetaService.getDataAvailability',
      'availability',
      params,
      rawAvailabilitySchema,
      signal,
      deadlineAt,
    );
    const ref = getComtradeReferenceService();
    const requestedReporter = soleSelector(params.reporterCode);
    const requestedPeriod = soleSelector(params.period);

    return raw.data.map((row) => {
      const reporterCode = row.reporterCode ?? requestedReporter;
      const period = String(row.period ?? '').trim() || requestedPeriod;
      const classificationCode = row.classificationCode?.trim() || classCode;
      if (
        reporterCode === undefined ||
        !period ||
        (typeCode === 'C' && classCode === 'SS' && classificationCode === 'SS')
      ) {
        throw new McpError(
          JsonRpcErrorCode.SerializationError,
          'UN Comtrade returned an availability record without a unique reporter, period or edition. Retry with a single reporter, period and classification.',
          { reason: 'invalid_upstream_response' },
        );
      }
      const reporterEntry = ref.getCountryByCode(reporterCode);
      const datasetCode = normalizeDatasetCode(row.datasetCode);
      return {
        ...(datasetCode !== undefined && { datasetCode }),
        reporterCode,
        reporterDesc: row.reporterDesc || reporterEntry?.name || String(reporterCode),
        period,
        freqCode: row.freqCode ?? freqCode,
        classificationCode,
        ...(row.isOriginalClassification != null && {
          isOriginalClassification: row.isOriginalClassification,
        }),
        typeCode: row.typeCode ?? typeCode,
        ...(row.totalRecords != null && { totalRecords: row.totalRecords }),
        ...(row.firstReleased && { firstReleased: row.firstReleased }),
        ...(row.lastReleased && { lastReleased: row.lastReleased }),
      };
    });
  }

  /** Fetch dataset reporting-basis metadata from UN Comtrade public/v1/getMetadata. */
  async getMetadata(
    params: MetadataParams,
    signal?: AbortSignal,
    deadlineAt?: number,
  ): Promise<DatasetMetadataRecord[]> {
    const {
      typeCode,
      freqCode,
      parsed: raw,
    } = await this.fetchMetaEndpoint(
      'getMetadata',
      'ComtradeMetaService.getMetadata',
      'metadata',
      params,
      rawMetadataSchema,
      signal,
      deadlineAt,
    );

    const requestedReporter = soleSelector(params.reporterCode);
    const requestedPeriod = soleSelector(params.period);
    return raw.data.map((entry) => {
      const datasetCode = normalizeDatasetCode(entry.datasetCode);
      const reportingBasis = buildReportingBasis(entry.notes);
      const reporterCode = entry.reporterCode ?? requestedReporter;
      const period = String(entry.period ?? '').trim() || requestedPeriod;
      return {
        ...(datasetCode !== undefined && { datasetCode }),
        ...(reporterCode !== undefined && { reporterCode }),
        ...(period && { period }),
        freqCode: entry.freqCode ?? freqCode,
        typeCode: entry.typeCode ?? typeCode,
        ...(reportingBasis !== undefined && { reportingBasis }),
      };
    });
  }
}

let _service: ComtradeMetaService | undefined;

/** Initialize the meta service. Call once from createApp() setup(). */
export function initComtradeMetaService(config: AppConfig, storage: StorageService): void {
  _service = new ComtradeMetaService(config, storage);
}

/** Access the initialized meta service. Throws if not initialized. */
export function getComtradeMetaService(): ComtradeMetaService {
  if (!_service) {
    throw new Error(
      'ComtradeMetaService not initialized — call initComtradeMetaService() in setup()',
    );
  }
  return _service;
}
