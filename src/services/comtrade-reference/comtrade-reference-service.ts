/**
 * @fileoverview Comtrade reference data service. Fetches and indexes reporter/partner
 * country lists, HS commodity codes, and EBOPS service categories from UN Comtrade
 * static reference files at startup, and loads edition, unit, and EB scheme catalogs on
 * demand, including the individual BEC revisions. Catalogs are validated row by row. All data is held in memory for fast lookups.
 * @module services/comtrade-reference/comtrade-reference-service
 */

import { z } from '@cyanheads/mcp-ts-core';
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode, McpError, serializationError } from '@cyanheads/mcp-ts-core/errors';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import {
  fetchWithTimeout,
  logger,
  requestContextService,
  withRetry,
} from '@cyanheads/mcp-ts-core/utils';
import type {
  CommodityCode,
  CountryEntry,
  CountryMatch,
  EbopsCategory,
  EbScheme,
  HsCode,
  QuantityUnit,
  RawCountry,
  RawHsEntry,
  ReporterStatus,
  SearchHints,
  ServiceCategoryListing,
} from './types.js';
import {
  COMMODITY_CLASSIFICATIONS,
  EB_SCHEMES,
  HS_EDITIONS,
  rawCountrySchema,
  rawEbopsSchema,
  rawHsSchema,
} from './types.js';

const REFERENCE_BASE = 'https://comtradeapi.un.org/files/v1/app/reference';
const FETCH_TIMEOUT_MS = 30_000;
const HS_ENRICHMENT_TIMEOUT_MS = 10_000;
const commodityClassificationSchema = z.enum(COMMODITY_CLASSIFICATIONS);
const quantityUnitSchema = z.object({
  qtyCode: z.number().int(),
  qtyAbbr: z.string(),
  qtyDescription: z.string(),
});
/** HS aggregation levels: 0 is the all-commodities TOTAL; the others count digits. */
const HS_LEVELS = [0, 2, 4, 6] as const;

type RawEbopsEntry = z.infer<typeof rawEbopsSchema>;

/** The HS level a code's shape implies, for rows whose upstream level is not an HS level. */
function hsLevelFromCode(id: string): HsCode['aggrLevel'] {
  if (id === 'TOTAL') return 0;
  return id.length <= 2 ? 2 : id.length <= 4 ? 4 : 6;
}

/** Today's UTC date as `YYYY-MM-DD`, comparable with entity validity dates. */
function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** An entity is expired once its last valid day is before today; without an expiry it is current. */
function isExpired(entry: CountryEntry, today: string): boolean {
  return entry.entryExpiredDate !== undefined && entry.entryExpiredDate < today;
}

/** Date bounds `[start, end]` (`YYYY-MM-DD`) covered by an annual (`YYYY`) or monthly (`YYYYMM`) period. */
function periodBounds(period: string): readonly [string, string] | undefined {
  if (/^\d{4}$/.test(period)) return [`${period}-01-01`, `${period}-12-31`];
  if (/^\d{6}$/.test(period)) {
    const year = period.slice(0, 4);
    const month = period.slice(4, 6);
    return [`${year}-${month}-01`, `${year}-${month}-31`];
  }
  return;
}

/** Whether `entry`'s `[entryEffectiveDate, entryExpiredDate]` overlaps `[pStart, pEnd]`. */
function isValidInPeriod(entry: CountryEntry, [pStart, pEnd]: readonly [string, string]): boolean {
  return (
    (entry.entryEffectiveDate === undefined || entry.entryEffectiveDate <= pEnd) &&
    (entry.entryExpiredDate === undefined || entry.entryExpiredDate >= pStart)
  );
}

const COMBINING_MARKS = /\p{M}/gu;
const SINGLE_CURLY_QUOTES = /[‘’‚‛ʼʹ′]/gu;
const DOUBLE_CURLY_QUOTES = /[“”„‟″]/gu;
const UNICODE_DASHES = /[\p{Pd}\u2212]/gu;
// Skip already-normalized single spaces in long descriptions and queries.
const WHITESPACE_RUN = /\s{2,}|[^\S ]/gu;
const NON_ALNUM_RUN = /[^\p{L}\p{N}]+/gu;
const WHOLE_WORD_ST = /(?<![\p{L}\p{N}])st(?![\p{L}\p{N}])(?:\.(?![\p{L}\p{N}]))?/gu;
const DOTTED_INITIALISM = /^[\p{L}\p{N}](?:\.[\p{L}\p{N}])+\.?$/u;
const COUNTRY_STOP_WORDS = new Set(['and', 'the']);
const HS_CLASSIFICATIONS = new Set<string>(['HS', ...HS_EDITIONS]);

type CatalogCodeMode = 'none' | 'goods' | 'hs';

/**
 * Lowercase with the locale-insensitive mapping and strip diacritics. Lowercasing comes first,
 * since stripping marks first can change which sigma a capital Σ becomes. Marks are stripped
 * before NFD as well as after it: canonical reordering is quadratic in the length of a run of
 * combining marks, and with the input's own marks gone a run is at most one character's
 * decomposition. Every Unicode non-starter is a mark, so the early strip changes no result.
 */
function stripAccents(text: string): string {
  return text
    .toLowerCase()
    .replace(COMBINING_MARKS, '')
    .normalize('NFD')
    .replace(COMBINING_MARKS, '');
}

/** Fold country text for raw comparison: lowercase, strip diacritics, trim. */
function normalizeCountryText(text: string): string {
  return stripAccents(text).trim();
}

/**
 * Additional fold for already-normalized country names, official notes, and aliases: expand
 * whole-word `st`/`st.` before dropping periods (so `St. Lucia` → `saint lucia` without turning
 * `S.T.` into `saint`), read `&` as `and`, collapse other non-alphanumeric runs to single spaces,
 * and drop the whole words `and` and `the`. Strictly O(n) in text length.
 */
function foldCountryName(text: string): string {
  const expanded = text
    .replace(SINGLE_CURLY_QUOTES, "'")
    .replace(WHOLE_WORD_ST, 'saint')
    .replaceAll('.', '')
    .replaceAll('&', ' and ')
    .replace(NON_ALNUM_RUN, ' ')
    .trim();
  if (expanded === '') return '';
  if (!/\b(?:and|the)\b/u.test(expanded)) return expanded;
  return expanded
    .split(' ')
    .filter((word) => !COUNTRY_STOP_WORDS.has(word))
    .join(' ');
}

/**
 * Strip a leading `"the"` followed by whitespace, returning the remaining text or `undefined`.
 */
function stripLeadingThe(query: string): string | undefined {
  if (!query.startsWith('the')) return undefined;
  const rest = query.slice(3);
  const trimmed = rest.trimStart();
  return trimmed.length > 0 && trimmed.length < rest.length ? trimmed : undefined;
}

/**
 * Extract the collapsed code from a dotted initialism such as `"u.s."`, `"d.e"`, `"a.n.d."`,
 * `"u.k."`, or `"the u.s."`. Returns undefined for any other query.
 */
function dottedInitialismCode(query: string): string | undefined {
  const rest = stripLeadingThe(query) ?? query;
  if (!DOTTED_INITIALISM.test(rest)) return undefined;
  return rest.replaceAll('.', '');
}

/**
 * Expand `&` to ` and ` in multi-word phrases (`iron & steel`, `iron&steel`, `notes 1 & 2`)
 * while preserving single-letter initialisms (`r&d`, `r & d`, `m&a`, `b&b`, `s&p`, `a & b`,
 * `at&t`) so they never explode into unrelated substring matches. Input is already lowercased
 * with whitespace collapsed to single spaces. Strictly O(n).
 */
function expandCatalogAmpersands(text: string): string {
  if (!text.includes('&')) return text;
  const parts: string[] = [];
  let cursor = 0;
  for (let i = text.indexOf('&'); i >= 0; i = text.indexOf('&', i + 1)) {
    const leftSpace = i > 0 && text.charCodeAt(i - 1) === 0x20;
    const leftEnd = leftSpace ? i - 1 : i;
    const leftIsWord = leftEnd > 0 && isWordCharacterAt(text, leftEnd - 1);
    const leftIsSingleLetter =
      leftEnd > 0 && isLetterAt(text, leftEnd - 1) && !isWordCharacterAt(text, leftEnd - 2);

    const rightSpace = i + 1 < text.length && text.charCodeAt(i + 1) === 0x20;
    const rightStart = rightSpace ? i + 2 : i + 1;
    const rightIsWord = rightStart < text.length && isWordCharacterAt(text, rightStart);
    const rightIsSingleLetter =
      rightStart < text.length &&
      isLetterAt(text, rightStart) &&
      !isWordCharacterAt(text, rightStart + 1);

    if (leftIsSingleLetter && rightIsSingleLetter) {
      const sliceEnd = leftSpace ? i - 1 : i;
      if (sliceEnd >= cursor) parts.push(text.slice(cursor, sliceEnd));
      parts.push('&');
      cursor = rightStart;
    } else if (
      !leftSpace &&
      !rightSpace &&
      leftIsWord &&
      rightIsWord &&
      (leftIsSingleLetter || rightIsSingleLetter)
    ) {
      parts.push(text.slice(cursor, i + 1));
      cursor = i + 1;
    } else {
      parts.push(text.slice(cursor, i), ' and ');
      cursor = i + 1;
    }
  }
  parts.push(text.slice(cursor));
  return parts.join('').replace(WHITESPACE_RUN, ' ').trim();
}

/**
 * Fold catalog query or description text: lowercase, strip diacritics, map curly quotes/apostrophes
 * and Unicode dashes to ASCII, collapse whitespace runs to one space, and expand multi-word `&` to
 * `and` while preserving single-letter `&` initialisms. Every step is strictly O(n).
 */
function foldCatalogText(text: string): string {
  const normalized = stripAccents(text)
    .replace(SINGLE_CURLY_QUOTES, "'")
    .replace(DOUBLE_CURLY_QUOTES, '"')
    .replace(UNICODE_DASHES, '-')
    .replace(WHITESPACE_RUN, ' ')
    .trim();
  return expandCatalogAmpersands(normalized);
}

/** Folded description per catalog entry, computed on first search; entries are never mutated once indexed. */
const foldedCatalogTexts = new WeakMap<{ text: string }, string>();

function getFoldedCatalogText(entry: { text: string }): string {
  let folded = foldedCatalogTexts.get(entry);
  if (folded === undefined) {
    folded = foldCatalogText(entry.text);
    foldedCatalogTexts.set(entry, folded);
  }
  return folded;
}

/**
 * Common names UN Comtrade's catalogs do not carry, keyed by folded name. Every target is a
 * current entry valid as reporter and as partner. An alias applies only when no catalog name,
 * note, or ISO code equals the query, so a catalog entry always wins over a colliding alias.
 */
const COUNTRY_ALIASES = new Map(
  (
    [
      ['UK', 826], // United Kingdom
      ['Britain', 826],
      ['Great Britain', 826],
      ['South Korea', 410], // Rep. of Korea
      ['North Korea', 408], // Dem. People's Rep. of Korea
      ['Turkey', 792], // Türkiye
      ['Czech Republic', 203], // Czechia
      ['Ivory Coast', 384], // Côte d'Ivoire
      ['UAE', 784], // United Arab Emirates
      ['Laos', 418], // Lao People's Dem. Rep.
      ['Burma', 104], // Myanmar
      ['Macau', 446], // China, Macao SAR
      ['Holland', 528], // Netherlands
      ['Swaziland', 748], // Eswatini
      ['Cape Verde', 132], // Cabo Verde
      ['East Timor', 626], // Timor-Leste
      ['DRC', 180], // Dem. Rep. of the Congo
    ] as const
  ).map(([name, code]) => [foldCountryName(normalizeCountryText(name)), code]),
);

/**
 * Partner-only codes whose goods trade UN Comtrade publishes under another code, as reporter and as
 * partner, with no catalog field linking the two: no ISO code is shared and the target's note
 * names no entity. A row applies only while its target is an indexed reporter-valid entry.
 */
const PUBLISHED_UNDER = new Map([
  [158, 490], // Taiwan, Province of China → Other Asia, nes
]);

/** Never drop political qualifiers. Short forms lacking "of" get their own full alias. */
const OFFICIAL_NAMES = new Map<string, number>([
  ['Republic of Congo', 178],
  ['Congo Rep.', 178],
  ['Congo Dem. Rep.', 180],
  ['Korea Rep.', 410],
  ["Korea Dem. People's Rep.", 408],
  ["People's Republic of China", 156],
  ['Republic of China', 158],
  ['Islamic Republic of Iran', 364],
  ['Iran Islamic Rep.', 364],
  ['Lao PDR', 418],
  ['Slovak Republic', 703],
  ['Kyrgyz Republic', 417],
  ['Arab Republic of Egypt', 818],
  ['Egypt Arab Rep.', 818],
  ['Venezuela RB', 862],
  ['Bolivarian Republic of Venezuela', 862],
  ['Republic of Yemen', 887],
  ['Yemen Rep.', 887],
  ['Republic of North Macedonia', 807],
  ['Kingdom of the Netherlands', 528],
  ['Syrian Arab Republic', 760],
  ['Federated States of Micronesia', 583],
  ['Micronesia Fed. Sts.', 583],
  ['Cocos (Keeling) Islands', 166],
  ['United Kingdom of Great Britain and Northern Ireland', 826],
  ['United States Virgin Islands', 850],
  ['Virgin Islands (U.S.)', 850],
  ['Sint Maarten (Dutch part)', 534],
  ['Bonaire, Sint Eustatius and Saba', 535],
  ['French Southern Territories', 260],
  ['British Indian Ocean Territory', 86],
  ['West Bank and Gaza', 275],
  ['Federal Republic of Somalia', 706],
  ['Somalia Fed. Rep.', 706],
  ['Puerto Rico (US)', 630],
  ['Nauru', 520],
  ['Saint Helena, Ascension and Tristan da Cunha', 654],
  ['Svalbard and Jan Mayen', 744],
]);

/** Complete names only. Repeated words stay repeated, and a name never borrows from a note. */
function officialWords(folded: string): string {
  return folded
    .replace(/\brep\b/gu, 'republic')
    .replace(/\bdem\b/gu, 'democratic')
    .replace(/\bfed\b/gu, 'federal')
    .replace(/\bpeoples\b/gu, 'people s');
}

function wordKey(words: string): string {
  return words.split(' ').sort().join(' ');
}

/** Bound query sorting by the longest actual name in the index. */
function officialNameIndex(entries: Iterable<CountryEntry>) {
  const names = new Map<string, Set<number>>();
  let maxLength = 0;
  function add(name: string, code: number) {
    const words = officialWords(foldCountryName(normalizeCountryText(name)));
    maxLength = Math.max(maxLength, words.length);
    const key = wordKey(words);
    const codes = names.get(key);
    if (codes) codes.add(code);
    else names.set(key, new Set([code]));
  }
  for (const entry of entries) {
    add(entry.name, entry.id);
    if (entry.note) add(entry.note, entry.id);
  }
  for (const [name, code] of COUNTRY_ALIASES) add(name, code);
  for (const [name, code] of OFFICIAL_NAMES) add(name, code);
  return (query: string) => {
    if (query.length > maxLength) return;
    return names.get(wordKey(officialWords(query)));
  };
}

/**
 * Lookup rank: 0 when an alias key, ISO code, name, or note equals the query; 1 when a name or
 * note contains it.
 */
type CountryMatchTier = 0 | 1;

/** One entry's folded fields: `exact` its ISO codes, name, and note; `texts` its name and note. */
interface CountrySearchKeys {
  exact: string[];
  foldedNames: string[];
  texts: string[];
}

/** Folded fields per entry, computed on first search; entries are never mutated once indexed. */
const countrySearchKeys = new WeakMap<CountryEntry, CountrySearchKeys>();

/** The tier at which an entry's own fields match a folded query, or undefined when none does. */
function countryMatchTier(
  entry: CountryEntry,
  query: string,
  nameQuery: string,
  exactOnly = false,
  theExactQuery?: string,
): CountryMatchTier | undefined {
  let keys = countrySearchKeys.get(entry);
  if (!keys) {
    const fold = (values: (string | undefined)[]) =>
      values.filter((value) => value !== undefined).map(normalizeCountryText);
    const texts = fold([entry.name, entry.note]);
    keys = {
      exact: fold([entry.iso2, entry.iso3, entry.name, entry.note]),
      texts,
      foldedNames: texts.map(foldCountryName),
    };
    countrySearchKeys.set(entry, keys);
  }
  if (
    keys.exact.includes(query) ||
    (theExactQuery !== undefined && keys.exact.includes(theExactQuery)) ||
    (nameQuery !== '' && keys.foldedNames.includes(nameQuery))
  ) {
    return 0;
  }
  if (exactOnly) return undefined;
  if (keys.texts.some((text) => text.includes(query))) return 1;
  if (nameQuery !== '' && keys.foldedNames.some((text) => text.includes(nameQuery))) return 1;
  return undefined;
}

/** Record `tier` for `key` unless it already holds a better (lower) one. */
function keepBestTier<K>(tiers: Map<K, CountryMatchTier>, key: K, tier: CountryMatchTier): void {
  const current = tiers.get(key);
  if (current === undefined || tier < current) tiers.set(key, tier);
}

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const LETTER = /\p{L}/u;

/** Whether `text` holds a letter of any script at `index` (input is already lowercased). */
function isLetterAt(text: string, index: number): boolean {
  const unit = text.charCodeAt(index);
  if (Number.isNaN(unit)) return false;
  if (unit < 0x80) return unit >= 0x61 && unit <= 0x7a;
  return LETTER.test(text.charAt(index));
}

function isWordCodePoint(codePoint: number): boolean {
  if (codePoint < 0x80) {
    return (
      (codePoint >= 0x30 && codePoint <= 0x39) ||
      (codePoint >= 0x41 && codePoint <= 0x5a) ||
      (codePoint >= 0x61 && codePoint <= 0x7a)
    );
  }
  return LETTER_OR_DIGIT.test(String.fromCodePoint(codePoint));
}

/**
 * Whether `text` holds a letter or digit of any script at `index`, a character that joins a match
 * to a longer word; outside the text it holds none. ASCII, most of every catalog and the whole-word
 * scan's hot path, is compared by code unit.
 */
function isWordCharacterAt(text: string, index: number): boolean {
  const unit = text.charCodeAt(index);
  if (Number.isNaN(unit)) return false;
  if (unit < 0x80) {
    return (
      (unit >= 0x30 && unit <= 0x39) ||
      (unit >= 0x41 && unit <= 0x5a) ||
      (unit >= 0x61 && unit <= 0x7a)
    );
  }
  return LETTER_OR_DIGIT.test(text.charAt(index));
}

/** Strip leading and trailing non-letter/non-digit characters in one O(n) index scan. */
function trimEdgePunctuation(token: string): string {
  let start = 0;
  while (start < token.length) {
    const cp = token.codePointAt(start);
    if (cp === undefined || isWordCodePoint(cp)) break;
    start += cp > 0xffff ? 2 : 1;
  }
  let end = token.length;
  while (end > start) {
    const unit = token.charCodeAt(end - 1);
    const width =
      unit >= 0xdc00 &&
      unit <= 0xdfff &&
      end - 2 >= start &&
      token.charCodeAt(end - 2) >= 0xd800 &&
      token.charCodeAt(end - 2) <= 0xdbff
        ? 2
        : 1;
    const cp = token.codePointAt(end - width);
    if (cp === undefined || isWordCodePoint(cp)) break;
    end -= width;
  }
  return token.slice(start, end);
}

/**
 * The code a code-like goods query spells without its separators ("0901.11" → "090111"),
 * optionally ignoring a leading "hs" followed by space, "-", or ":" ("hs 0901.11" → "090111") when
 * `stripHsPrefix` is true (HS and H0–H6 classifications only). Accepts only digits, `.`, `-`, and
 * spaces with at least one digit. Undefined for any other query.
 */
function codeFromCodeLikeQuery(query: string, stripHsPrefix: boolean): string | undefined {
  let start = 0;
  if (stripHsPrefix && query.startsWith('hs')) {
    let j = 2;
    if (query.charCodeAt(j) === 0x20) j++;
    if (query.charCodeAt(j) === 0x2d || query.charCodeAt(j) === 0x3a) j++;
    if (query.charCodeAt(j) === 0x20) j++;
    start = j;
  }
  let hasDigit = false;
  for (let i = start; i < query.length; i++) {
    const unit = query.charCodeAt(i); // digits are 0x30-0x39; ".", "-" and " " 0x2e, 0x2d, 0x20
    if (unit >= 0x30 && unit <= 0x39) hasDigit = true;
    else if (unit !== 0x2e && unit !== 0x2d && unit !== 0x20) return;
  }
  if (!hasDigit) return;
  const raw = start === 0 ? query : query.slice(start);
  return raw.replaceAll('.', '').replaceAll('-', '').replaceAll(' ', '');
}

/**
 * Whether `needle`, first found in `text` at `from`, has an occurrence with no letter or digit
 * immediately before or after it. Scans with `indexOf`, never a pattern built from the caller's
 * text, stepping one past each occurrence so an overlapping later one is checked too.
 */
function hasWholeWordMatch(text: string, needle: string, from: number): boolean {
  for (let at = from; at >= 0; at = text.indexOf(needle, at + 1)) {
    if (!isWordCharacterAt(text, at - 1) && !isWordCharacterAt(text, at + needle.length)) {
      return true;
    }
  }
  return false;
}

/**
 * Catalog entries whose code starts with the query or whose description contains it. Exact code,
 * code prefix, whole-word description match and other phrase matches rank ahead of all-term
 * description matches. Ties keep catalog order so offset pages walk one fixed order. Codes compare
 * case-insensitively after trimming edge punctuation; descriptions and queries compare after
 * `foldCatalogText`. A code-like goods query meets codes without its separators (and without a
 * leading `HS` prefix when `codeMode === 'hs'`), while descriptions still match the folded query
 * as typed. Any-order term matching splits on whitespace and `/`, trims edge punctuation, drops
 * empty terms, and also runs for a single word when edge punctuation was trimmed.
 */
function catalogQuery(typed: string, codeMode: CatalogCodeMode) {
  const trimmedTyped = trimEdgePunctuation(typed);
  const normalizedCode =
    codeMode !== 'none' && trimmedTyped !== ''
      ? codeFromCodeLikeQuery(trimmedTyped, codeMode === 'hs')
      : undefined;
  const code = normalizedCode ?? trimmedTyped;
  // foldCatalogText has already collapsed whitespace. Split on a literal even for long inputs.
  const distinct = new Set<string>();
  if (
    normalizedCode === undefined &&
    (typed !== trimmedTyped || typed.includes(' ') || typed.includes('/'))
  ) {
    for (const part of new Set(typed.replaceAll('/', ' ').split(' '))) {
      const term = trimEdgePunctuation(part);
      if (term) distinct.add(term);
    }
  }
  const terms = [...distinct];
  const longestTerm = terms.reduce((length, term) => Math.max(length, term.length), 0);
  return { typed, code, terms, longestTerm, codeLike: normalizedCode !== undefined };
}

/** Each bucket is stable, including the retry with dashes replaced by spaces. */
function rankedScan<T extends { id: string; text: string }>(
  entries: Iterable<T>,
  { code, typed, terms, longestTerm }: ReturnType<typeof catalogQuery>,
  counts?: ReturnType<typeof standaloneCounts>,
): T[] {
  const tiers: [T[], T[], T[], T[], T[]] = [[], [], [], [], []];
  for (const entry of entries) {
    const id = entry.id.toLowerCase();
    if (code !== '' && id === code) {
      tiers[0].push(entry);
    } else if (code !== '' && id.startsWith(code)) {
      tiers[1].push(entry);
    } else {
      const description = getFoldedCatalogText(entry);
      const at = description.indexOf(typed);
      if (at >= 0) tiers[hasWholeWordMatch(description, typed, at) ? 2 : 3].push(entry);
      else if (
        terms.length > 0 &&
        longestTerm <= description.length &&
        terms.length <= (description.length * (description.length + 1)) / 2 &&
        terms.every((term) => description.includes(term))
      ) {
        tiers[4].push(entry);
      } else {
        counts?.visit(id, description);
      }
    }
  }
  return tiers.flat();
}

/**
 * A query trie for long lists. Starting at each description character costs at most the
 * remaining length of the catalog field, independent of how many terms the caller sent.
 */
interface TermNode {
  children?: Map<number, TermNode>;
  matches?: Set<number>;
}

function indexTerm(root: TermNode, word: string, index: number): void {
  let node = root;
  for (let i = 0; i < word.length; i++) {
    const unit = word.charCodeAt(i);
    node.children ??= new Map();
    let child = node.children.get(unit);
    if (!child) {
      child = {};
      node.children.set(unit, child);
    }
    node = child;
  }
  node.matches ??= new Set();
  node.matches.add(index);
}

function collectTerms(root: TermNode, text: string, start: number, found: Set<number>): void {
  let node = root;
  for (let i = start; i < text.length; i++) {
    const child = node.children?.get(text.charCodeAt(i));
    if (!child) return;
    node = child;
    if (node.matches) for (const index of node.matches) found.add(index);
  }
}

/** A term counts once per row even if it occurs in both the code and description. */
function standaloneCounts(terms: string[], mode: CatalogCodeMode) {
  const counters = terms.map((term) => {
    const code = mode === 'none' ? undefined : codeFromCodeLikeQuery(term, mode === 'hs');
    const parts =
      !code && term.includes('-')
        ? [...new Set(term.split('-').map(trimEdgePunctuation).filter(Boolean))]
        : [];
    return { term, code: code ?? term, parts, hits: 0, retryHits: 0 };
  });
  // Native substring checks are cheaper for short phrases. For longer ones, index the
  // queries and verify only candidates with a literal, prefix or first-fragment hit.
  const texts: TermNode = {};
  const codes: TermNode = {};
  const candidates = new Set<number>();
  const indexed = counters.length > 8;
  for (const [index, count] of counters.entries()) {
    if (indexed) {
      indexTerm(texts, count.term, index);
      indexTerm(codes, count.code, index);
      if (count.parts[0]) indexTerm(texts, count.parts[0], index);
    } else candidates.add(index);
  }
  return {
    visit(id: string, description: string) {
      if (indexed) {
        candidates.clear();
        collectTerms(codes, id, 0, candidates);
        for (let i = 0; i < description.length; i++)
          collectTerms(texts, description, i, candidates);
      }
      for (const index of candidates) {
        const count = counters[index];
        if (!count) continue;
        if (id.startsWith(count.code) || description.includes(count.term)) count.hits++;
        else if (count.parts.length && count.parts.every((part) => description.includes(part))) {
          count.retryHits++;
        }
      }
    },
    hints(): SearchHints {
      if (!counters.some((c) => c.hits || c.retryHits)) return {};
      return { termCounts: counters.map((c) => [c.term, c.hits || c.retryHits]) };
    },
  };
}

/** Retry only a complete miss in the caller's scope. Paging comes after both scans. */
function rankCatalogMatches<T extends { id: string; text: string }>(
  entries: ReadonlyMap<string, T> | readonly T[],
  query: string,
  codeMode: CatalogCodeMode = 'none',
  hints?: SearchHints,
): T[] {
  const typed = foldCatalogText(query);
  if (!typed) return [];
  const original = catalogQuery(typed, codeMode);
  const counts =
    hints && original.terms.length > 1 ? standaloneCounts(original.terms, codeMode) : undefined;
  let matches = rankedScan(entries.values(), original, counts);
  if (!matches.length && !original.codeLike && typed.includes('-')) {
    const spaced = typed.replaceAll('-', ' ').replace(WHITESPACE_RUN, ' ').trim();
    if (spaced) matches = rankedScan(entries.values(), catalogQuery(spaced, codeMode));
  }
  if (!matches.length && hints && counts) Object.assign(hints, counts.hints());
  return matches;
}

/** Indexes all UN Comtrade reference data in memory for fast lookups. */
export class ComtradeReferenceService {
  /** Combined country/area map keyed by M49 numeric code. */
  private countriesByCode = new Map<number, CountryEntry>();
  private officialNames?: ReturnType<typeof officialNameIndex>;
  /** Codes listed in partnerAreas.json; Reporters.json also carries reporter-only codes (EU 97, ASEAN 975). */
  private partnerCodes = new Set<number>();
  /** Default HS.json discovery catalog; not an authoritative historical-edition lookup. */
  private hsByCode = new Map<string, HsCode>();
  /** EBOPS categories keyed by category code. */
  private ebopsByCode = new Map<string, EbopsCategory>();
  private sitcByClassification = new Map<string, Map<string, RawHsEntry>>();
  private commoditiesByClassification = new Map<string, Map<string, CommodityCode>>();
  private quantityUnits: Map<number, QuantityUnit> | undefined;
  /** Per-scheme EBOPS catalogs keyed by category code, loaded on demand. */
  private ebSchemeCatalogs = new Map<EbScheme, Map<string, RawEbopsEntry>>();

  // biome-ignore lint/complexity/noUselessConstructor: params reserved for future use
  constructor(_config: AppConfig, _storage: StorageService) {}

  /** Fetch and index all reference data. Called once from setup(); an empty catalog stops startup. */
  async initialize(): Promise<void> {
    const [reporters, partners, hsEntries, ebopsEntries] = await Promise.all([
      this.fetchJson('Reporters.json', rawCountrySchema),
      this.fetchJson('partnerAreas.json', rawCountrySchema),
      this.fetchJson('HS.json', rawHsSchema),
      this.fetchJson('EB.json', rawEbopsSchema),
    ]);
    for (const [filename, rows] of [
      ['Reporters.json', reporters],
      ['partnerAreas.json', partners],
      ['HS.json', hsEntries],
      ['EB.json', ebopsEntries],
    ] as const) {
      // An empty index would answer every lookup with nothing; failing startup is the honest outcome.
      if (rows.length === 0) {
        throw serializationError('Comtrade returned an empty reference catalog. Retry later.', {
          filename,
        });
      }
    }

    // Reporters.json rows are valid reporter codes; partnerAreas.json adds partner-only areas.
    for (const row of reporters) this.indexCountry(row, true);
    for (const row of partners) {
      this.partnerCodes.add(row.id);
      this.indexCountry(row, false);
    }

    // Keep upstream's level when it is an HS level; otherwise derive it from the code.
    for (const h of hsEntries) {
      const upstreamLevel = h.aggrLevel ?? h.aggrlevel;
      const aggrLevel = HS_LEVELS.find((level) => level === upstreamLevel) ?? hsLevelFromCode(h.id);
      this.hsByCode.set(h.id, {
        id: h.id,
        text: h.text,
        ...(h.parent && { parent: h.parent }),
        aggrLevel,
        isLeaf: h.isLeaf === true || h.isLeaf === 1 || h.isLeaf === '1',
        recommendedQueryCode: h.id,
      });
    }

    // Index EBOPS service categories
    for (const e of ebopsEntries) {
      this.ebopsByCode.set(e.id, {
        id: e.id,
        text: e.text,
        ...(e.parent && { parent: e.parent }),
      });
    }
  }

  /**
   * Index a country row unless its code is already indexed; Reporters.json is indexed first.
   * Upstream pads some names and ISO codes with trailing spaces ("Puerto Rico ", "X1 "), so names,
   * codes, and notes are trimmed. A note that folds to the name ("Metropolitan France") is dropped:
   * it matches no query the name does not, and tells a reader nothing.
   */
  private indexCountry(row: RawCountry, validAsReporter: boolean): void {
    if (this.countriesByCode.has(row.id)) return;
    const iso2 = (row.reporterCodeIsoAlpha2 || row.PartnerCodeIsoAlpha2)?.trim();
    const iso3 = (row.reporterCodeIsoAlpha3 || row.PartnerCodeIsoAlpha3)?.trim();
    const name = row.text.trim();
    const note = (row.reporterNote || row.partnerNote)?.trim();
    this.countriesByCode.set(row.id, {
      id: row.id,
      name,
      ...(note && normalizeCountryText(note) !== normalizeCountryText(name) && { note }),
      ...(iso2 && { iso2 }),
      ...(iso3 && { iso3 }),
      validAsReporter,
      isGroup: row.isGroup === true || row.isGroup === 1 || row.isGroup === '1',
      ...(row.entryEffectiveDate && { entryEffectiveDate: row.entryEffectiveDate.slice(0, 10) }),
      ...(row.entryExpiredDate && { entryExpiredDate: row.entryExpiredDate.slice(0, 10) }),
    });
  }

  /** Look up a country/area by M49 numeric code. */
  getCountryByCode(code: number): CountryEntry | undefined {
    return this.countriesByCode.get(code);
  }

  /** Whether partnerAreas.json lists this code, independently of reporter eligibility. */
  isPartnerCode(code: number): boolean {
    return this.partnerCodes.has(code);
  }

  /**
   * Classify a code used as a reporter or partner: reporter-valid, partner-only, or in neither
   * catalog. Suggests a reporter-valid counterpart when the code is partner-only, or when it is
   * reporter-valid but not valid during any requested period (or expired when no period is given):
   * `PUBLISHED_UNDER` first for partner-only codes, else the ISO-3 sibling valid in the
   * chronologically latest requested period (ties: current before expired, then lowest code), or a
   * current sibling when no period is given. When `role` is `'partner'`, suggested codes must also
   * appear in `partnerAreas.json`. ISO-2 does not qualify: it was reassigned between entities
   * (BQ, CS). Annotates empty results only; never reject a request on it.
   */
  getReporterStatus(
    code: number,
    periods?: readonly string[],
    role: 'reporter' | 'partner' = 'reporter',
  ): ReporterStatus {
    const entry = this.countriesByCode.get(code);
    if (!entry) return { referenceStatus: 'unknown' };
    const today = todayIso();
    const sortedPeriods = (periods ?? [])
      .map(periodBounds)
      .filter((bounds): bounds is readonly [string, string] => bounds !== undefined)
      .sort((a, b) => b[1].localeCompare(a[1]) || b[0].localeCompare(a[0]));
    const hasPeriods = sortedPeriods.length > 0;
    const referenceStatus = entry.validAsReporter ? 'reporter' : 'partner_only';

    if (entry.validAsReporter) {
      const valid = hasPeriods
        ? sortedPeriods.some((bounds) => isValidInPeriod(entry, bounds))
        : !isExpired(entry, today);
      if (valid) return { referenceStatus: 'reporter', name: entry.name };
    } else {
      const publishedUnder = this.publishedUnderTarget(entry);
      if (publishedUnder && (role !== 'partner' || this.partnerCodes.has(publishedUnder.id))) {
        return {
          referenceStatus: 'partner_only',
          name: entry.name,
          suggestedReporterCode: publishedUnder.id,
          suggestionBasis: 'published_under',
          suggestedReporterName: publishedUnder.name,
        };
      }
    }

    if (entry.iso3 === undefined) return { referenceStatus, name: entry.name };
    const siblings = Array.from(this.countriesByCode.values()).filter(
      (candidate) =>
        candidate.id !== entry.id &&
        candidate.validAsReporter &&
        candidate.iso3 === entry.iso3 &&
        (role !== 'partner' || this.partnerCodes.has(candidate.id)),
    );

    let suggested: CountryEntry | undefined;
    if (hasPeriods) {
      const ranked = siblings
        .map((candidate) => ({
          candidate,
          latestPeriodIndex: sortedPeriods.findIndex((bounds) =>
            isValidInPeriod(candidate, bounds),
          ),
        }))
        .filter(({ latestPeriodIndex }) => latestPeriodIndex >= 0)
        .sort(
          (a, b) =>
            a.latestPeriodIndex - b.latestPeriodIndex ||
            Number(isExpired(a.candidate, today)) - Number(isExpired(b.candidate, today)) ||
            a.candidate.id - b.candidate.id,
        );
      suggested = ranked[0]?.candidate;
    } else {
      [suggested] = siblings
        .filter((candidate) => !isExpired(candidate, today))
        .sort((a, b) => a.id - b.id);
    }

    return suggested
      ? {
          referenceStatus,
          name: entry.name,
          suggestedReporterCode: suggested.id,
          suggestionBasis: 'iso3',
          suggestedReporterName: suggested.name,
        }
      : { referenceStatus, name: entry.name };
  }

  /** The indexed reporter-valid entry a `PUBLISHED_UNDER` row names for this one, if any. */
  private publishedUnderTarget(entry: CountryEntry): CountryEntry | undefined {
    const code = PUBLISHED_UNDER.get(entry.id);
    const target = code === undefined ? undefined : this.countriesByCode.get(code);
    return target?.validAsReporter ? target : undefined;
  }

  /** Look up an HS code entry. */
  getHsCode(code: string): HsCode | undefined {
    return this.hsByCode.get(code);
  }

  /** Load a SITC revision only when requested; cache successful loads, never a caller's pending work. */
  async getSitcCodes(
    classification: string,
    signal?: AbortSignal,
  ): Promise<Map<string, RawHsEntry>> {
    commodityClassificationSchema.parse(classification);
    signal?.throwIfAborted();
    const cached = this.sitcByClassification.get(classification);
    if (cached) return cached;
    const entries = await this.fetchJson<RawHsEntry>(
      `${classification}.json`,
      rawHsSchema,
      signal,
      10_000,
    );
    signal?.throwIfAborted();
    const index = new Map(entries.map((entry) => [entry.id, entry]));
    this.sitcByClassification.set(classification, index);
    return index;
  }

  /** Load a goods edition on demand, leaving empty HS catalogs eligible for a later retry. */
  async getCommodityCodes(
    classification: string,
    signal?: AbortSignal,
  ): Promise<Map<string, CommodityCode>> {
    const selected = commodityClassificationSchema.parse(classification);
    signal?.throwIfAborted();
    if (selected === 'HS') return new Map(this.hsByCode);
    const cached = this.commoditiesByClassification.get(selected);
    if (cached) return cached;
    const raw = selected.startsWith('S')
      ? Array.from((await this.getSitcCodes(selected, signal)).values())
      : await this.fetchJson(`${selected}.json`, rawHsSchema, signal, 10_000);
    signal?.throwIfAborted();
    if ((selected === 'B4' || selected === 'B5') && raw.length === 0) {
      throw serializationError('Comtrade returned an empty reference catalog. Retry later.', {
        filename: `${selected}.json`,
      });
    }
    const index = new Map(
      raw.map((entry) => [
        entry.id,
        {
          id: entry.id,
          text: entry.text,
          aggrLevel:
            entry.aggrLevel ?? entry.aggrlevel ?? (entry.id === 'TOTAL' ? 0 : entry.id.length),
          isLeaf: entry.isLeaf === true || entry.isLeaf === 1 || entry.isLeaf === '1',
          ...(entry.parent && { parent: entry.parent }),
          recommendedQueryCode: entry.id,
        },
      ]),
    );
    if (index.size > 0 || selected.startsWith('S')) {
      this.commoditiesByClassification.set(selected, index);
    }
    return index;
  }

  /**
   * Tag discovery codes with their H0–H6 membership, or return the original rows on failure.
   * Optional `deadlineAt` caps the check to the caller's remaining wall-clock budget and degrades
   * without throwing when time runs out; caller `signal` cancellation still propagates.
   */
  async tagHsEditions<T extends { id: string }>(
    rows: T[],
    signal: AbortSignal,
    deadlineAt?: number,
  ): Promise<{
    matches: (T & Pick<CommodityCode, 'editions'>)[];
    unavailableCatalogs: string[];
  }> {
    signal.throwIfAborted();
    let timeoutMs = HS_ENRICHMENT_TIMEOUT_MS;
    if (deadlineAt !== undefined) {
      const remaining = deadlineAt - Date.now();
      if (remaining <= 1) {
        return { matches: rows, unavailableCatalogs: [...HS_EDITIONS] };
      }
      timeoutMs = Math.min(HS_ENRICHMENT_TIMEOUT_MS, remaining);
    }
    const budget = new AbortController();
    const timer = setTimeout(
      () => budget.abort(new DOMException('HS edition check timed out.', 'TimeoutError')),
      timeoutMs,
    );
    let loads: PromiseSettledResult<Map<string, CommodityCode>>[];
    try {
      const deadline = AbortSignal.any([signal, budget.signal]);
      loads = await Promise.allSettled(
        HS_EDITIONS.map((edition) => this.getCommodityCodes(edition, deadline)),
      );
    } finally {
      clearTimeout(timer);
    }
    signal.throwIfAborted();

    for (const load of loads) {
      if (
        load.status === 'rejected' &&
        !budget.signal.aborted &&
        ((load.reason instanceof Error && load.reason.name === 'AbortError') ||
          (load.reason instanceof McpError &&
            load.reason.code === JsonRpcErrorCode.RequestCancelled))
      ) {
        throw load.reason;
      }
    }
    const unavailableCatalogs = HS_EDITIONS.filter((_, index) => {
      const load = loads[index];
      return load?.status === 'rejected' || load?.value.size === 0;
    });
    if (unavailableCatalogs.length > 0) return { matches: rows, unavailableCatalogs };

    const matches = rows.map((match) => {
      const editions = HS_EDITIONS.filter((_, index) => {
        const load = loads[index];
        return load?.status === 'fulfilled' && load.value.has(match.id);
      });
      return { ...match, editions };
    });
    return { matches, unavailableCatalogs };
  }

  /** Enrich commodity search with edition membership and historical discovery parent context. */
  async enrichHsPage(
    page: CommodityCode[],
    signal: AbortSignal,
  ): Promise<{ matches: CommodityCode[]; unavailableCatalogs: string[] }> {
    const { matches, unavailableCatalogs } = await this.tagHsEditions(page, signal);
    if (unavailableCatalogs.length > 0) return { matches, unavailableCatalogs };
    const withParentContext = matches.map((match) => {
      const parentDescription =
        !match.editions?.includes('H6') && match.parent
          ? this.hsByCode.get(match.parent)?.text
          : undefined;
      return parentDescription === undefined ? match : { ...match, parentDescription };
    });
    return { matches: withParentContext, unavailableCatalogs };
  }

  /**
   * Search the complete selected catalog, ranked by `rankCatalogMatches` and retaining native HS
   * or SITC levels. A dotted, spaced, or hyphenated code ("071.1") compares without its separators.
   */
  async searchCommodityCodes(
    query: string,
    classification: string,
    aggrLevel?: number,
    signal?: AbortSignal,
  ): Promise<SearchHints & { matches: CommodityCode[] }> {
    signal?.throwIfAborted();
    const codes =
      classification === 'HS'
        ? this.hsByCode
        : await this.getCommodityCodes(classification, signal);
    const scope =
      aggrLevel === undefined
        ? codes
        : [...codes.values()].filter((entry) => entry.aggrLevel === aggrLevel);
    const codeMode: CatalogCodeMode = HS_CLASSIFICATIONS.has(classification) ? 'hs' : 'goods';
    const hints: SearchHints = {};
    const matches = rankCatalogMatches<CommodityCode>(scope, query, codeMode, hints);
    return { matches, ...hints };
  }

  /** Lazily load quantity units within a ten-second deadline. Unknown codes remain absent; -1 explicitly means unavailable. */
  async getQuantityUnits(signal?: AbortSignal): Promise<Map<number, QuantityUnit>> {
    signal?.throwIfAborted();
    if (this.quantityUnits) return this.quantityUnits;
    const entries = await this.fetchJson('QuantityUnits.json', quantityUnitSchema, signal, 10_000);
    signal?.throwIfAborted();
    const index = new Map(entries.map((entry) => [entry.qtyCode, entry]));
    this.quantityUnits = index;
    return index;
  }

  /** Look up an EBOPS category by code. */
  getEbopsCategory(code: string): EbopsCategory | undefined {
    return this.ebopsByCode.get(code);
  }

  /**
   * Load one EBOPS scheme catalog on demand within ten seconds; cache completed successes only.
   * An empty catalog is a failed load: cached, it would tag no category with its scheme for good.
   */
  private async getEbSchemeCatalog(
    scheme: EbScheme,
    signal?: AbortSignal,
  ): Promise<Map<string, RawEbopsEntry>> {
    signal?.throwIfAborted();
    const cached = this.ebSchemeCatalogs.get(scheme);
    if (cached) return cached;
    const entries = await this.fetchJson(`${scheme}.json`, rawEbopsSchema, signal, 10_000);
    signal?.throwIfAborted();
    if (entries.length === 0) {
      throw serializationError('Comtrade returned an empty reference catalog. Retry later.', {
        filename: `${scheme}.json`,
      });
    }
    const index = new Map(entries.map((entry) => [entry.id, entry]));
    this.ebSchemeCatalogs.set(scheme, index);
    return index;
  }

  /**
   * EB categories matching an optional keyword or code, ranked by `rankCatalogMatches` (every
   * category in catalog order for an empty or omitted query), each tagged with the scheme
   * catalogs (EB10, EB10S, EB02) that list its code. A code whose EB.json parent is no EB.json
   * code takes the parent a scheme catalog gives it, keeping EB.json's as `ebParent` (EB10's top
   * level: `TOTAL` → `200`). If any scheme catalog fails to load, the categories come back
   * untagged with EB.json's parents. Caller cancellation propagates.
   */
  async getServiceCategories(
    query?: string,
    signal?: AbortSignal,
    parentCode?: string,
  ): Promise<ServiceCategoryListing> {
    signal?.throwIfAborted();
    const categories = this.getAllEbopsCategories();
    const parent = parentCode?.toUpperCase();
    function scoped<T extends EbopsCategory & { ebParent?: string }>(rows: T[]) {
      // Either TOTAL (combined EB) or 200 (EB10) selects EB10's top level.
      const scope = parent
        ? rows.filter(
            (row) => row.parent?.toUpperCase() === parent || row.ebParent?.toUpperCase() === parent,
          )
        : rows;
      const hints: SearchHints = {};
      const categories = query ? rankCatalogMatches(scope, query, 'none', hints) : scope;
      return { categories, ...hints };
    }
    const loads = await Promise.all(
      EB_SCHEMES.map((scheme) =>
        this.getEbSchemeCatalog(scheme, signal).then(
          (catalog) => ({ scheme, catalog }),
          (reason: unknown) => ({ scheme, reason }),
        ),
      ),
    );
    signal?.throwIfAborted();
    const failed = loads.filter((load) => 'reason' in load);
    if (failed.length > 0) {
      const unavailableCatalogs = failed.map(({ scheme }) => `${scheme}.json`);
      logger.warning(
        `EB scheme catalogs unavailable (${unavailableCatalogs.join(', ')}); serving untagged service categories.`,
        requestContextService.createRequestContext({
          operation: 'ComtradeReferenceService.getServiceCategories',
          additionalContext: {
            unavailableCatalogs,
            reasons: failed.map(({ reason }) =>
              reason instanceof Error ? reason.message : String(reason),
            ),
          },
        }),
      );
      return { status: 'untagged', ...scoped(categories), unavailableCatalogs };
    }
    const catalogs = loads.flatMap((load) => ('catalog' in load ? [load] : []));
    return {
      status: 'tagged',
      ...scoped(
        categories.map((category) => {
          const schemes = catalogs
            .filter(({ catalog }) => catalog.has(category.id))
            .map(({ scheme }) => scheme);
          const ebParent = category.parent;
          if (ebParent === undefined || this.ebopsByCode.has(ebParent)) {
            return { ...category, schemes };
          }
          const parent = catalogs
            .map(({ catalog }) => catalog.get(category.id)?.parent)
            .find((candidate) => candidate !== undefined && this.ebopsByCode.has(candidate));
          return parent ? { ...category, parent, ebParent, schemes } : { ...category, schemes };
        }),
      ),
    };
  }

  /** All country entries (reporters + partners combined). */
  getAllCountries(): CountryEntry[] {
    return Array.from(this.countriesByCode.values());
  }

  /** All HS code entries, optionally filtered by aggregation level. */
  getAllHsCodes(aggrLevel?: 2 | 4 | 6): HsCode[] {
    const all = Array.from(this.hsByCode.values());
    return aggrLevel ? all.filter((h) => h.aggrLevel === aggrLevel) : all;
  }

  /** All EBOPS categories. */
  getAllEbopsCategories(): EbopsCategory[] {
    return Array.from(this.ebopsByCode.values());
  }

  /**
   * Search country/area entries by name, official name, common name, or ISO code, compared after
   * `normalizeCountryText` (case, accents, surrounding spaces ignored). Exact matches, where an
   * alias key, ISO-2/ISO-3 code, name, or catalog note equals the query, rank before partial ones,
   * where a name or note contains it; a common-name alias applies only when no catalog field
   * equals the query. Entries `withPulledInEntries` adds rank with the match that pulled them in;
   * one pulled in as the code a match's goods trade is published under carries that match as
   * `standsInFor`, also when the role filter leaves the match out. Within a rank: reporter-valid,
   * current before expired, name, then code. A query that folds to empty text (combining marks
   * alone) matches nothing.
   */
  searchCountries(query: string, roleFilter?: 'reporter' | 'partner' | 'any'): CountryMatch[] {
    const trimmed = query.trim();
    const numeric = /^\d{1,3}$/.test(trimmed);
    const direct = new Map<CountryEntry, CountryMatchTier>();
    if (numeric) {
      const entry = this.countriesByCode.get(Number(trimmed));
      if (!entry) return [];
      direct.set(entry, 0);
    } else {
      this.matchCountryNames(trimmed, direct);
    }
    const { tiers, standsInFor } = this.withPulledInEntries(direct);
    if (numeric) {
      for (const entry of tiers.keys()) {
        if (!direct.has(entry) && !standsInFor.has(entry)) tiers.set(entry, 1);
      }
    }
    const today = todayIso();
    return Array.from(tiers)
      .filter(
        ([entry]) =>
          (roleFilter !== 'reporter' || entry.validAsReporter) &&
          (roleFilter !== 'partner' || this.isPartnerCode(entry.id)),
      )
      .sort(
        ([a, tierA], [b, tierB]) =>
          tierA - tierB ||
          Number(b.validAsReporter) - Number(a.validAsReporter) ||
          Number(isExpired(a, today)) - Number(isExpired(b, today)) ||
          a.name.localeCompare(b.name) ||
          a.id - b.id,
      )
      .map(([entry]) => {
        const source = standsInFor.get(entry);
        return source ? { ...entry, standsInFor: source } : entry;
      });
  }

  private matchCountryNames(query: string, direct: Map<CountryEntry, CountryMatchTier>): void {
    const q = normalizeCountryText(query);
    // Every name contains the empty string, so an empty key would match the whole catalog.
    if (q === '') return;
    const dottedCode = dottedInitialismCode(q);
    const exactQuery = dottedCode ?? q;
    const afterThe = dottedCode === undefined ? stripLeadingThe(q) : undefined;
    const theExactQuery =
      afterThe !== undefined && !afterThe.includes(' ') && !afterThe.includes('.')
        ? afterThe
        : undefined;
    // Bare ST is an ISO-2 query with its original name and note substring matches.
    const nameQuery = dottedCode ?? (q === 'st' ? '' : foldCountryName(q));
    for (const entry of this.countriesByCode.values()) {
      const tier = countryMatchTier(
        entry,
        exactQuery,
        nameQuery,
        dottedCode !== undefined,
        theExactQuery,
      );
      if (tier !== undefined) direct.set(entry, tier);
    }
    const aliasCode =
      COUNTRY_ALIASES.get(exactQuery) ??
      (nameQuery !== '' ? COUNTRY_ALIASES.get(nameQuery) : undefined);
    const aliasTarget = aliasCode === undefined ? undefined : this.countriesByCode.get(aliasCode);
    if ([...direct.values()].includes(0)) return;
    if (aliasTarget) {
      direct.set(aliasTarget, 0);
      return;
    }
    if (!nameQuery || dottedCode) return;
    // Keep parent reporters from coverage notes. The two Congos are distinct reporting areas.
    const congo = nameQuery === 'republic of congo' || nameQuery === 'rep of congo';
    if (
      direct.size &&
      !congo &&
      nameQuery !== 'puerto rico us' &&
      nameQuery !== 'svalbard jan mayen'
    )
      return;
    this.officialNames ??= officialNameIndex(this.countriesByCode.values());
    if (congo) direct.clear();
    for (const code of this.officialNames(nameQuery) ?? []) {
      const entry = this.countriesByCode.get(code);
      if (entry) direct.set(entry, 0);
    }
  }

  /**
   * The direct matches plus the entries they pull in, each pulled-in entry at the best tier of a
   * match that pulled it in: the entries sharing a match's ISO-3 identity, and a match's
   * `PUBLISHED_UNDER` target, recorded in `standsInFor` against that match. ISO-2 codes were
   * reassigned between entities, so they never pull anything in. One hop: a pulled-in entry pulls
   * in nothing further.
   */
  private withPulledInEntries(direct: ReadonlyMap<CountryEntry, CountryMatchTier>): {
    tiers: Map<CountryEntry, CountryMatchTier>;
    standsInFor: Map<CountryEntry, CountryEntry>;
  } {
    const iso3Tiers = new Map<string, CountryMatchTier>();
    const tiers = new Map(direct);
    const standsInFor = new Map<CountryEntry, CountryEntry>();
    for (const [entry, tier] of direct) {
      if (entry.iso3 !== undefined) keepBestTier(iso3Tiers, entry.iso3, tier);
      const target = this.publishedUnderTarget(entry);
      if (target) {
        keepBestTier(tiers, target, tier);
        standsInFor.set(target, entry);
      }
    }
    for (const entry of this.countriesByCode.values()) {
      const tier = entry.iso3 === undefined ? undefined : iso3Tiers.get(entry.iso3);
      if (tier !== undefined) keepBestTier(tiers, entry, tier);
    }
    return { tiers, standsInFor };
  }

  /**
   * Search HS codes by keyword or code, ranked by `rankCatalogMatches`. A dotted, spaced, or
   * hyphenated code ("0901.11") compares without its separators.
   */
  searchHsCodes(query: string): HsCode[] {
    return rankCatalogMatches(this.hsByCode, query, 'hs');
  }

  /** Search EBOPS categories by keyword or code, ranked by `rankCatalogMatches`; codes keep dots. */
  searchEbopsCategories(query: string): EbopsCategory[] {
    return rankCatalogMatches(this.ebopsByCode, query);
  }

  /**
   * Fetch one reference catalog and parse it row by row. A row failing the schema is dropped and
   * logged with its position; fewer than half valid rows throws `SerializationError`, since that
   * is schema drift rather than a stray row. An empty catalog is returned as-is.
   */
  private async fetchJson<T>(
    filename: string,
    schema: z.ZodType<T>,
    signal?: AbortSignal,
    deadlineMs = 120_000,
  ): Promise<T[]> {
    const text = await withRetry(
      async ({ signal: attemptSignal }) => {
        const url = `${REFERENCE_BASE}/${filename}`;
        const ctx = requestContextService.createRequestContext({
          operation: `ComtradeReferenceService.fetchJson`,
          additionalContext: { filename },
        });
        const response = await fetchWithTimeout(url, FETCH_TIMEOUT_MS, ctx, {
          signal: attemptSignal,
        });
        const text = await response.text();
        if (/^\s*<(!DOCTYPE\s+html|html[\s>])/i.test(text)) {
          throw new Error('Reference endpoint returned HTML — service may be unavailable.');
        }
        return text;
      },
      {
        operation: `ComtradeReferenceService.fetchJson:${filename}`,
        baseDelayMs: 2000,
        deadlineMs,
        ...(signal && { signal }),
      },
    );
    // A fully read invalid payload is deterministic; only request/body I/O belongs in retry.
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (cause) {
      throw serializationError(
        'Comtrade returned a malformed reference catalog. Retry later.',
        { filename },
        { cause },
      );
    }
    const entries =
      parsed !== null && typeof parsed === 'object' && 'results' in parsed
        ? parsed.results
        : parsed;
    if (!Array.isArray(entries)) {
      throw serializationError('Comtrade returned invalid reference entries. Retry later.', {
        filename,
      });
    }
    const rows: T[] = [];
    const droppedRows: { index: number; issues: string[] }[] = [];
    let firstError: z.ZodError | undefined;
    entries.forEach((entry, index) => {
      const result = schema.safeParse(entry);
      if (result.success) {
        rows.push(result.data);
        return;
      }
      firstError ??= result.error;
      droppedRows.push({
        index,
        issues: result.error.issues.map(
          (issue) => `${issue.path.map(String).join('.') || '(row)'}: ${issue.message}`,
        ),
      });
    });
    if (rows.length * 2 < entries.length) {
      throw serializationError(
        'Comtrade returned invalid reference entries. Retry later.',
        { filename, invalidRowCount: droppedRows.length, rowCount: entries.length },
        { cause: firstError },
      );
    }
    if (droppedRows.length > 0) {
      logger.warning(
        `Dropped ${droppedRows.length} invalid row(s) from ${filename}; serving the other ${rows.length}.`,
        requestContextService.createRequestContext({
          operation: 'ComtradeReferenceService.fetchJson',
          additionalContext: { filename, droppedRows },
        }),
      );
    }
    return rows;
  }
}

let _service: ComtradeReferenceService | undefined;

/** Initialize the reference service. Call once from createApp() setup(). */
export function initComtradeReferenceService(
  config: AppConfig,
  storage: StorageService,
): ComtradeReferenceService {
  _service = new ComtradeReferenceService(config, storage);
  return _service;
}

/** Access the initialized reference service. Throws if not initialized. */
export function getComtradeReferenceService(): ComtradeReferenceService {
  if (!_service) {
    throw new Error(
      'ComtradeReferenceService not initialized — call initComtradeReferenceService() in setup()',
    );
  }
  return _service;
}
