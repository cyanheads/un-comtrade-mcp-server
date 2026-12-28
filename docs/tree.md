# un-comtrade-mcp-server - Directory Structure

Generated on: 2026-12-28 13:54:19

```text
un-comtrade-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── changelog/
│   ├── 0.1.x/
│   ├── 0.2.x/
│   ├── 0.3.x/
│   ├── 0.4.x/
│   ├── 0.5.x/
│   └── template.md
├── docs/
│   ├── design.md
│   └── idea.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   └── tool-defs-analysis/
│       └── SKILL.md
├── scripts/
│   ├── build-changelog.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── release-github.ts
│   └── tree.ts
├── skills/
│   └── un-comtrade-guide/
│       └── SKILL.md
├── src/
│   ├── config/
│   │   ├── server-config.ts
│   │   └── tool-input.ts
│   ├── mcp-server/
│   │   ├── prompts/
│   │   │   └── definitions/
│   │   ├── resources/
│   │   │   └── definitions/
│   │   │       ├── countries.resource.ts
│   │   │       └── hs-classification.resource.ts
│   │   └── tools/
│   │       ├── definitions/
│   │       │   ├── commodity-ranking.ts
│   │       │   ├── get-data-availability.tool.ts
│   │       │   ├── get-services-trade.tool.ts
│   │       │   ├── get-top-commodities.tool.ts
│   │       │   ├── get-top-partners.tool.ts
│   │       │   ├── get-top-reporters.tool.ts
│   │       │   ├── get-top-services-partners.tool.ts
│   │       │   ├── get-trade-balance.tool.ts
│   │       │   ├── get-trade-flows.tool.ts
│   │       │   ├── list-service-categories.tool.ts
│   │       │   ├── lookup-countries.tool.ts
│   │       │   └── search-commodities.tool.ts
│   │       ├── commodity-coverage.ts
│   │       ├── comtrade-input.ts
│   │       ├── expanded-selectors.ts
│   │       ├── hs-edition-notice.ts
│   │       ├── partner-notice.ts
│   │       ├── reporter-notice.ts
│   │       ├── services-empty-notice.ts
│   │       ├── sitc-coverage.ts
│   │       ├── trade-batch-input.ts
│   │       ├── trade-page.ts
│   │       └── trade-values.ts
│   ├── services/
│   │   ├── comtrade-data/
│   │   │   ├── comtrade-data-service.ts
│   │   │   ├── types.ts
│   │   │   └── upstream-validation-error.ts
│   │   ├── comtrade-meta/
│   │   │   ├── comtrade-meta-service.ts
│   │   │   └── types.ts
│   │   └── comtrade-reference/
│   │       ├── comtrade-reference-service.ts
│   │       └── types.ts
│   └── index.ts
├── tests/
│   ├── config/
│   │   ├── server-startup.test.ts
│   │   └── session-mode.test.ts
│   ├── fixtures/
│   │   ├── comtrade-meta/
│   │   │   ├── getDA-C-A-B4-414-1996.json
│   │   │   ├── getDA-C-A-HS-152-156-2019-2023.json
│   │   │   ├── getDA-C-A-HS-152-32-156-704-2025.json
│   │   │   ├── getDA-C-A-HS-156-2021-2022.json
│   │   │   ├── getDA-C-A-HS-156-842-704-2021-2022-2024.json
│   │   │   ├── getDA-C-A-HS-2021.json
│   │   │   ├── getDA-C-A-HS-2022.json
│   │   │   ├── getDA-C-M-HS-156-842-202201-202202.json
│   │   │   ├── getDA-S-A-EB-842-2012.json
│   │   │   ├── getMetadata-C-A-B4-414-1996.json
│   │   │   ├── getMetadata-C-A-HS-152-156-2019-2023.json
│   │   │   ├── getMetadata-C-A-SS-356-699-1978.json
│   │   │   ├── getMetadata-C-A-SS-414-1996.json
│   │   │   └── getMetadata-S-A-EB-842-2012.json
│   │   ├── comtrade-preview/
│   │   │   ├── preview-87-chn-2021-854140-854143-m.json
│   │   │   ├── preview-87-chn-2021-854140-x.json
│   │   │   ├── preview-87-chn-2022-854140-854143-m.json
│   │   │   ├── preview-87-chn-2022-854140-x.json
│   │   │   ├── preview-87-tha-services-2009-4-x.json
│   │   │   ├── preview-87-tha-services-2010-4-x.json
│   │   │   ├── preview-87-usa-vnm-2023-total-x.json
│   │   │   ├── preview-87-usa-vnm-2024-total-x.json
│   │   │   ├── preview-88-top-partners-chn-2022-854143-x.json
│   │   │   ├── preview-88-top-reporters-2021-854143-x.json
│   │   │   ├── preview-88-top-reporters-2022-010119-x.json
│   │   │   ├── preview-88-top-reporters-2022-854143-x.json
│   │   │   ├── preview-90-dza-2000-270900-x.json
│   │   │   ├── preview-90-usa-chn-2023-8541-and-subheadings-m.json
│   │   │   └── preview-90-usa-services-2022-all-x.json
│   │   ├── comtrade-world-ag2.json
│   │   └── read-trade-table.ts
│   ├── mcp-server/
│   │   └── tools/
│   │       └── definitions/
│   ├── prompts/
│   ├── resources/
│   │   ├── countries.resource.test.ts
│   │   └── hs-classification.resource.test.ts
│   ├── scripts/
│   │   └── clean-mcpb.test.ts
│   ├── services/
│   │   ├── comtrade-data-batch.test.ts
│   │   ├── comtrade-data-service.test.ts
│   │   ├── comtrade-meta-service.test.ts
│   │   └── comtrade-reference-service.test.ts
│   ├── tools/
│   │   ├── comtrade-batch-contract.test.ts
│   │   ├── comtrade-input-contract.test.ts
│   │   ├── expanded-selectors.test.ts
│   │   ├── get-data-availability.tool.test.ts
│   │   ├── get-services-trade.tool.test.ts
│   │   ├── get-top-commodities.tool.test.ts
│   │   ├── get-top-partners.tool.test.ts
│   │   ├── get-top-reporters.tool.test.ts
│   │   ├── get-top-services-partners.tool.test.ts
│   │   ├── get-trade-balance.tool.test.ts
│   │   ├── get-trade-flows.tool.test.ts
│   │   ├── list-service-categories.tool.test.ts
│   │   ├── lookup-countries.tool.test.ts
│   │   ├── reporter-notice.test.ts
│   │   ├── search-commodities.tool.test.ts
│   │   ├── trade-page.test.ts
│   │   ├── trade-selections.test.ts
│   │   └── trade-values.test.ts
│   └── run-tool-contract.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CITATION.cff
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.scripts.json
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
