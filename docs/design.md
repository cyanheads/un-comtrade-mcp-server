# UN Comtrade — Design

## MCP Surface

### Tools

| Name | Description | Key Inputs | Annotations |
|:-----|:------------|:-----------|:------------|
| `comtrade_lookup_countries` | Resolve names, official variants, aliases, ISO alpha codes and numeric codes to Comtrade numeric identities, preserving reporter/partner roles, group status, notes, and validity dates. Alongside raw matching, name matching folds case, accents, `&`, `and`, `the`, hyphens, periods, apostrophes, and whole-word St/St. spelling; literal ISO queries retain precedence. Numeric queries of up to three digits lead with the requested code (except 158). Exact name matches precede substrings, then reporter-valid and current entries, name, and code. ISO-3 siblings and the Taiwan goods identity (490 for 158) accompany matches; services partner guidance uses 158. A role mismatch names the excluded areas and how to retrieve them. World partner 0 needs no lookup. | `query: string`, `role?: "reporter"\|"partner"\|"any"`, `include_groups?: boolean` | `readOnlyHint`, `openWorldHint: false` |
| `comtrade_search_commodities` | Find HS, SITC, or BEC codes by normalized code (dots, spaces, hyphens; plus leading `HS` prefix for HS classifications `HS`/`H0`–`H6`), contiguous description, or all query terms in any order (folding accents, curly quotes, Unicode dashes, `&`/`and`, `/` splitting, and edge punctuation). Default HS discovery includes historical codes, H0–H6 membership tags, and available parent context for codes absent from H6; explicit editions retain their own descriptions. Returns native levels, parent, leaf status, and `recommendedQueryCode`, paged by `limit`/`offset` with `nextOffset`. A query without letters or digits is rejected. | `query: string`, `classification?: "HS"\|"H0"–"H6"\|"S1"–"S4"\|"SS"\|"B4"\|"B5"`, `aggr_level?: 1–6`, `limit?: number`, `offset?: number` | `readOnlyHint`, `openWorldHint: false` |
| `comtrade_get_trade_flows` | Fetch bilateral trade flow records — the primary data retrieval tool. Returns trade value in USD (`primaryValue` — FOB for exports, CIF for imports when available and otherwise FOB), quantity, net weight, unit value per kg, and period/commodity/partner metadata for each row. Accepts single/quoted or array reporter codes, multiple partners, periods, flows and commodity codes per call. For example, pass `partner_code: 0` to get totals aggregated across all partners. Preview uses one paced request per served period, with a 500-record cap per response. | `reporter_code?: number or number[]`, `flow_code: string or string[]`, `period: string[]`, `partner_code?: number or number[]`, `cmd_code?: string[]`, `classification?: string`, `freq?: "A"\|"M"`, `limit?: number`, `offset?: number` | `readOnlyHint` |
| `comtrade_get_trade_balance` | Compute the trade balance for a country over one or more periods — total exports minus total imports — with optional commodity filter whose codes must not overlap. Computes each period and partner separately, combines bounded preview reads, batches authenticated periods, and returns the export value, import value, per-period missing commodity selectors, and, when both flows have complete known values, the signed balance (USD) and coverage ratio. Note: mirror asymmetry is common — balance reflects values as reported by this country. | `reporter_code: number`, `period: string[]`, `partner_code?: number or number[]`, `cmd_code?: string[]`, `classification?: string`, `freq?: "A"\|"M"` | `readOnlyHint` |
| `comtrade_get_top_partners` | Rank trading partners for a reporter by trade value for a given commodity and flow direction. Returns the top N partners sorted by descending value plus top-level `classificationCode` when uniform — answers "who does country X mainly export product Y to?" for a single period. | `reporter_code: number`, `flow_code: "M"\|"X"`, `period: string`, `cmd_code?: string`, `classification?: string`, `limit?: number` | `readOnlyHint` |
| `comtrade_get_top_services_partners` | Rank eligible partners in an annual EBOPS series. The default total selection queries `200,S` once and uses the total for the returned scheme. `sharePercent` divides by the eligible partner sum before `limit`; when the single response carries an unambiguous positive World total (0 extra calls), returns `worldValueUsd`, `partnerCoverageOfWorldPercent`, and per-partner `shareOfWorldPercent`, with `< 100%` / `> 100%` warnings in `coverageNotice`. | `reporter_code`, `flow_code`, `period`, `service_code?`, `classification?`, `limit?` | `readOnlyHint` |
| `comtrade_get_top_reporters` | Rank eligible retrieved reporting areas for one goods commodity, flow, period, and World or bilateral partner, carrying per-row `classificationCode`. Excludes overlapping reporting groups, retaining 490. Totals precede the display limit; subset HS queries surface `reportersInOtherEditions` with aligned `reporterCodes` and `reporterDescs` (null for unknown names); incomplete retrieval or unresolved values/identities withhold ranks and shares. | `flow_code: "M"\|"X"`, `period: string`, `cmd_code?: string`, `classification?: string`, `partner_code?: number`, `limit?: number` | `readOnlyHint` |
| `comtrade_get_top_commodities` | Rank HS chapters or headings, or drill into a selected chapter/heading at a deeper level. Six-digit rankings require a parent. Shares use matching TOTAL for unscoped requests and the reported parent for drill-downs. Residual codes are marked, and incomplete retrieval withholds ranks and shares (and does not claim empty trade on zero categories). | `reporter_code: number`, `flow_code: "M"\|"X"`, `period: string`, `aggr_level?: 2\|4\|6`, `parent_code?: string`, `partner_code?: number`, `limit?: number` | `readOnlyHint` |
| `comtrade_get_data_availability` | Check which reporter/period/classification combinations have published data before constructing expensive queries. Accepts a single, quoted, or array `reporter_code` and one period or a list at the same frequency (reporting `reportersWithoutRecords` before paging). Lists each reporter's newest periods first, with period, classification, record count, release dates, and optional `reportingBasis` via `include_reporting_basis=true` (`getMetadata`). Call this before querying recent periods — annual data is typically published 3–12 months after the reference year. | `reporter_code?: number or number[]`, `period?: string or string[]`, `freq?: "A"\|"M"`, `type_code?: "C"\|"S"`, `classification?: string`, `include_reporting_basis?: boolean`, `limit?: number`, `offset?: number` | `readOnlyHint` |
| `comtrade_get_services_trade` | Fetch annual international trade-in-services data: EB as reported (each reporter-period in its own EB10, EB10S, or EB02 scheme) by default, or UN Comtrade's converted EB10/EB02 series. Same bilateral structure as goods trade: returns flow value in USD, period, reporter/partner/category metadata, each row's classification and original/converted status, and `periodsWithoutRecords` for partial series. Use `comtrade_list_service_categories` to find the right service code and its scheme before querying. | `reporter_code: number`, `flow_code: M, X or a list of both`, `period: string[]`, `partner_code?: number or number[]`, `service_code?: string or string[]`, `classification?: "EB"\|"EB10"\|"EB02"`, `limit?: number`, `offset?: number` | `readOnlyHint` |
| `comtrade_list_service_categories` | List service trade categories from the combined EB catalog. Returns category codes, descriptions, parent codes, and `schemes` tags naming the EBOPS scheme catalogs (EB10, EB10S, EB02) that list each code. Match exact codes, code prefixes, contiguous description phrases, then descriptions containing every query term in any order (folding accents, curly quotes, Unicode dashes, `&`/`and`, `/` splitting, and edge punctuation). Codes keep their dots. Browse by trimmed `parent_code` (whitespace-only behaves as omitted) or page with `limit`, `offset`, and `nextOffset`. | `query?: string`, `parent_code?: string`, `limit?: number`, `offset?: number` | `readOnlyHint`, `openWorldHint: false` |

### Resources

| URI Template | Description | Pagination |
|:-------------|:------------|:-----------|
| `comtrade://countries` | Complete list of all country/area codes — both reporters and partners — with M49 numeric codes, ISO identifiers, `validAsReporter` flag, and group membership. Bundled from reference data at startup. | No (static list) |
| `comtrade://hs-classification/{level}` | Combined HS discovery hierarchy with historical codes and ordered H0–H6 membership at the requested level: `2` (98 codes), `4` (1 266 codes), or `6` (6 897 codes); the level-0 `TOTAL` is in none of them. If edition indexes are unavailable, the resource returns the base hierarchy with a reference notice. | No |

### Prompts

None planned — this is a data-only server; the query/analysis framing is better left to the calling agent.

---

## Overview

`un-comtrade-mcp-server` wraps the UN Comtrade API v2 (`comtradeapi.un.org`) to give agents structured access to international merchandise and services trade statistics. The dataset covers ~200 countries and areas from 1962 to the present with commodity detail down to the 6-digit HS level.

**Deployment** — stdio and Streamable HTTP are supported, including the public keyless preview instance documented in README.md. Self-hosted instances can configure a subscription key for authenticated requests. Use of UN Comtrade data remains subject to its license agreement.

The server solves two friction points that make Comtrade hard to use programmatically: (1) HS code opacity — agents don't know numeric commodity codes; `comtrade_search_commodities` bridges keyword intent to code; (2) code/name resolution — country names don't map trivially to Comtrade M49 numeric codes; the lookup tools handle that.

---

## Requirements

- Optional `COMTRADE_SUBSCRIPTION_KEY` is passed via header `Ocp-Apim-Subscription-Key` on authenticated endpoints.
- The public preview endpoint (`public/v1/preview`) works without a key and is limited to 500 records per upstream request. Without a configured key, data tools use this endpoint.
- A subscription key selects authenticated access; retrieval defaults and limits depend on UN Comtrade and the subscription. The tools do not request a numeric keyed retrieval size.
- Reference data (reporter/partner lists, HS classification, EBOPS categories) is served from static JSON files (`comtradeapi.un.org/files/v1/app/reference/`) without authentication — no key required for lookup tools.
- Data response fields: `primaryValue` (USD), `fobvalue`, `cifvalue` (either can appear on either flow), `qty`, `netWgt`, `grossWgt`. Many fields are `null` in the preview endpoint — codes are present but `*Desc` fields are omitted. UN Comtrade sends `0` for what it does not report; the service omits those (see Output Schema Notes).
- Rate limiting: 429 responses must trigger exponential backoff with retry.
- Use UN Comtrade data in accordance with its license agreement.

---

## Services

| Service | Wraps | Used By |
|:--------|:------|:--------|
| `ComtradeDataService` | `data/v1/get` and `public/v1/preview` trade data endpoints | `comtrade_get_trade_flows`, `comtrade_get_trade_balance`, `comtrade_get_top_partners`, `comtrade_get_top_reporters`, `comtrade_get_top_commodities`, `comtrade_get_services_trade`, `comtrade_get_top_services_partners` |
| `ComtradeReferenceService` | `files/v1/app/reference/*.json` static reference files | `comtrade_lookup_countries`, `comtrade_search_commodities`, `comtrade_list_service_categories`, country and HS resources |
| `ComtradeMetaService` | `public/v1/getDA` availability and `public/v1/getMetadata` reporting basis | `comtrade_get_data_availability`, HS edition checks and SITC coverage guidance on goods flows, balances and rankings |

Countries, the combined HS discovery catalog, and combined EB references load at startup and remain in memory. Historical HS, SITC, BEC, quantity-unit, and EB10/EB10S/EB02 scheme references load on first use. Only successful lazy loads are cached; each caller retains its own cancellation boundary. Data and meta services make per-request calls with retry/backoff.

Reference files parse row by row: a row that fails its schema is dropped and logged with its position, and a file with fewer than half its rows valid fails as schema drift. An empty startup catalog stops startup rather than answering every lookup with nothing.

---

## Config

| Env Var | Required | Description |
|:--------|:---------|:------------|
| `COMTRADE_SUBSCRIPTION_KEY` | No | Azure API Management subscription key from comtradedeveloper.un.org. Without it, tools fall back to the public preview endpoint (500-record cap). |
| `COMTRADE_CLAMP_LIMITS` | No | Defaults to `true`. Set `false` to reject pages above 1,000 and enforce raw array limits of 120 trade periods and 200 goods codes or reporters. |
| `COMTRADE_EXPANDED_SELECTORS` | No | Defaults to `true`. Set `false` to restore scalar partner, service, flow and availability period filters and the original M/X/RM/RX goods flows. The schema is selected before registration so discovery and validation agree. Each use of expanded filters logs and increments `comtrade.selectors.expanded` once per call. |
| `COMTRADE_API_BASE_URL` | No | Override API base URL. Defaults to `https://comtradeapi.un.org`. |

---

## Implementation Order

1. Config (`server-config.ts`) — env var schema, base URL, key injection logic
2. `ComtradeReferenceService` — fetch and index reporters, partners, HS hierarchy, EBOPS on startup
3. Lookup/search tools: `comtrade_lookup_countries`, `comtrade_search_commodities`, `comtrade_list_service_categories`
4. Resources: `comtrade://countries`, `comtrade://hs-classification/{level}`
5. `ComtradeDataService` — authenticated/preview request builder with retry, timeout, key fallback
6. `ComtradeMetaService` — availability endpoint
7. Core data tools: `comtrade_get_trade_flows`, `comtrade_get_data_availability`
8. Derived workflow tools: `comtrade_get_trade_balance`, `comtrade_get_top_partners`, `comtrade_get_top_commodities`
9. Services trade: `comtrade_get_services_trade`, `comtrade_get_top_services_partners`

Each step is independently testable.

---

## Domain Mapping

| Noun | Operations | API endpoint |
|:-----|:-----------|:-------------|
| Country/area | lookup by name, ISO or numeric code (reporters and partners via single tool with role filter) | `files/v1/app/reference/Reporters.json`, `partnerAreas.json` |
| Goods commodity | search by keyword/code, browse HS hierarchy | `files/v1/app/reference/HS.json`, H0–H6, SS/S1–S4 |
| Service category | list, search | `files/v1/app/reference/EB.json`; `EB10.json`, `EB10S.json`, `EB02.json` (loaded on demand for scheme tags) |
| Trade flow (goods) | get by reporter/partner/commodity/period/flow, balance, top-partners, top-reporters, top-commodities | `data/v1/get` (key) / `public/v1/preview` (no key) |
| Trade flow (services) | get by reporter/partner/service-category/period/flow | `data/v1/get` with `typeCode=S` |
| Data availability & metadata | check by reporter(s)/period/classification; optional reporting basis | `public/v1/getDA`, `public/v1/getMetadata` |

---

## Workflow Analysis

`comtrade_get_trade_balance` uses one `flowCode=M,X` preview request per period when the raw selection fits below 500 records. Classic mode constrains transport, customs and second partner to aggregate rows. The bound counts both flows, every served partner and all selected commodities before filtering. Unknown bounds, deep aggregations and selections that could fill the window use split reads. A subscription key gives no known row window, so authenticated calls batch periods separately for each flow.

| # | Call | Purpose |
|:--|:-----|:--------|
| 1 | `flowCode=X` with the chosen partners and commodities | Exports in a split request |
| 2 | `flowCode=M` with the same filters | Imports in a split request |
| — | local computation per partner and period | `balance = exports - imports`, `coverage = exports / imports`, when both flows are present, uncapped and known (coverage additionally requires positive imports) |

Requested `cmd_code` entries must not overlap, since each row would be summed twice: duplicates collapse, and a code beside its sub-code, `TOTAL` beside any other entry, or an `AG<n>` selector beside another selector or a code of another length fails with `overlapping_cmd_codes` before any request. The check spans codes past the 20-code cap.

`comtrade_get_top_partners` uses one trade request and a local sort, with optional coverage checks.

| # | Call | Purpose |
|:--|:-----|:--------|
| 1 | `data/v1/get?reporterCode={r}&cmdCode={code}&flowCode={X\|M}` without partner filter | API returns one row per partner — disaggregated breakdown |
| — | local sort + slice | Sort known `primaryValue` descending, take top N, and return partners with unknown values separately |

`comtrade_get_top_commodities` (TOTAL + edition reference + explicit category requests):

| # | Call | Purpose |
|:--|:-----|:--------|
| 1 | Matching `cmdCode=TOTAL` | Establish the reported HS edition and share denominator for the reporter, partner, flow, and annual/monthly period |
| 2 | Matching edition's reference file | Enumerate chapter or heading codes, including special categories |
| 3 | Explicit code lists in paced chunks | Query every category; recursively split raw-capped chunks, retaining unresolved codes when subdivision cannot establish completeness |
| — | local sort + slice | Rank complete coverage only; shares use matching TOTAL and retrieved-category sums remain separate |

One deadline covers the entire ranking workflow. Without a parent, a reference or TOTAL failure permits a disclosed aggregate-selector fallback; it does not establish completeness. A successful uncapped `TOTAL` or `TOTAL,<parent>` response with zero upstream rows ends either workflow with a confirmed empty HS result (`coverageComplete: true`). When `coverageComplete: false` yields zero categories, the notice and `coverageNotice` explain that empty trade could not be established and preserve `missingCodes`, reserving "No commodity data found" for `coverageComplete: true`. Partial category retrieval keeps available values without ranks or shares. A failed initial parent request or scoped reference lookup propagates its error. Caller cancellation and invalid input propagate.

For a `parent_code` drill-down, the initial request also asks for the parent value. The matching edition defines the descendant code universe; only those codes are retrieved. A missing edition or catalog never falls back to an unscoped ranking. A known parent with no returned value permits complete child rankings but no shares; the reported parent denominator stays separate from the child sum, with no allocation of any remainder. Catalogued `999999` and historical `9999AA` retain residual status at level 6.

---

## Design Decisions

**No `comtrade_get_tariffline` tool.** Tariffline data (national tariff-line level, more granular than 6-digit HS) is premium-only and requires a separate endpoint. The 6-digit HS level covers the vast majority of agent workflows. Tariffline can be added post-launch if there is demand.

**Single `comtrade_lookup_countries` vs. separate reporter/partner tools.** Reporter and partner code lists are not identical — regional groupings are valid as partners but not as reporters. Rather than two near-identical lookup tools, a single tool with a `role` filter and a `validAsReporter` flag on results handles both dimensions. Agents making a query with reporter+partner still make two lookups, but from one tool — the cognitive surface is smaller and the distinction between valid reporters and partner-only areas is surfaced in the data, not in the tool name.

**Subscription key is env-var-only — no per-call parameter.** The per-call `subscription_key` parameter was dropped from data tools. Users with a key set it in the env; tools fall back to the public preview endpoint without one. The "multiple keys" scenario is too niche to justify the confusion of a per-call override showing up as a parameter in tool descriptions. If a multi-key scenario arises, it can be addressed with a `comtrade_set_subscription_key` session tool.

**`comtrade_get_trade_trend` dropped — covered by `comtrade_get_trade_flows`.** `comtrade_get_trade_flows` already accepts `period: string[]` and returns one record per period. A separate trend tool would do the same thing with a sort applied. The description of `comtrade_get_trade_flows` makes clear the multi-period array input serves time-series workflows.

**`comtrade_get_top_commodities` added.** The partner-ranking tool (`comtrade_get_top_partners`) has no symmetric commodity-ranking counterpart. "What does Germany mainly export?" is an equally common workflow and was absent from the original surface.

**Multi-period and reporter inputs.** Authenticated requests preserve comma-separated periods. Preview accepts one period per request, so the service makes sequential requests and merges their records/counts. One shared pacer serializes export/import and other preview work with at least 4 seconds between starts, including retries (UN Comtrade refuses keyless starts within about 3 seconds of the last it accepted). One 52-second deadline covers every period, attempt, backoff, and queued start of a tool call, so a keyless call starts at most 8 requests: 8 periods for flows, services and combined balances, 4 for split balances. Authenticated calls batch up to 12 periods into one request. Repeated periods and commodity codes are dropped before the caps, so they take no slot. Reporter arrays retain scalar compatibility; omitting the reporter requires an explicit partner. Deduplication includes reporter, period, partner, flow and commodity identity, preserving each reporter's records. Raw cap flags merge by OR, never by combined count. Cancellation stops queued and later work. Periods past the cap, and periods whose requests are rate limited, end in a UN Comtrade 5xx (a 504 included, a 501 excepted) or network failure after their retries, or run out of time, come back in `unservedPeriods` with a notice beside the completed ones (balance counts a period only when both flows complete); later periods are still requested after a failure. The call fails only when no period completes, with the highest-ranked reason among its failures: `rate_limited`, then `upstream_unavailable` (`ServiceUnavailable`, hint to wait a minute and retry, or the server's stated wait with `retryAfter` when it states one past a minute), then `deadline_exceeded`. An authenticated call sends every period in one request per flow selection, so any such failure fails it. Upstream validation errors, a 501, and malformed responses fail the call.

**Bounded read work.** Trade period and code arrays accept up to 1,000 raw entries by default, serving the first 8 distinct periods keyless (4 for split balances, 12 authenticated) and 20 distinct codes, and naming the remaining inputs on both result surfaces. Reporter arrays on trade flows accept the same raw limit (scalar codes also accept quoted non-negative integer strings), deduplicate before serving 20, and name unserved reporters; served reporters that return no rows are named in `reportersWithoutRecords` with their reference status and, for a partner-only, expired, or out-of-period code (evaluated against in-memory `entryEffectiveDate`/`entryExpiredDate`, zero extra calls), the reporter-valid code to query instead: the ISO-3 sibling valid in the requested periods (250 → 251, 356 → 699, 840 → 841 in 1970 or 842 in 2023) or the code UN Comtrade publishes its goods trade under (158 → 490) (omitted when a response is truncated, since a capped response can hide a reporter's rows). Availability accepts a single, quoted, or array `reporter_code` deduplicated with no 20-reporter cap, computing `reportersWithoutRecords` before paging. Output-only limits are page sizes or exact slices, never "return all": commodity search and service categories page with `limit`/`offset`/`nextOffset`, and rankings return the top `limit` entries while `totalPartners`/`totalCommodities` and the value totals count everything retrieved. Availability uses a stable dataset sort and explicit limit/offset pagination after fetching the matching upstream list; a small page reduces response size, not upstream read work.

Goods and services breakdowns sort normalized records by period, reporter, partner and category, using the remaining row fields to resolve ties. Sorting the full set before slicing makes continuation reproducible when UN Comtrade changes row order. `offset` and `nextOffset` count normalized rows. `totalCount`, coverage notices and the preview cap describe the full retrieval. Each page re-fetches the upstream periods. The default page is 25 records and the maximum is 1,000. When a page holds 2 or more rows with both invariant and varying fields, `formatTradePage` hoists values identical on every row above the markdown table in `content[]` (`**Same on every row:** ...` in schema field order) while keeping `structuredContent` unchanged.

Partner and service lists retain the first 20 distinct codes and disclose the rest in `unservedPartners` and `unservedServiceCodes`. Flows are deduplicated independently. Check for missing partners, services and flows before paging and suppress those absence claims on a capped or failed retrieval. Goods subflows can overlap the totals and each other.

**Edition-aware descriptions and units.** Goods flows and balances accept B4/B5 (Broad Economic Categories), S1–S4 and SS in addition to HS editions. Commodity search loads the selected reference and preserves its native aggregation levels; the HS `TOTAL` is level 0 and no `aggr_level` filter returns it. Trade enrichment uses each row's actual classification, prefers supplied descriptions, and never substitutes the current HS catalog for an unknown historical edition. Quantity-unit references resolve numeric unit codes. Missing quantities paired with unit `-1` omit the placeholder code and abbreviation. Reported zeros in real units retain their unit metadata. Reference outages preserve values and emit `referenceNotice`; caller cancellation propagates. Each lazy load is bounded to 10 seconds including retries, inside the data request's shared deadline.

**HS discovery retains historical codes.** Default HS search enriches only the selected page with H0–H6 catalog membership; code reuse does not establish equal meaning. For a code absent from H6, the default catalog's immediate parent description supplies context when available. Auxiliary catalog failures preserve the page without edition-derived fields and disclose unavailable catalogs. Edition membership and parent context are specific to default HS discovery. HS, SITC, BEC, and EB searches fold accents, curly quotes, Unicode dashes, and `&`/`and`, split any-order terms on whitespace and `/`, and trim edge punctuation; HS classifications (`HS`, `H0`–`H6`) also strip a leading `HS` prefix. Country-name normalization folds `&`, `and`, `the`, hyphens, periods, apostrophes, and whole-word `St`/`St.` alongside raw matching while preserving literal ISO lookup.

For a missed phrase, try folded hyphens as spaces within the same level or resolved EB parent before slicing pages. Literal results win. On a remaining miss, individual counts show which terms occur in scope without inventing synonyms. Country lookup can match complete reordered names and explicit aliases, preserving qualifiers that distinguish political entities.

**Missing selectors, per-period gaps, and HS edition diagnosis.** Goods flows and balance return top-level `cmdCodesWithoutRecords` for explicit served selectors absent from every completed, nontruncated period. Flows also emit `periodGaps` for completed periods missing records for served reporters or selectors that returned rows in other completed periods (or for another served reporter); balance adds `periods[].cmdCodesWithoutRecords` for selectors absent from both flows of an individual completed period that still returned other rows; services trade emits `periodsWithoutRecords` beside the shared EB scheme/availability notice when some completed periods return no rows. AG selectors match their expanded native level; zero-value rows count as records. Balance checks either flow of each retained period without changing `cmdCodes`. For as-reported `HS` queries across flows, balance, and top partners, unlisted explicit codes are diagnosed against each `(reporter, period)`'s published HS edition — reusing unambiguous `H0`–`H6` editions from returned rows before one batched HS `getDA` lookup for unexplained pairs (skipping partner-only reporters) and a separate SITC check for pairs without HS coverage — and redirected to `comtrade_search_commodities`. When `reporter_code` is omitted on `comtrade_get_trade_flows` for a code listed only in a proper subset of `H0`–`H6`, a notice based on the edition catalogs warns that reporting areas on other editions cannot appear.

For a completed gap, check the reference dates for that period and role alone. A code valid for another year might obscure the historical sibling. A suggestion identifies a code to check and gives no assurance of publication. Services keep `periodsWithoutRecords` as strings with guidance in the notice.

**Keyless HS editions.** Explicit H0–H6 trade-data requests fail with a capability reason and recovery guidance because the preview endpoint does not support populated edition queries. `HS` remains as-reported data, not an automatic conversion. Reference discovery and availability keep their explicit-edition support.

**Input grammar and upstream validation.** Normalize surrounding whitespace and supported casing, including the goods `classification` (default `HS`) and the services `classification` (default `EB`; blank means `EB`). Annual periods use YYYY; monthly periods use YYYYMM with calendar-valid months. An omitted `freq` is inferred from the period length (annual when no period is given); mixed lengths are rejected, and an explicit `freq` must match. Services remain annual-only. Commodity grammar retains TOTAL, aggregation selectors, numeric codes, H0's legacy `9999AA`, and SITC memorandum codes with trailing `X`; unknown well-formed codes can return empty results. Availability classification identifiers remain open to upstream-supported values, including B4 and B5. Blank commodity entries are omitted. HTTP 400 errors expose only recognized validation details with a stable reason and recovery; malformed response envelopes fail rather than becoming empty data.

**Availability classification, dates, and reporting basis.** Omitted/blank classification resolves C→HS and S→EB. Explicit values win; malformed identifiers yield one classification-specific validation issue. An omitted `freq` is inferred from `period`, annual when `period` is omitted too. Optional `firstReleased` and `lastReleased` retain upstream strings independently; revision dates are never aliased to an unsupported `publicationDate` field. An offset past a nonempty matching set returns a shared structured/text notice naming the largest usable offset. Optional `include_reporting_basis` (default `false`) queries `public/v1/getMetadata` (`HS` for goods, `EB` for services, plus an `SS` fallback for unmatched goods rows under `SS`/`S1`–`S4`/`B4`/`B5`) for the page's reporters and periods, attaching `reportingBasis` (`tradeSystem`, `importValuation`, `exportValuation`, `importPartnerAttribution`, `exportPartnerAttribution`, `publications`) matched by exact 17-digit `datasetCode` string (or sole `(reporterCode, period)` fallback). Metadata fetch failures preserve the availability page with a notice while propagating caller cancellation.

Availability period lists use the same frequency throughout. Compare distinct reporter and period pairs before paging. Wholly absent reporters in a list go in `reportersWithoutRecords` instead of repeated `periodGaps`. For goods `SS`, a reporter filter can yield mixed classifications, so retain S1–S4 only. Without reporters, merge all four edition responses under one deadline and fail the primary request if any fails. Leave the metadata fallback unfiltered.

For as-reported HS, the advisory check compares SITC availability with matching HS records by reporter and period. It distinguishes original datasets from conversions and preserves the primary answer with a notice on failure. An unfiltered availability browse gives a pointer to SITC instead of enumerating the whole history.

**Bilateral totals and partner identity.** Balance uses the same partner for exports and imports. A scalar or omitted partner keeps the top-level identity. A list puts the partner on each period entry to keep missing flows and commodity gaps independent. Goods queries with an explicit partner retain the top-level transport/customs/secondary-partner aggregate before arithmetic, preventing overlapping dimension rows from being added together. Empty results use in-memory `entryEffectiveDate`/`entryExpiredDate` (zero extra calls) to identify period-aware counterpart codes for partner-only, expired, and out-of-period reporters and partners (356 → 699, 840 → 841 in 1970 or 842 in 2023, Taiwan goods 158 → 490). Services uses Taiwan partner 158; an empty request for partner 490 points to 158 while retaining coverage guidance, without inferring a Taiwan services reporter. Goods and services responses with an omitted partner filter or an explicit list warn when World overlaps other returned partners; the remaining breakdown may still be partial or contain aggregates.

**Partner rankings accept one commodity.** TOTAL or one HS/SITC code gives one comparable value per partner. AG selectors span multiple commodities and are rejected before retrieval rather than double-counted in partner shares. Top-level `classificationCode` reports the actual returned edition when uniform across retrieved rows.

**Reporter rankings are a separate entity view.** `comtrade_get_top_reporters` omits the reporter and supplies an explicit partner in one data-service request. Keeping it separate from partner rankings preserves one row type per tool. World and known overlapping groups are excluded, except 490, which reports a distinct goods area. Each row carries `classificationCode` when supplied; one matching value is retained per reporter and conflicts stay unresolved. Totals and shares describe eligible retrieved areas before the display limit, never guaranteed global coverage. On an uncapped empty result, a period-aware partner counterpart hint precedes other notices in `coverageNotice`. For as-reported `HS` queries on a code listed only in a proper subset of `H0`–`H6`, a single `getDA` call groups eligible non-group areas (keeping 490) published in other HS editions into `reportersInOtherEditions` and discloses the omission in `coverageNotice`. Unknown identities and missing classification metadata remain visible with caveats; detected incomplete retrieval or unresolved values/identities withhold ranks and shares.

**`cmdCode=TOTAL` for country-level aggregates.** The API special-cases `TOTAL` to return the sum across all commodities. Tools that don't require commodity detail default to `TOTAL` rather than fetching and summing all HS codes client-side.

**Reference data preloaded at startup — trade flow data is not cached.** Loading country, HS, and EBOPS references into in-memory indexes avoids per-request fetches and enables keyword search. Trade flow query results are not cached or stored by these services; each call fetches data from UN Comtrade.

**Services trade as a separate tool.** Goods and services trade use the same `data/v1/get` endpoint but diverge in classification code scheme (HS vs. EBOPS) and conceptual framing. A single "get trade data" tool with a `type` enum would be valid but would obscure the classification lookup step — users of the services tool need `comtrade_list_service_categories`, not `comtrade_search_commodities`. The split makes the prerequisite chain unambiguous.

Services retrieval defaults to `EB`, which serves each reporter-period in the scheme it was reported in, and exposes the row's actual classification with `isOriginalClassification`. `EB10` and `EB02` select UN Comtrade's conversions of other schemes into that one; `EB10S` has no converted series, so it is rejected and its rows are served only under `EB`. The EB reference includes numeric and alphabetic schemes, tagged per category from the lazily loaded scheme catalogs; code `3` means transport and `SA` manufacturing services. Omitting `service_code` returns every reported category at mixed levels (totals `200` for EB10/EB02, `S` for EB10S, beside their components), which callers must not sum. On an uncapped empty result, a scalar area correction takes priority. Partner lists and Taiwan services keep scheme guidance alongside the correction. Scheme guidance names any known schemes for the requested codes, routes to availability with `classification: "EB"`, and suggests applicable conversions. Imports are debits and exports credits from the reporter's perspective. Services availability uses the same EB default. When supplied, the dataset's original-classification flag identifies as-reported and converted series.

---

## Output Schema Notes

Key fields returned by data tools (implementer reference):

| Field | Type | Meaning |
|:------|:-----|:--------|
| `primaryValue` | number (USD) | The main trade value — FOB for exports, CIF for imports when available and otherwise FOB. Inspect the reported `cifvalue` and `fobvalue` fields to identify the basis of a row. |
| `fobvalue` | number, optional | Free-on-board value when supplied; either valuation can appear on either flow. A `0` beside a positive `primaryValue` means not reported and is omitted. |
| `cifvalue` | number, optional | Cost-insurance-freight value when supplied; either valuation can appear on either flow. A `0` beside a positive `primaryValue` means not reported and is omitted. |
| `qty` / `netWgt` / `grossWgt` | number, optional | Quantity in commodity-specific units / net and gross weight in kg. Upstream nulls are omitted, as are a `qty` of `0` with unit code `-1` and a weight of `0` beside a positive `primaryValue`: absent means not reported. A `0` in a real unit is a measurement. |
| `unitValueUsdPerKg` | number, optional | On goods flows only, `primaryValue / netWgt` for known value and positive net kg. Retains full precision, the trade valuation basis and any weight estimation caveat. |
| `qtyUnitCode` / `qtyUnitAbbr` | number / string, optional | Unit for `qty`. Omit both when the unit is `-1` and the quantity is absent or a placeholder zero. |
| `altQty` / `altQtyUnitCode` / `altQtyUnitAbbr` | number / number / string, optional | Alternate quantity and unit. An absent or zero alternate quantity paired with unit `-1` omits all three fields. A zero in a real unit is preserved. |
| `isQtyEstimated` / `isNetWgtEstimated` | boolean, optional | Independent estimation flags, preserving false and absence. |
| `classificationCode` | string, optional | Actual classification returned on the upstream row. |
| `isOriginalClassification` | boolean, optional | On goods and services trade rows and availability datasets, `true` identifies the reporter's classification and `false` identifies a UN conversion. Omitted when unknown. |
| `cmdCode` | string | HS, SITC, BEC, or EBOPS code (or `"TOTAL"`). Descriptions use the selected classification; supplied upstream descriptions win. |
| `reporterCode` / `partnerCode` | number | M49 numeric codes. Join names from reference cache. |
| `isReported` | boolean, optional | UN Comtrade's `isReported` flag on goods and services rows. `false` does not mean estimated: with `isAggregate: true` it is a sum of more detailed records; `false` with `isAggregate: false` also occurs (mostly in older data) without UN Comtrade stating why. Use `isQtyEstimated` and `isNetWgtEstimated` for estimates. |
| `isAggregate` | boolean, optional | Whether UN Comtrade summed this goods or services row from more detailed records; absent when not supplied. |
| `aggrLevel` | number, optional | Commodity aggregation level from upstream. HS rankings infer missing digit levels and exclude TOTAL/other levels. |

Record and ranking tools expose `truncated` when any raw preview response reaches 500, meaning possible incompleteness. `totalCount` is the sum of upstream counts before filtering, not the full match cardinality. Empty filtered outputs retain cap metadata. Balance withholds derived figures when either flow is capped and reports known sums as partial. Recovery recommends narrowing or authenticated access subject to upstream/subscription limits, never a promised numeric keyed retrieval size.

---

## Known Limitations

- **500-record cap on the preview endpoint.** Preview caps both `count` and `data`. A raw count or row count reaching 500 signals possible incompleteness before filtering, not proof of additional rows. Per-period counts are summed and cap flags merged independently. Narrow the query or use authenticated access subject to upstream/subscription limits.
- **Null `*Desc` fields in preview responses.** The public preview omits text descriptions for reporter, partner, flow, commodity, and unit fields — only codes are returned. The service layer joins these back from the in-memory reference cache before returning results.
- **No bulk download.** The bulk file API (`bulk/v1/get`) is premium-only and designed for full-country annual downloads. It is outside the scope of this server — use the Comtrade Plus UI or the official Python library for bulk workflows.
- **Mirror asymmetry.** Export data reported by country A may not match import data reported by country B for the same bilateral flow — differences in CIF/FOB valuation, timing, re-exports, and country definitions. The `comtrade_get_trade_balance` tool notes this caveat in its output.
- **Data lag.** Annual data is typically published 3–12 months after the reference year; monthly data varies by country. `comtrade_get_data_availability` should be called before querying recent periods.

---

## API Reference

**Base URL:** `https://comtradeapi.un.org`

**Auth header:** `Ocp-Apim-Subscription-Key: {key}` — or pass as `subscription-key` query param.

**URL patterns:**

```
# Authenticated data
data/v1/get/{typeCode}/{freqCode}/{classificationCode}?reporterCode=&partnerCode=&cmdCode=&flowCode=&period=&maxrecords=

# Public preview (no key, 500-record cap)
public/v1/preview/{typeCode}/{freqCode}/{classificationCode}?reporterCode=&partnerCode=&cmdCode=&flowCode=&period=

# Data availability and reporting-basis metadata
public/v1/getDA/{typeCode}/{freqCode}/{classificationCode}?reporterCode=&period=
public/v1/getMetadata/{typeCode}/{freqCode}/{classificationCode}?reporterCode=&period=

# Reference files (no auth)
files/v1/app/reference/{filename}.json
```

**Key parameters:**

| Param | Values | Notes |
|:------|:-------|:------|
| `typeCode` | `C` (commodities), `S` (services) | |
| `freqCode` | `A` (annual), `M` (monthly) | Monthly: `YYYYMM` periods |
| `classificationCode` | `HS`, `H0`–`H6`, `S1`–`S4`, `SS`, `B4`/`B5`, `EB`/`EB10`/`EB02` | `HS` returns as-reported editions; services data uses EB (default), EB10, or EB02, and services availability defaults to EB |
| `flowCode` | `M`, `X`, `RX`, `RM`, `DX`, `FM`, `MIP`, `MOP`, `XIP`, `XOP` | Goods flows accept one or several. Services flows use M and X. Rankings use a single M or X. |
| `reporterCode` | M49 numeric codes (e.g., `842`=USA, `156`=China) | From Reporters.json |
| `partnerCode` | M49 numeric codes; `0`=World aggregate | From partnerAreas.json |
| `cmdCode` | HS/SITC/BEC codes, `TOTAL`, or `AG2`/`AG4`, comma-separated | Tools serve up to 20 supplied codes and disclose extras |
| `period` | `YYYY` (annual) or `YYYYMM` (monthly), comma-separated | The preview endpoint allows 1 period per request; tools serve up to 8 per keyless call (4 for split balances) and 12 authenticated |
| `maxrecords` | optional authenticated retrieval bound | Current data tools omit it; upstream defaults and subscription entitlement determine retrieval size |
