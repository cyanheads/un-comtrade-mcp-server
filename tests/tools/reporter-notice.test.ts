/**
 * @fileoverview Wording of the counterpart sentences the trade tools end an empty result with.
 * @module tests/tools/reporter-notice.test
 */

import { describe, expect, it } from 'vitest';
import {
  counterpartNotices,
  mixedPartnerBreakdownNotice,
  partnerCounterpartNotice,
  reporterCounterpartNotice,
} from '@/mcp-server/tools/reporter-notice.js';
import type { ReporterStatus } from '@/services/comtrade-reference/types.js';

/** A partner-only status naming the reporter-valid entry with the same ISO-3 identity. */
function iso3(
  name: string,
  suggestedReporterCode: number,
  suggestedReporterName: string,
): ReporterStatus {
  return {
    referenceStatus: 'partner_only',
    name,
    suggestedReporterCode,
    suggestionBasis: 'iso3',
    suggestedReporterName,
  };
}

/** A reporter-valid status naming an ISO-3 sibling for an out-of-period or expired code. */
function reporterIso3(
  name: string,
  suggestedReporterCode: number,
  suggestedReporterName: string,
): ReporterStatus {
  return {
    referenceStatus: 'reporter',
    name,
    suggestedReporterCode,
    suggestionBasis: 'iso3',
    suggestedReporterName,
  };
}

const TAIWAN: ReporterStatus = {
  referenceStatus: 'partner_only',
  name: 'Taiwan, Province of China',
  suggestedReporterCode: 490,
  suggestionBasis: 'published_under',
  suggestedReporterName: 'Other Asia, nes',
};

const NO_COUNTERPART =
  'is a partner-only code in UN Comtrade reference data and has no reporter-valid counterpart. Find a reporter with comtrade_lookup_countries using role "reporter".';

describe('counterpart notices', () => {
  it.each([
    { selected: undefined, returned: [0, 156], warned: true },
    { selected: undefined, returned: [0], warned: false },
    { selected: undefined, returned: [156], warned: false },
    { selected: undefined, returned: [], warned: false },
    { selected: 0, returned: [0, 156], warned: false },
    { selected: 156, returned: [0, 156], warned: false },
  ])('warns only on mixed breakdowns ($selected, $returned)', ({ selected, returned, warned }) => {
    const notice = mixedPartnerBreakdownNotice(
      selected,
      returned.map((partnerCode) => ({ partnerCode })),
    );
    expect(notice !== undefined).toBe(warned);
  });

  // Names are the 2026-11-11 catalog's, trimmed as the reference index trims them.
  it.each<[number, ReporterStatus, string | undefined, string | undefined]>([
    [
      158,
      TAIWAN,
      'Reporter 158 (Taiwan, Province of China) is a partner-only code in UN Comtrade reference data; UN Comtrade publishes its trade under reporter 490 (Other Asia, nes). Retry with reporter_code 490.',
      'UN Comtrade publishes the trade of partner 158 (Taiwan, Province of China) under 490 (Other Asia, nes). Retry with partner_code 490.',
    ],
    [
      250,
      iso3('Metropolitan France', 251, 'France'),
      'Reporter 250 (Metropolitan France) is a partner-only code in UN Comtrade reference data; reporter 251 (France) shares its ISO-3 identity. Retry with reporter_code 251.',
      'Partner 250 (Metropolitan France) shares its ISO-3 identity with 251 (France). Retry with partner_code 251.',
    ],
    [
      578,
      iso3('Norway, excluding Svalbard and Jan Mayen', 579, 'Norway'),
      'Reporter 578 (Norway, excluding Svalbard and Jan Mayen) is a partner-only code in UN Comtrade reference data; reporter 579 (Norway) shares its ISO-3 identity. Retry with reporter_code 579.',
      'Partner 578 (Norway, excluding Svalbard and Jan Mayen) shares its ISO-3 identity with 579 (Norway). Retry with partner_code 579.',
    ],
    [
      756,
      iso3('Switzerland', 757, 'Switzerland'),
      'Reporter 756 (Switzerland) is a partner-only code in UN Comtrade reference data; reporter 757 (Switzerland) shares its ISO-3 identity. Retry with reporter_code 757.',
      'Partner 756 (Switzerland) shares its ISO-3 identity with 757 (Switzerland). Retry with partner_code 757.',
    ],
    [
      840,
      iso3('United States of America', 842, 'USA'),
      'Reporter 840 (United States of America) is a partner-only code in UN Comtrade reference data; reporter 842 (USA) shares its ISO-3 identity. Retry with reporter_code 842.',
      'Partner 840 (United States of America) shares its ISO-3 identity with 842 (USA). Retry with partner_code 842.',
    ],
    [
      356,
      reporterIso3('India (...1974)', 699, 'India'),
      'Reporter 356 (India (...1974)) is an expired code in UN Comtrade reference data; reporter 699 (India) shares its ISO-3 identity. Retry with reporter_code 699.',
      'Partner 356 (India (...1974)) is an expired code in UN Comtrade reference data; 699 (India) shares its ISO-3 identity. Retry with partner_code 699.',
    ],
    [
      0,
      { referenceStatus: 'partner_only', name: 'World' },
      `Reporter 0 (World) ${NO_COUNTERPART}`,
      undefined,
    ],
    [
      412,
      { referenceStatus: 'partner_only', name: 'Kosovo' },
      `Reporter 412 (Kosovo) ${NO_COUNTERPART}`,
      undefined,
    ],
    [
      438,
      { referenceStatus: 'partner_only', name: 'Liechtenstein' },
      `Reporter 438 (Liechtenstein) ${NO_COUNTERPART}`,
      undefined,
    ],
    [
      630,
      { referenceStatus: 'partner_only', name: 'Puerto Rico' },
      `Reporter 630 (Puerto Rico) ${NO_COUNTERPART}`,
      undefined,
    ],
    [490, { referenceStatus: 'reporter', name: 'Other Asia, nes' }, undefined, undefined],
    [999, { referenceStatus: 'unknown' }, undefined, undefined],
  ])('words code %i as a reporter and as a partner', (code, status, reporter, partner) => {
    expect(reporterCounterpartNotice(code, status)).toBe(reporter);
    expect(partnerCounterpartNotice(code, status)).toBe(partner);
  });

  it('uses period-validity wording without partner-only or expired labels when periods are supplied', () => {
    const preEffective = reporterIso3('India', 356, 'India (...1974)');
    const repSingle = reporterCounterpartNotice(699, preEffective, 'C', ['1972']);
    const parSingle = partnerCounterpartNotice(699, preEffective, 'C', ['1972']);
    expect(repSingle).toBe(
      'Reporter 699 (India) is not valid for the requested period in UN Comtrade reference data; reporter 356 (India (...1974)) shares its ISO-3 identity. Retry with reporter_code 356.',
    );
    expect(parSingle).toBe(
      'Partner 699 (India) is not valid for the requested period in UN Comtrade reference data; 356 (India (...1974)) shares its ISO-3 identity. Retry with partner_code 356.',
    );
    expect(repSingle).not.toMatch(/partner-only|expired/i);
    expect(parSingle).not.toMatch(/partner-only|expired/i);

    const expired = reporterIso3('India (...1974)', 699, 'India');
    expect(reporterCounterpartNotice(356, expired, 'C', ['2022', '2023'])).toBe(
      'Reporter 356 (India (...1974)) is not valid for the requested periods in UN Comtrade reference data; reporter 699 (India) shares its ISO-3 identity. Retry with reporter_code 699.',
    );
    expect(partnerCounterpartNotice(356, expired, 'C', ['2022', '2023'])).toBe(
      'Partner 356 (India (...1974)) is not valid for the requested periods in UN Comtrade reference data; 699 (India) shares its ISO-3 identity. Retry with partner_code 699.',
    );
  });

  it('escapes Markdown in catalog names on both sides for published_under and iso3', () => {
    for (const suggestionBasis of ['published_under', 'iso3'] as const) {
      const status: ReporterStatus = {
        referenceStatus: 'partner_only',
        name: 'A_*B*_',
        suggestedReporterCode: 9,
        suggestionBasis,
        suggestedReporterName: '[C](x)',
      };
      for (const sentence of [
        reporterCounterpartNotice(1, status),
        partnerCounterpartNotice(1, status),
      ]) {
        expect(sentence).toContain('A\\_\\*B\\*\\_');
        expect(sentence).toContain('\\[C\\](x)');
      }
    }
  });

  describe('counterpartNotices', () => {
    const statuses = new Map<number, ReporterStatus>([
      [158, TAIWAN],
      [250, iso3('Metropolitan France', 251, 'France')],
      [0, { referenceStatus: 'partner_only', name: 'World' }],
      [842, { referenceStatus: 'reporter', name: 'USA' }],
    ]);
    const calls: [number, readonly string[] | undefined, string | undefined][] = [];
    const reference = {
      getReporterStatus: (
        code: number,
        periods?: readonly string[],
        role?: 'reporter' | 'partner',
      ): ReporterStatus => {
        calls.push([code, periods, role]);
        return statuses.get(code) ?? { referenceStatus: 'unknown' };
      },
    };
    const REPORTER_158 =
      'Reporter 158 (Taiwan, Province of China) is a partner-only code in UN Comtrade reference data; UN Comtrade publishes its trade under reporter 490 (Other Asia, nes). Retry with reporter_code 490.';
    const PARTNER_250 =
      'Partner 250 (Metropolitan France) shares its ISO-3 identity with 251 (France). Retry with partner_code 251.';

    it('applies ISO-3 counterpart guidance independently of the goods mapping in services', () => {
      expect(counterpartNotices(reference, 158, 250, 'S')).toEqual([PARTNER_250]);
      expect(counterpartNotices(reference, 250, 158, 'S')).toEqual([
        'Reporter 250 (Metropolitan France) is a partner-only code in UN Comtrade reference data; reporter 251 (France) shares its ISO-3 identity. Retry with reporter_code 251.',
      ]);
    });

    it('forwards periods and reporter/partner roles to getReporterStatus', () => {
      calls.length = 0;
      counterpartNotices(reference, 842, 250, 'C', ['2023']);
      expect(calls).toEqual([
        [842, ['2023'], 'reporter'],
        [250, ['2023'], 'partner'],
      ]);
    });

    it.each<[string, number | undefined, number | undefined, string[]]>([
      ['the reporter sentence before the partner sentence', 158, 250, [REPORTER_158, PARTNER_250]],
      ['the reporter sentence alone for partner World', 158, 0, [REPORTER_158]],
      ['the partner sentence alone for a reporter-valid reporter', 842, 250, [PARTNER_250]],
      ['the partner sentence alone without a single reporter', undefined, 250, [PARTNER_250]],
      [
        'the no-counterpart sentence for reporter World',
        0,
        undefined,
        [`Reporter 0 (World) ${NO_COUNTERPART}`],
      ],
      ['nothing for a reporter-valid reporter and partner World', 842, 0, []],
      ['nothing without codes', undefined, undefined, []],
    ])('returns %s', (_case, reporterCode, partnerCode, sentences) => {
      expect(counterpartNotices(reference, reporterCode, partnerCode)).toStrictEqual(sentences);
    });
  });
});
