# Changelog

All notable changes to this project. Each entry links to its full per-version file in [changelog/](changelog/).

## [0.5.3](changelog/0.5.x/0.5.3.md) — 2026-12-28

Compare bilateral trade in one call and check which classification and reporting area cover each period.

## [0.5.2](changelog/0.5.x/0.5.2.md) — 2026-12-25

Add reporting-basis metadata, multi-reporter availability, World services coverage, period and HS edition gap checks, period-aware area hints, and folded search.

## [0.5.1](changelog/0.5.x/0.5.1.md) — 2026-11-28

Query BEC trade and report values with their coverage.

## [0.5.0](changelog/0.5.x/0.5.0.md) — 2026-11-21

Rank services trading partners and page through goods and services breakdowns.

## [0.4.0](changelog/0.4.x/0.4.0.md) — 2026-11-13

Rank goods reporters, drill into HS categories, and identify the editions behind historical commodity codes.

## [0.3.2](changelog/0.3.x/0.3.2.md) — 2026-11-11

A UN Comtrade server error or network failure on one period now lists that period in unservedPeriods as upstream_unavailable instead of failing the call; country and commodity lookups rank exact matches first, balance rejects overlapping commodity codes, and Taiwan resolves to its trade code 490.

## [0.3.1](changelog/0.3.x/0.3.1.md) — 2026-11-05

Startup survives malformed reference rows, keyless calls pace to UN Comtrade's limit and disclose unserved periods, services trade gains converted EB10/EB02 series, and partner-only reporter codes get actionable notices.

## [0.3.0](changelog/0.3.x/0.3.0.md) — 2026-11-03 · ⚠️ Breaking

Classification-aware trade workflows with complete commodity rankings and an agent guide.

## [0.2.0](changelog/0.2.x/0.2.0.md) — 2026-10-13 · ⚠️ Breaking

SITC trade queries and reliable preview results.

## [0.1.8](changelog/0.1.x/0.1.8.md) — 2026-10-07

Framework 0.13.13 adoption, validated startup configuration, and refreshed distribution metadata.

## [0.1.7](changelog/0.1.x/0.1.7.md) — 2026-09-20

Framework adoption ^0.12.3 → ^0.13.6: MCP_SESSION_MODE defaults to stateless via createApp; a rejected tool call classifies as InvalidParams with a synthesized recovery hint; unused error-contract entries dropped and COMTRADE_SUBSCRIPTION_KEY wired through both plugin manifests.

## [0.1.6](changelog/0.1.x/0.1.6.md) — 2026-08-21

Framework adoption ^0.10.6 → ^0.12.3: MCP SDK v2 baseline with strict tool inputs and a declared error envelope; empty-result notices move to ctx.enrich across all eight tools; Bun 1.4 pins and a supply-chain install guard

## [0.1.5](changelog/0.1.x/0.1.5.md) — 2026-06-12

Adopt @cyanheads/mcp-ts-core ^0.10.6, add truncated flag to search tools, explicit display identity

## [0.1.4](changelog/0.1.x/0.1.4.md) — 2026-06-10

Trade total accuracy, partner deduplication, services EBOPS lookup, explicit raw-row types

## [0.1.3](changelog/0.1.x/0.1.3.md) — 2026-05-26

package.json metadata, bun run scripts, install badges, FUNDING.yml, Docker image

## [0.1.2](changelog/0.1.x/0.1.2.md) — 2026-05-25

Add mcpName to package.json and trim server.json description for MCP Registry compliance.

## [0.1.1](changelog/0.1.x/0.1.1.md) — 2026-05-25

Fix reference data loading, aggrLevel filtering, and startup log drop — all found in field testing.

## [0.1.0](changelog/0.1.x/0.1.0.md) — 2026-05-25

Initial release — 9 tools and 2 resources for UN Comtrade international merchandise and services trade statistics.
