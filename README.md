<div align="center">
  <h1>@cyanheads/un-comtrade-mcp-server</h1>
  <p><b>Access UN Comtrade international merchandise and services trade statistics — country lookups, HS commodity search, bilateral trade flows, balances, rankings, and data availability — via MCP. STDIO or Streamable HTTP.</b>
  <div>11 Tools • 3 Resources</div>
  </p>
</div>

<div align="center">



[![Version](https://img.shields.io/badge/Version-0.5.2-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/un-comtrade-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/un-comtrade-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/un-comtrade-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/un-comtrade-mcp-server/releases/latest/download/un-comtrade-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22un-comtrade-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fun-comtrade-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://un-comtrade.caseyjhand.com/mcp](https://un-comtrade.caseyjhand.com/mcp)

</div>

---

## Overview

International merchandise and services trade statistics from UN Comtrade. Resolve country and HS commodity codes, fetch bilateral trade flows and services trade, and compute balances, partner/commodity/reporter rankings, and data availability.

### Tools

| Tool | Description |
|:-----|:------------|
| `comtrade_lookup_countries` | Look up Comtrade area codes, names, official variants and ISO identifiers. |
| `comtrade_search_commodities` | Find HS, SITC, or BEC commodity codes in a selected edition by keyword, description, or code prefix. |
| `comtrade_list_service_categories` | Find service trade categories in Comtrade's combined EB catalog, tagged with their EBOPS schemes, by keyword or parent code. |
| `comtrade_get_trade_flows` | Fetch bilateral trade flow records — value, quantity, and weight per period/commodity/partner. |
| `comtrade_get_trade_balance` | Compute a country's trade balance (exports minus imports) across one or more periods. |
| `comtrade_get_top_partners` | Rank trading partners by trade value for a reporter, commodity, and flow direction. |
| `comtrade_get_top_services_partners` | Rank export destinations or import sources for one reporter, year and service category. |
| `comtrade_get_top_reporters` | Rank retrieved reporting areas by goods trade value for a commodity and flow direction. |
| `comtrade_get_top_commodities` | Rank commodity categories by trade value for a reporter and flow direction. |
| `comtrade_get_data_availability` | Check which reporter/period/classification combinations have published data. |
| `comtrade_get_services_trade` | Fetch international trade-in-services data — EB as reported (EB10, EB10S, or EB02 codes), or UN Comtrade's converted EB10/EB02 series. |

### Resources

| Resource | Description |
|:---------|:------------|
| `comtrade://countries` | Complete country/area code list with M49 codes, ISO identifiers, and reporter validity. |
| `comtrade://hs-classification/{level}` | Combined HS hierarchy, including historical codes, with H0–H6 edition membership. |
| `skill://un-comtrade-guide/SKILL.md` | Workflow guide for historical classifications, coverage, bilateral/mirror analysis, and unit values. |

Country and HS reference data are also reachable through `comtrade_lookup_countries` and `comtrade_search_commodities`. The [workflow guide](./skills/un-comtrade-guide/SKILL.md) ships with npm, Docker, MCPB, and plugins, and is available over MCP as a skill resource.

## Capability reference

### `comtrade_lookup_countries` <sub>tool</sub>

- Accepts a partial or full country name, an official name ("Republic of Korea" or "Korea, Rep."), a common name ("UK", "Turkey"), or an ISO alpha-2/alpha-3 code, ignoring case, accents, and surrounding spaces. Alongside raw matching, country-name matching folds `&`, `and`, `the`, hyphens, periods, apostrophes, and whole-word "St"/"St." (as "Saint"); literal ISO codes such as `ST` retain their meaning. A blank query is rejected, and one of only combining marks matches nothing. `role` filters to `"reporter"`, `"partner"` (only entries in UN's partner-area list, so no reporter-only groupings such as the European Union, 97), or `"any"` (default). Inverted names must match a whole name, note or alias after normalization.
- `validAsReporter` flag on each match — most regional groupings (e.g. World) are partner-only, but some report (e.g. the European Union, 97)
- If `role` filters out every match, the notice identifies the matching areas and explains how to look them up across roles.
- `include_groups` (default `true`) toggles regional/economic groupings in the results; a grouping that is the code a match's goods trade is published under (490 for 158) is kept. When `false` leaves only groupings out, the notice says so and to retry with `true`
- `note` on a match carries the catalog's long-form name or coverage note (e.g. "France, Monaco" for 251); a match can come from it. Absent when it repeats the name
- Each match also pulls in entries sharing its ISO-3 identity, and the code UN Comtrade publishes a match's goods trade under: Taiwan's 158 is partner-only, with goods trade published under reporter 490 (Other Asia, nes), so a lookup that matches 158 also returns 490. Use 490 as goods `reporter_code` or `partner_code`; use 158 as the services `partner_code`. For name searches, exact matches (alias, ISO code, name, or note equal to the query) list before partial ones, and a pulled-in entry ranks with its match; within a rank: reporter-valid, current before expired, name, then code. Reporter and partner-only area codes remain distinct
- `entryEffectiveDate` and `entryExpiredDate` (`YYYY-MM-DD`) give each entity's validity, so historical entities (e.g. Fed. Rep. of Germany, ...1990) sort after current ones within a rank. For one to three digits (including `076`), the requested entry leads even if expired, followed by ISO-3 siblings. Taiwan still lists 490 before 158. `0` resolves to World.
- Country references load from UN static files at startup — no subscription key required. Rows that fail validation are dropped and logged; startup fails on an empty catalog or when fewer than half a file's rows are valid

---

### `comtrade_search_commodities` <sub>tool</sub>

- Free-text keyword, partial description, or code-prefix search; a code written with dots, spaces, or hyphens (`0901.11`) matches `090111`, and HS classifications (`HS`, `H0`–`H6`) also ignore a leading `HS` prefix (`HS 090111`). Text matching folds accents, curly quotes, Unicode dashes, and `&`/`and`, splits any-order terms on whitespace or `/`, and trims edge punctuation. Exact code, code prefix, whole-word description, and other contiguous matches rank before descriptions containing every query term in any order; ties retain catalog order. A blank query, or one with no letter or digit, is rejected. `classification` (case-insensitive, default `HS`) selects the combined `HS` discovery reference, an HS edition `H0`–`H6`, SITC `SS`/`S1`–`S4`, or Broad Economic Categories `B4`/`B5`
- If a hyphenated phrase misses in the selected catalog and level, the search retries with spaces (`stainless-steel`). Literal matches such as `lithium-ion` keep their rank. If a phrase still misses, the notice gives standalone counts for its terms when any match.
- `aggr_level` uses the selected catalog's native levels: HS chapters/headings/subheadings use `2`/`4`/`6`; SITC has levels `1`–`5`, B4 has `1`–`3`, and B5 has `1`–`4` and `6`. Omit for all levels. The HS all-commodities `TOTAL` is level 0, which no `aggr_level` filter returns
- `limit` (default 50) is the page size; `totalMatches`, `shown`, and `truncated` describe the page, and `offset` with the returned `nextOffset` continues it
- `recommendedQueryCode` is the code to pass as `cmd_code` in a trade query. Use the classification appropriate to the trade series and your access tier
- Default `HS` results include `editions`, the H0–H6 catalogs listing the code, and `parentDescription` for codes absent from H6 when the immediate parent exists in the discovery catalog. Membership does not establish the same meaning across editions. Identify the series from trade rows or availability, then search its explicit edition; keyless trade queries still use `HS`. If an edition catalog is unavailable, matches and pagination remain usable without edition-derived fields, with a separate `referenceNotice`

---

### `comtrade_list_service_categories` <sub>tool</sub>

- Lists the combined EB service categories, optionally filtered by keyword or `parent_code` (trimmed; whitespace-only behaves as omitted); numeric and alphabetic codes are distinct entries. Text matching folds accents, curly quotes, Unicode dashes, and `&`/`and`, splits any-order terms on whitespace or `/`, and trims edge punctuation. A query ranks exact code, code prefix, whole-word phrase, other contiguous phrase, then descriptions containing every search term in any order (ties and unfiltered listings in catalog order); codes compare case-insensitively and keep their dots, and a blank query lists every category. `parent_code: "200"` lists the EB10 and EB02 top levels
- Within the selected parent, a missed hyphenated phrase gets a second search with spaces (`computer-services`). If neither form matches and any original term matches alone, the notice gives counts for each term.
- `schemes` on each category names the EBOPS scheme catalogs that list its code (`EB10`, `EB10S`, `EB02`); it is empty when none does and absent, with a notice, when the scheme catalogs could not be loaded. `ebParent` carries the parent the combined EB catalog gives a code when it differs from `parent` (`TOTAL` for EB10's top-level codes, whose `parent` is `200`)
- `limit` (default 100) is the page size; `totalMatches`, `shown`, and `truncated` describe the page, and `offset` with the returned `nextOffset` continues it
- Use the returned `id` as `service_code` for services trade or services partner rankings.

---

### `comtrade_get_trade_flows` <sub>tool</sub>

Goods and services breakdowns return 25 records by default. Set `limit` (up to 1,000) and pass `nextOffset` back as `offset` with the same filters to continue. Each page repeats the upstream period requests. `shown` counts page rows, `totalCount` counts upstream records before filtering, and `truncated` flags an upstream preview cap. Coverage notices describe the full retrieval.

- Accepts a scalar `reporter_code` (number or quoted integer string) or an array; omission requires an explicit `partner_code`. Reporter arrays serve the first 20 distinct codes and disclose the remainder in `unservedReporters`. Served codes of an array that return no rows are listed in `reportersWithoutRecords` (`referenceStatus`, optional `suggestedReporterCode`; omitted when the response is truncated), including `referenceStatus: "reporter"` entries that are expired or outside the completed periods. On empty results, partner-only, expired, or out-of-period reporter and partner codes get period-aware notices from in-memory validity dates naming the valid ISO-3 sibling or published-under code to query instead (e.g. reporter 250 → 251, 356 → 699, 158 → 490; partner 840 → 841 in 1970 or 842 in 2023, 158 → 490)
- Pass a single `flow_code` or a list. Goods support imports (`M`), exports (`X`), re-imports (`RM`), re-exports (`RX`), domestic exports (`DX`), foreign imports (`FM`) and inward or outward processing (`MIP`, `MOP`, `XIP`, `XOP`). Subflows can overlap the totals. Check `flowsWithoutRecords` before comparing flows.
- Supply `period` values, all `YYYY` or all `YYYYMM`. `freq` is optional: it is inferred from the period length, mixed lengths are rejected, and an explicit value must match. Up to 1,000 periods are accepted by default; keyless calls serve the first 8 distinct periods (12 with a subscription key). Periods past the cap, or whose request is rate limited, hits a UN Comtrade server error or network failure after retries, or runs out of time, are listed in `unservedPeriods` with a notice naming each failure (the HTTP status for a server error); if every period fails the call returns `rate_limited`, `upstream_unavailable`, or `deadline_exceeded`
- A `partner_code` list serves the first 20 distinct codes and returns the remainder in `unservedPartners`. On complete retrievals, `partnersWithoutRecords` identifies selected partners missing from the results. `partner_code: 0` returns the World total; omitting the filter or requesting World with other partners can return both. A notice identifies this overlap: exclude World when summing partner rows, and check for other aggregates. `classification` (case-insensitive, default `HS`) supports `HS`, `H0`–`H6`, SITC `S1`–`S4`/`SS`, and BEC `B4`/`B5`. Explicit HS editions require authenticated data access; keyless `HS` returns as-reported editions, identified by each row's `classificationCode`. When `reporter_code` is omitted and an as-reported `HS` query names an explicit code listed only in a subset of `H0`–`H6`, a notice names those editions and notes that reporting areas on other editions cannot appear
- `cmd_code[]` accepts up to 1,000 entries by default and serves the first 20 distinct codes, listing the rest in `unservedCmdCodes`; omit it or pass `["TOTAL"]` for cross-commodity totals. `truncated: true` plus `truncationHint` means the response hit the 500-record cap. Optional `isReported` and `isAggregate` preserve UN Comtrade's reporting and aggregation flags: `isReported: false` does not mean estimated (with `isAggregate: true` it is a sum of detailed records, and `isReported: false` with `isAggregate: false` also occurs, mostly in older data; `isQtyEstimated` and `isNetWgtEstimated` mark estimates). Independently, `isOriginalClassification` identifies a reported or converted classification when the provider supplies it
- `cmdCodesWithoutRecords` lists explicitly served selectors with no rows in any completed period (including unmatched `AG<n>` expansions), and `periodGaps` lists completed periods missing records for served reporters or selectors that returned rows in other completed periods (or for another served reporter). Both are omitted for capped responses. For as-reported `HS` queries with named reporters, unlisted codes are diagnosed against each reporter-period's published HS edition (reusing returned-row editions before `getDA`) and redirected to `comtrade_search_commodities`; absence is not reported zero trade. Gaps may include `suggestedReporterCode` or `suggestedPartnerCode` for that period. If a reporter has SITC data but no HS dataset, use the indicated SITC edition and select SITC codes.
- Import `primaryValue` uses CIF when available and otherwise FOB. Check `cifvalue` and `fobvalue` on the row before comparing mirror flows, or call `comtrade_get_data_availability` with `include_reporting_basis: true` for dataset valuation and partner attribution rules. Exports use FOB. For known `primaryValue` and positive `netWgt`, `unitValueUsdPerKg` gives their unrounded ratio. Its basis follows `primaryValue`, and `isNetWgtEstimated` applies to the weight. This is a trade unit value, distinct from a transaction price.
- Quantity and alternate quantity retain their units and estimation flags where available. A zero quantity paired with unit `-1` is omitted. When either quantity is absent and its unit is `-1`, the corresponding unit code and abbreviation are also omitted. A zero in a real unit stays a measurement. Zero `netWgt`, `grossWgt`, `cifvalue` and `fobvalue` fields beside a positive `primaryValue` are omitted as upstream placeholders.

---

### `comtrade_get_trade_balance` <sub>tool</sub>

- Returns `balanceUsd` (signed), `exportsUsd`, `importsUsd`, and `coverageRatio` (exports / imports) per period; `balanceUsd` and `coverageRatio` appear only for complete periods with known values on both sides. A capped retrieval withholds both figures for every period. A null value withholds them for its own period. Known values still contribute to partial sums, and a `note` says which flow is missing (for a missing period, check the suggested area codes or `comtrade_get_data_availability`). Optional `cmd_code[]` sums the balance over HS, SITC, or BEC categories: exact duplicates count once, and overlapping codes (a code beside one of its sub-codes, `TOTAL` beside another entry, `AG<n>` beside another selector or a code of another length) fail with `overlapping_cmd_codes` because their shared trade would be counted twice
- `partner_code` defaults to World (`0`). Use a country code for a bilateral balance. When UN Comtrade returns a different area code, the notice identifies it and the balance uses the returned code. `classification` is case-insensitive with default `HS`; `freq` is optional and inferred from the period length (mixed lengths are rejected; an explicit value must match). A list, even with one entry, moves `partnerCode` and `partnerDesc` onto each period/partner result. Read balances separately. World overlaps its components.
- Keyless calls serve up to 8 distinct periods when imports and exports fit one preview request per period. They serve 4 when the raw bound is unknown or reaches 500 rows and the flows need separate requests. Authenticated calls serve up to 12 periods. Trade arrays accept up to 1,000 entries by default. The first 20 distinct partners and 20 distinct commodity codes are served. Check `unservedPeriods`, `unservedPartners` and `unservedCmdCodes` for the rest. Both requests must complete for a split period. A rate limit, server or network failure, or exhausted deadline can leave a period unserved. A cap notice explains when the balance and ratio are withheld.
- A partner-only reporter code (0 World, 250 Metropolitan France, 158 Taiwan, Province of China) with no data fails with `partner_only_reporter`, naming the code to query instead when one exists (250 → 251, 158 → 490). An out-of-period or expired reporter code (e.g. 356 → 699), or a `partner_code` with a valid period-aware counterpart (840 → 841 in 1970 or 842 in 2023, 158 → 490), that returns no data fails with `no_data` naming it; either error carries `suggestedReporterCode`/`suggestedPartnerCode` as applicable
- `mirrorCaveat` on every response: the balance reflects this reporter's own values, not the partner's mirror data, and points to `comtrade_get_data_availability` with `include_reporting_basis: true` for valuation and partner attribution metadata
- Top-level `cmdCodesWithoutRecords` identifies served selectors absent from both flows of every completed period, and `periods[].cmdCodesWithoutRecords` lists selectors absent from both flows of an individual completed period that still returned other rows; `cmdCodes` echoes the served selection. Capped results suppress both absence lists, and selectors with a returned zero-value row count as present. For as-reported `HS` queries, unlisted codes are diagnosed against the reporter-period's published HS edition (reusing returned-row editions before `getDA`), redirecting to `comtrade_search_commodities`

---

### `comtrade_get_top_partners` <sub>tool</sub>

- Takes one `reporter_code`, `flow_code` (`M`/`X`), and single `period`; optional single `cmd_code` (omit for total merchandise trade) in the selected `classification` (case-insensitive, default `HS`; `H0`–`H6` with a subscription key, SITC `S1`–`S4`/`SS`). `AG<n>` selectors are rejected because they return multiple commodity rows per partner; use `comtrade_get_top_commodities` for a product ranking
- Infers annual or monthly frequency from the period; monthly values require a calendar month from `01` through `12`
- Returns the top `limit` partners (default 10; any larger value is honored, with no return-all threshold), with known values ranked before `limit`. Partners with unknown values appear in `unrankedPartners`. `totalPartners` counts eligible retrieved partners and shares divide by the sum of known values; `classification` names the catalog the `cmd_code` was read in, and top-level `classificationCode` reports the actual returned edition when uniform across retrieved rows
- `truncated: true` when the fetch hit the 500-record cap. On an uncapped empty result, partner-only, expired, or out-of-period reporter codes get a period-aware counterpart hint (e.g. 250 → 251, 356 → 699, 158 → 490), and as-reported `HS` queries diagnose unlisted codes against the reporter-period's published HS edition via `getDA`, redirecting to `comtrade_search_commodities`. A missing HS dataset can also lead to a notice identifying an available SITC edition.

---

### `comtrade_get_top_services_partners` <sub>tool</sub>

Pass a reporter, flow (`X` exports or `M` imports), and one year. Omit `service_code` for total services, or use a category from `comtrade_list_service_categories`. The default `EB` uses the reported series; `EB10` and `EB02` request converted series. World and known overlapping groups are excluded from the ranked partner list. `sharePercent` divides by the sum of eligible retrieved partners before `limit`; when the single response also includes an unambiguous positive World (partner `0`) total (no extra upstream calls), `worldValueUsd`, `partnerCoverageOfWorldPercent`, and per-partner `shareOfWorldPercent` are returned too. `coverageNotice` warns when retrieved partners cover `< 100%` (noting `sharePercent` divides by retrieved partners rather than World) or `> 100%` of the reported World total. Check the coverage notice and returned classification before quoting a rank or share.

---

### `comtrade_get_top_commodities` <sub>tool</sub>

- Takes one `reporter_code`, `flow_code`, and single `period`; `aggr_level` is `2` (HS chapter, default), `4` (heading), or `6` (subheading). Set `parent_code` to a chapter with level 4 or 6, or a heading with level 6, for a scoped drill-down. Level 6 requires a parent. `partner_code` defaults to World (`0`); set it to scope to one partner
- Infers frequency from `period`. Fetches matching `TOTAL` to identify the reporter's HS edition, then queries that edition's category codes in paced chunks, splitting capped chunks
- Returns the top `limit` categories (default 10; any larger value is honored, with no return-all threshold). `residual: true` marks the not-specified code (99 for chapters, 9999 for headings) — trade not allocated to a code at that level, ranked and shared like any row, with a notice when it is on the page (9999 can exceed chapter 99, since it includes chapter-level trade the reporter withholds from headings). Complete coverage permits ranks; unscoped shares use `denominatorValueUsd` from `TOTAL`, while `totalValueUsd` and `totalCommodities` cover every category retrieved
- `coverageComplete`, `coverageNotice`, and `missingCodes` describe retrieval; codes not reached within the call's time budget are listed in `missingCodes`. Incomplete results retain available categories without ranks or shares; `truncated` remains true. When incomplete coverage (`coverageComplete: false`) yields zero categories, the notice explains that empty trade could not be established and preserves `missingCodes`, reserving "No commodity data found" for `coverageComplete: true`. An uncapped `TOTAL` lookup (including `TOTAL,<parent>` for a drill-down) that returns zero upstream rows confirms an empty HS selection (`coverageComplete: true`, `truncated: false`); for a partner-only, expired, or out-of-period reporter or partner code, its period-aware notice names the code to query instead (e.g. 250 → 251, 356 → 699, 158 → 490; partner 840 → 841 in 1970 or 842 in 2023, 158 → 490). Check the SITC notice for alternative coverage. Use `comtrade_get_trade_flows` with SITC `["AG1"]` or `["AG2"]` to examine those categories. Ranking can require several upstream requests
- A drill-down retrieves only descendants in the identified edition, echoes `parentCode`, and uses the reported parent's value as `denominatorValueUsd`. `totalValueUsd` remains the descendant sum, which can differ from the parent. No parent value means no shares; complete child values can still rank. An unresolved edition never falls back to an unscoped ranking. If the initial parent request or reference catalog fails, the call returns an error. Catalogued residual subheadings `999999` and historical `9999AA` remain flagged; parent remainders are not distributed among children

---

### `comtrade_get_top_reporters` <sub>tool</sub>

- Takes one `flow_code` (`M`/`X`), annual or monthly `period`, and commodity `cmd_code` (default `TOTAL`). `classification` follows goods HS/SITC rules; `AG<n>` selectors are rejected. `partner_code` defaults to World (`0`), with bilateral selection supported
- Returns the top `limit` reporting areas (default 10), ordered by known value then reporter code, with unresolved values last, carrying each area's `classificationCode` when supplied. `totalReporters` and any `totalValueUsd` cover the eligible retrieved set before the display limit. Shares use that total, not a separate global total
- Excludes World and known overlapping reporting groups, while retaining 490 (Other Asia, nes). Unknown or partner-only reporting identities stay visible with a caveat. Conflicting duplicate values remain unresolved rather than being summed
- `coverageNotice` describes the retrieved set; it makes no claim of global or subscription completeness. On an uncapped empty result, a period-aware counterpart hint for `partner_code` (e.g. 840 → 841 in 1970 or 842 in 2023, 158 → 490) precedes other notices. For as-reported `HS` queries on an explicit code listed only in a subset of `H0`–`H6`, `reportersInOtherEditions` groups eligible non-group reporting areas (keeping 490) published in other HS editions for that period, and `coverageNotice` explains the omission. A detected upstream cap, unresolved value, or material identity/classification uncertainty withholds ranks and shares. Missing values stay absent, measured zeros remain zero, and a zero total has no shares. Each edition aligns `reporterDescs` with `reporterCodes`, using `null` for an unknown name. Check the coverage guidance for areas that published only under SITC.

---

### `comtrade_get_data_availability` <sub>tool</sub>

- All filters optional — `reporter_code` (single M49 code, quoted integer string, or nonempty array deduplicated with no 20-reporter cap), `period` (one year or month, or a nonempty list at one frequency), `freq` (`A`/`M`; inferred from `period`, `A` when `period` is omitted, and an explicit value must match it), `type_code` (`C` goods / `S` services, default `C`), `classification` (omitted or blank resolves to `HS` for goods, as-reported `EB` for services; upstream identifiers such as `B4` and `B5` are also accepted), and `include_reporting_basis` (`boolean`, default `false`)
- With a period list and named reporters, `periodGaps` identifies missing pairs before paging. A missing reporter from an array appears only in `reportersWithoutRecords`. Check the suggested reporter for each gap.
- For goods, `SS` lists all available SITC editions (S1–S4). Check `isOriginalClassification` to distinguish original submissions from conversions. If any edition request fails, the tool cannot return a complete union. A separate SITC check on HS queries is advisory. Its failure leaves the HS results intact with a notice.
- Returns per-dataset `totalRecords`, `firstReleased`, `lastReleased`, and `isOriginalClassification` where available; omit all filters to browse goods availability. When `include_reporting_basis: true`, fetches `public/v1/getMetadata` (`HS` for goods, `EB` for services, plus an `SS` fallback for unmatched `SS`/`S1`–`S4`/`B4`/`B5` rows) and attaches `reportingBasis` (`tradeSystem`, `importValuation`, `exportValuation`, `importPartnerAttribution`, `exportPartnerAttribution`, `publications`) to matched page rows; on metadata failure, returns the datasets without `reportingBasis` and a notice
- `limit` defaults to 50 and `offset` to 0. Results are ordered by reporter code, newest period first within each reporter; `totalDatasets`, `shown`, and `nextOffset` support stable page traversal. `truncated` identifies a partial page. Paging still fetches the matching upstream availability list. Codes from a `reporter_code` array with no matching datasets in the full upstream response (computed before `limit`/`offset`) are listed in `reportersWithoutRecords` (`referenceStatus`, optional `name` and period-aware `suggestedReporterCode`)
- An offset past a nonempty matching set returns no datasets and a notice naming the largest usable offset on both output surfaces
- An empty result for a scalar partner-only, expired, or out-of-period reporter code names a valid counterpart when applicable (e.g. 250 → 251, 356 → 699; 158 → 490 for goods only)
- Annual data typically publishes 3–12 months after the reference year — call this before querying recent periods

---

### `comtrade_get_services_trade` <sub>tool</sub>

Page through the breakdown with `limit` and `offset` (default 25, cap 1,000). Follow `nextOffset` with the same selection. Each call retrieves the periods again. Use `comtrade_get_top_services_partners` for a ranking across the retrieved partners.

- Takes one `reporter_code`, one or both `flow_code` values (`M` imports/debits, `X` exports/credits), annual `period` values (`YYYY`), and an optional `partner_code` or list (`0` for all partners combined). Up to 1,000 periods are accepted by default; keyless calls serve the first 8 distinct periods (12 with a subscription key). Periods past the cap, or whose request is rate limited, hits a UN Comtrade server error or network failure after retries, or runs out of time, are listed in `unservedPeriods` with a notice; if every period fails the call returns `rate_limited`, `upstream_unavailable`, or `deadline_exceeded`
- `classification` (case-insensitive, default `EB`; blank means `EB`) selects EB as reported, with each reporter-period in its own scheme (EB10, EB10S, or EB02 codes), or UN Comtrade's converted `EB10`/`EB02` series. `EB10S` has no converted series and is rejected; its rows are served only under `EB`. Each row's `classificationCode` identifies its classification, `isOriginalClassification` says whether it is as reported or converted, and optional `isReported`/`isAggregate` preserve UN Comtrade's reporting and aggregation flags
- `service_code` selects one or more categories from `comtrade_list_service_categories` (`3` is transport; `SA` is manufacturing services), which lists each code's `schemes`. Omit it to get every reported category at mixed levels, with totals (`200` for EB10 and EB02, `S` for EB10S) beside their components: don't sum the rows. Partner and service lists each serve the first 20 distinct codes. Check `unservedPartners` and `unservedServiceCodes` for overflow. Complete retrievals distinguish `partnersWithoutRecords`, `serviceCodesWithoutRecords` and `flowsWithoutRecords`.
- When other completed periods return rows on an untruncated call, `periodsWithoutRecords` lists completed periods with no services records with EB coverage guidance and any period-specific area suggestions. On an uncapped empty result, check the area correction first. When no correction applies, or the query uses a partner list or Taiwan services, the notice also identifies known schemes for the requested codes, points to `comtrade_get_data_availability` with `classification: "EB"`, and suggests applicable conversions. Period-aware ISO-3 counterpart guidance remains available (e.g. reporter 250 → 251, 356 → 699; partner 840 → 841 in 1970 or 842 in 2023). For Taiwan services, use `partner_code: 158`; an empty request for partner 490 points to 158 without implying that Taiwan reports a services series
- Omitting `partner_code` or requesting `0` with other partners can return World beside individual partners. A notice warns to exclude World from partner sums and to check the remaining rows for aggregates
- `truncated: true` plus `truncationHint` when the response hit the 500-record cap. Country and period coverage is more limited than for goods

---

### `comtrade://countries` <sub>resource</sub>

- Complete country/area list as `application/json` — M49 code, ISO identifiers, `validAsReporter`, `isGroup`, and `entryEffectiveDate`/`entryExpiredDate` (`YYYY-MM-DD`) where upstream lists them
- Loaded from the same startup reference cache `comtrade_lookup_countries` searches

---

### `comtrade://hs-classification/{level}` <sub>resource</sub>

- `level` path param accepts `2` (chapters), `4` (headings), or `6` (subheadings); any other value throws a validation error
- Lists the combined discovery catalog, including retired codes. Rows carry `description`, `parent` where available, `isLeaf`, and the ordered `editions` that list the code. If edition lookup fails, the hierarchy is returned with a `referenceNotice` and the tags are omitted.

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

Comtrade-specific:

- Country codes, the combined HS discovery hierarchy, and EB categories load from UN static files at startup; historical HS/SITC editions, quantity units, and the `EB10.json`/`EB10S.json`/`EB02.json` scheme catalogs (category scheme tags and the services empty-result notice) load lazily and cache successful responses. Invalid rows in a reference file are dropped and logged; startup fails on an empty catalog or when fewer than half a file's rows are valid
- Authenticated (`data/v1/get`) and public preview (`public/v1/preview`) endpoints — tools fall back to the preview endpoint when no subscription key is set
- Balance calls combine imports and exports when the selection fits the preview window and split the requests when it might not.
- Retry with exponential backoff on transient failures, honoring an upstream `Retry-After` header when present
- Description enrichment uses the row's classification edition and preserves upstream labels. Optional reference failures retain trade values and codes with a notice

Agent-friendly output:

- `truncated: true` plus a recovery hint when a public preview response reaches 500 records
- `isReported` and `isAggregate` flags on goods and services trade records preserve UN Comtrade's reporting and aggregation flags (`isReported: false` is not an estimate; `isQtyEstimated` and `isNetWgtEstimated` mark quantity and weight estimates)
- `validAsReporter` on country lookups prevents constructing invalid queries with partner-only area codes
- `mirrorCaveat` on trade-balance output surfaces the methodological caveat without parsing error text

## Getting started

### Public Hosted Instance

The [public instance](https://un-comtrade.caseyjhand.com/mcp) uses keyless preview (500 records per upstream request). Preview requests start at least 4 seconds apart. Flows and services can cover 8 distinct periods per call. Balances cover up to 8 with combined requests or 4 with split requests. Retry `unservedPeriods` separately. Connect over Streamable HTTP.

```json
{
  "mcpServers": {
    "un-comtrade-mcp-server": {
      "type": "streamable-http",
      "url": "https://un-comtrade.caseyjhand.com/mcp"
    }
  }
}
```

### Self-Hosted / Local

> **Prerequisites:** A [UN Comtrade subscription key](https://comtradedeveloper.un.org/) is optional. Without one, tools use the public preview endpoint (500 records per upstream request). A key selects authenticated access; retrieval and request limits depend on UN Comtrade and the subscription.

Add the following to your MCP client configuration file.

```json
{
  "mcpServers": {
    "un-comtrade-mcp-server": {
      "type": "stdio",
      "command": "bunx",
      "args": ["@cyanheads/un-comtrade-mcp-server@latest"],
      "env": {
        "MCP_TRANSPORT_TYPE": "stdio",
        "MCP_LOG_LEVEL": "info",
        "COMTRADE_SUBSCRIPTION_KEY": "your-key-here"
      }
    }
  }
}
```

Or with npx (no Bun required):

```json
{
  "mcpServers": {
    "un-comtrade-mcp-server": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@cyanheads/un-comtrade-mcp-server@latest"],
      "env": {
        "MCP_TRANSPORT_TYPE": "stdio",
        "MCP_LOG_LEVEL": "info",
        "COMTRADE_SUBSCRIPTION_KEY": "your-key-here"
      }
    }
  }
}
```

Or with Docker:

```json
{
  "mcpServers": {
    "un-comtrade-mcp-server": {
      "type": "stdio",
      "command": "docker",
      "args": [
        "run", "-i", "--rm",
        "-e", "MCP_TRANSPORT_TYPE=stdio",
        "-e", "COMTRADE_SUBSCRIPTION_KEY=your-key-here",
        "ghcr.io/cyanheads/un-comtrade-mcp-server:latest"
      ]
    }
  }
}
```

For Streamable HTTP, set the transport and start the server:

```sh
MCP_TRANSPORT_TYPE=http MCP_HTTP_PORT=3010 COMTRADE_SUBSCRIPTION_KEY=... bun run start:http
# Server listens at http://localhost:3010/mcp
```

### Prerequisites

- [Bun v1.5.0](https://bun.sh/) or higher (or Node.js v24+).
- Optional: a [UN Comtrade subscription key](https://comtradedeveloper.un.org/) for authenticated API access subject to subscription limits. Without one, data tools use the public preview endpoint (500 records per upstream request). Reference/lookup tools (`comtrade_lookup_countries`, `comtrade_search_commodities`, `comtrade_list_service_categories`) never require a key — they query static UN reference files.

### Installation

1. **Clone the repository:**

```sh
git clone https://github.com/cyanheads/un-comtrade-mcp-server.git
```

2. **Navigate into the directory:**

```sh
cd un-comtrade-mcp-server
```

3. **Install dependencies:**

```sh
bun install
```

4. **Configure environment:**

```sh
cp .env.example .env
# edit .env and set COMTRADE_SUBSCRIPTION_KEY if you have one
```

## Configuration

All configuration is validated at startup via Zod schemas in `src/config/server-config.ts`.

| Variable | Description | Default |
|:---------|:------------|:--------|
| `COMTRADE_SUBSCRIPTION_KEY` | Azure API Management subscription key from [comtradedeveloper.un.org](https://comtradedeveloper.un.org). Without it, tools use the public preview endpoint (500-record cap). | — |
| `COMTRADE_CLAMP_LIMITS` | Clamp oversized pages to 1,000 records and accept raw batch arrays of up to 1,000 entries. Set `false` to reject oversized pages and enforce raw limits of 120 trade periods and 200 goods codes or reporters. | `true` |
| `COMTRADE_EXPANDED_SELECTORS` | Accept partner, flow, service code and availability period lists and the six extra goods flows. Set `false` to restore scalar validation on those fields and limit goods flows to M, X, RX and RM. Expanded calls log once and increment `comtrade.selectors.expanded` by tool. | `true` |
| `COMTRADE_API_BASE_URL` | Override the Comtrade API base URL. | `https://comtradeapi.un.org` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_HTTP_ENDPOINT_PATH` | HTTP endpoint path. | `/mcp` |
| `MCP_PUBLIC_URL` | Public origin override for reverse-proxy deployments. | — |
| `MCP_SESSION_MODE` | HTTP session mode: `auto`, `stateful`, or `stateless`. | `stateless` |
| `MCP_AUTH_MODE` | Auth mode: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). | `<project-root>/logs` |
| `LOG_TOOL_FAILURE_PAYLOADS` | Log failed tool arguments and results, redacted by key name, capped at `LOG_TOOL_FAILURE_PAYLOAD_MAX_BYTES` (default `16384`). Secrets inside free-form values are not redacted. | `false` |
| `STORAGE_PROVIDER_TYPE` | Storage backend: `in-memory`, `filesystem`, `supabase`, `cloudflare-kv/r2/d1`. | `in-memory` |
| `OTEL_ENABLED` | Enable [OpenTelemetry instrumentation](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | OTLP base URL for traces (`/v1/traces`) and metrics (`/v1/metrics`). | — |
| `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` | Opt-in OTLP log endpoint, used as-is. | — |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. Nothing is sent unless you set `MCP_USAGE_REPORTING=true`, and `DO_NOT_TRACK` is respected: any value other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown: tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

- **Build and run:**

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:stdio
  # or
  bun run start:http
  ```

- **Run checks and tests:**

  ```sh
  bun run devcheck   # Lint, format, typecheck, security
  bun run test       # Vitest test suite
  bun run lint:mcp   # Validate MCP definitions against spec
  ```

### Docker

```sh
docker build -t un-comtrade-mcp-server .
docker run --rm -e COMTRADE_SUBSCRIPTION_KEY=your-key -p 3010:3010 un-comtrade-mcp-server
```

The Dockerfile defaults to HTTP transport, stateless session mode, and logs to `/var/log/un-comtrade-mcp-server`. OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

## Project structure

| Directory | Purpose |
|:----------|:--------|
| `src/index.ts` | `createApp()` entry point — registers tools, resources, and inits services. |
| `src/config` | Environment variable parsing and validation with Zod. |
| `src/mcp-server/tools` | Tool definitions (`*.tool.ts`). Reference resolution, trade data, and rankings. |
| `src/mcp-server/resources` | Resource definitions (`*.resource.ts`). Country list and HS hierarchy resources. |
| `src/services/comtrade-data` | `ComtradeDataService` — authenticated/preview request builder with retry and key fallback. |
| `src/services/comtrade-reference` | `ComtradeReferenceService` — reference data loader (countries, HS, EBOPS), startup cache, keyword search. |
| `src/services/comtrade-meta` | `ComtradeMetaService` — data availability (`getDA`) and reporting-basis metadata (`getMetadata`) requests and validation. |
| `skills/` | Published workflow guide for agents calling the server. |
| `tests/` | Unit and integration tests mirroring `src/`. |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for request-scoped logging, `ctx.state` for tenant-scoped storage
- Register new tools and resources in `src/index.ts`
- Wrap external API calls: validate raw → normalize to domain type → return output schema; never fabricate missing fields
- Use the matching classification's reference cache for commodity descriptions; lazy reference failures must preserve useful trade records and propagate caller cancellation

## Data license

Use UN Comtrade data in accordance with the UN Comtrade license agreement, including its redistribution terms.

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

Apache-2.0 — see [LICENSE](./LICENSE) for details.
