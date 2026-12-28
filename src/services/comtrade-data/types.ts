/**
 * @fileoverview Domain types for the Comtrade trade data service.
 * @module services/comtrade-data/types
 */

/** Parameters for a trade data query. */
export interface TradeDataParams {
  /** Aggregation level for HS (2, 4, or 6). */
  aggrLevel?: number;
  /** Limit balance previews to the first partner and commodity dimensions. */
  breakdownMode?: 'classic';
  /** Goods or services classification code (HS, SITC, BEC, or EBOPS). */
  classificationCode?: string;
  /** Commodity codes or AG selectors, comma-separated. TOTAL = sum all commodities. */
  cmdCode?: string;
  /** Validated UN Comtrade flow codes, comma-separated. */
  flowCode: string;
  /** A=annual, M=monthly. */
  freqCode?: 'A' | 'M';
  /** Optional authenticated retrieval bound; upstream/subscription limits apply. */
  maxRecords?: number;
  /** Partner code; omit for all partners; 0 = World aggregate. */
  partnerCode?: number | number[];
  /** Periods as YYYY (annual) or YYYYMM (monthly), joined as CSV. */
  period: string;
  /** M49 reporter code. */
  reporterCode?: number | number[];
  /** Type: C=commodities, S=services. */
  typeCode?: 'C' | 'S';
}

/** Why a requested period was not served, in precedence order when one period fails more than once. */
export type TradePeriodFailureReason =
  'rate_limited' | 'upstream_unavailable' | 'deadline_exceeded';

/** A requested period whose request failed transiently; the call still returns the periods that completed. */
export interface TradePeriodFailure {
  period: string;
  /**
   * `rate_limited`: UN Comtrade answered 429 through every retry, or the budget ran out after
   * its last answer was a 429. `upstream_unavailable`: UN Comtrade answered a 5xx other than 501
   * (504 included), or could not be reached, through every retry. `deadline_exceeded`: the period
   * could not start (no preview slot opened in time) or finish within the call's time budget.
   */
  reason: TradePeriodFailureReason;
  /** Seconds UN Comtrade or the preview queue stated as the wait, when stated. */
  retryAfterSeconds?: number;
  /** HTTP status of UN Comtrade's last answer for an `upstream_unavailable` period; absent when it could not be reached. */
  status?: number;
}

/** A single trade flow record returned by the Comtrade API. */
export interface TradeFlowRecord {
  /** Commodity aggregation level supplied by UN Comtrade. */
  aggrLevel?: number;
  /** Alternate quantity in its own unit; absent when not reported (0 with unit code -1). */
  altQty?: number;
  /** Alternate unit metadata; omitted when the quantity is missing and the code is -1. */
  altQtyUnitAbbr?: string;
  altQtyUnitCode?: number;
  /** CIF value in USD; absent when not reported (0 beside a positive trade value). */
  cifvalue?: number;
  /** Actual classification edition supplied on the upstream row. */
  classificationCode?: string;
  /** HS, SITC, BEC, or EBOPS commodity/category code or "TOTAL". */
  cmdCode: string;
  /** Commodity description (joined from reference cache). */
  cmdDesc: string;
  /** Trade flow code. */
  flowCode: string;
  /** FOB value in USD; absent when not reported (0 beside a positive trade value). */
  fobvalue?: number;
  /** Gross weight in kg; absent when not reported (0 beside a positive trade value). */
  grossWgt?: number;
  /** Whether UN Comtrade summed this row from more detailed records, absent when not supplied. */
  isAggregate?: boolean;
  isNetWgtEstimated?: boolean;
  /** Whether the row is in the scheme the reporter originally used (false: converted by UN Comtrade). */
  isOriginalClassification?: boolean;
  /** Upstream estimation flags, absent when not supplied. */
  isQtyEstimated?: boolean;
  /** UN Comtrade's isReported flag. false does not mean estimated: with isAggregate: true it is a sum of more detailed records; false with isAggregate: false also occurs (mostly in older data) and UN Comtrade does not say why. isQtyEstimated and isNetWgtEstimated mark estimates. */
  isReported?: boolean;
  /** Net weight in kg; absent when not reported (0 beside a positive trade value). */
  netWgt?: number;
  /** M49 partner code. */
  partnerCode: number;
  /** Partner name (joined from reference cache). */
  partnerDesc: string;
  /** Period (YYYY or YYYYMM). */
  period: string;
  /** Primary value in USD. Exports use FOB. Imports use CIF when available, otherwise FOB. */
  primaryValue?: number;
  /** Quantity in commodity-specific units; absent when not reported (0 with unit code -1). */
  qty?: number;
  qtyUnitAbbr?: string;
  /** Quantity unit identity; omitted when the quantity is missing and the code is -1. */
  qtyUnitCode?: number;
  /** M49 reporter code. */
  reporterCode: number;
  /** Reporter name (joined from reference cache). */
  reporterDesc: string;
}
