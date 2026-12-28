/**
 * @fileoverview Domain types for the Comtrade metadata/availability service.
 * @module services/comtrade-meta/types
 */

import { z } from '@cyanheads/mcp-ts-core';

/** A single publication or revision note for a dataset's reporting basis. */
export interface ReportingBasisPublication {
  /** Publication date (YYYY-MM-DD), as supplied by UN Comtrade. */
  date: string;
  /** Publication or revision note, omitted when blank or N/A. */
  note?: string;
}

/** Normalized reporting basis extracted from UN Comtrade getMetadata notes. */
export interface ReportingBasis {
  /** Export partner attribution rule (for example Last Known Destination). */
  exportPartnerAttribution?: string;
  /** Export valuation basis (for example FOB or CIF/FOB). */
  exportValuation?: string;
  /** Import partner attribution rule (for example Origin or Consignment). */
  importPartnerAttribution?: string;
  /** Import valuation basis (for example CIF or CIF/FOB). */
  importValuation?: string;
  /** Chronological publication and revision entries. */
  publications?: ReportingBasisPublication[];
  /** Trade system (for example General or Special). */
  tradeSystem?: string;
}

/** A data availability record from the Comtrade getDA endpoint. */
export interface DataAvailabilityRecord {
  /** Classification code (HS, H0–H6, EB10, etc.). */
  classificationCode: string;
  /** Exact 17-digit UN Comtrade dataset identifier preserved as a string. */
  datasetCode?: string;
  /** First release timestamp, as supplied by UN Comtrade. */
  firstReleased?: string;
  /** Frequency code: A=annual, M=monthly. */
  freqCode: string;
  /** Whether UN Comtrade lists the dataset in the classification originally reported. */
  isOriginalClassification?: boolean;
  /** Latest release or revision timestamp, as supplied by UN Comtrade. */
  lastReleased?: string;
  /** Period (YYYY or YYYYMM). */
  period: string;
  /** M49 reporter code. */
  reporterCode: number;
  /** Reporter name. */
  reporterDesc: string;
  /** Number of records available. */
  totalRecords?: number;
  /** Trade type: C=commodities, S=services. */
  typeCode: string;
}

/** A dataset metadata entry normalized from UN Comtrade public/v1/getMetadata. */
export interface DatasetMetadataRecord {
  /** Exact 17-digit UN Comtrade dataset identifier preserved as a string. */
  datasetCode?: string;
  /** Frequency code: A=annual, M=monthly. */
  freqCode: string;
  /** Period (YYYY or YYYYMM). */
  period?: string;
  /** M49 reporter code. */
  reporterCode?: number;
  /** Normalized reporting basis; omitted when all fields and publications are blank or N/A. */
  reportingBasis?: ReportingBasis;
  /** Trade type: C=commodities, S=services. */
  typeCode: string;
}

/** Validate the availability envelope while retaining upstream sparsity. */
export const rawAvailabilitySchema = z.object({
  data: z.array(
    z.object({
      classificationCode: z.string().nullish(),
      datasetCode: z.union([z.string(), z.number()]).nullish(),
      firstReleased: z.string().nullish(),
      freqCode: z.string().nullish(),
      isOriginalClassification: z.boolean().nullish(),
      lastReleased: z.string().nullish(),
      period: z.union([z.string(), z.number()]).nullish(),
      reporterCode: z.number().nullish(),
      reporterDesc: z.string().nullish(),
      totalRecords: z.number().nullish(),
      typeCode: z.string().nullish(),
    }),
  ),
});

/** Validate the getMetadata envelope while retaining upstream sparsity. */
export const rawMetadataSchema = z.object({
  data: z.array(
    z.object({
      datasetCode: z.union([z.string(), z.number()]).nullish(),
      freqCode: z.string().nullish(),
      notes: z
        .array(
          z.object({
            exportPartnerCountry: z.string().nullish(),
            exportValuation: z.string().nullish(),
            importPartnerCountry: z.string().nullish(),
            importValuation: z.string().nullish(),
            publicationDate: z.string().nullish(),
            publicationDateShort: z.string().nullish(),
            publicationNote: z.string().nullish(),
            tradeSystem: z.string().nullish(),
          }),
        )
        .nullish(),
      period: z.union([z.string(), z.number()]).nullish(),
      reporterCode: z.number().nullish(),
      typeCode: z.string().nullish(),
    }),
  ),
});
