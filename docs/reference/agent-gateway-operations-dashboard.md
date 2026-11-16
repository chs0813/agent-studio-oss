# Agent Gateway operations consumer

## Owner and contract

The Stats & Usage provider menu includes Agent Gateway. It consumes the existing protected Gateway owners through `src/main/rate-limits/agent-gateway-operations.ts`, `src/main/ipc/rate-limits.ts`, and the existing rate-limits preload bridge. The main process reads the admin credential from the local Gateway `current/.env` owner and issues only six fixed loopback GETs:

- `/admin/model-pool/usage-summary`: source catalogs, cost classes, reported tokens, client/model usage, and routing diagnostics.
- `/admin/model-pool?limit=all&view=admission-summary`: complete classification memberships and per-source text-contract stages/drop reasons, without descriptor matrices or per-model traces.
- `/admin/quota`: account facts, actual upstream reset times, and collection status.
- `/admin/adaptive-routing/outcomes/status`: trustworthy task and mature-cohort counts.
- `/admin/token-savings`: existing compression savings aggregates.
- `/admin/model-pool/operation-audit`: operation request evidence and its explicit quality limits.

`src/shared/agent-gateway-operations.ts` strips non-consumer fields before IPC. No credential, wallet scope identity, raw server error, new provider collector, timer, or account store is passed to the renderer. The web fallback explicitly reports unsupported local-owner access. Partial failure retains other sections; missing amounts/percentages/tokens remain unknown rather than fabricated zero. Paid wallet balance does not determine free-model eligibility. Metadata-query deadlines are distinct from upstream quota reset.

`AgentGatewayUsagePane.tsx` reuses rate-limit update events while mounted and supports manual refresh. `AgentGatewayUsageTables.tsx` renders source/cost counts, clients, and most-used models. The routing funnel counts candidate observations over recorded attempts, not distinct admitted models. Catalog membership does not prove current Auto eligibility. Native overview and provider panels retain their existing default and behavior.

## Acceptance — 2026-10-11

- Associated regressions: 3 Vitest files / 10 tests passed, plus 43 existing Node tests invoked by the normal test command.
- Full project typecheck, changed-code quality (13 files / zero new findings), and production Electron/Vite build passed. This is current-machine source/build verification, not a cross-architecture release package.
- Gated real-reader test passed against the protected live owner without provider inference or quota writes. Earlier reader snapshot: 17 collection sources, 26 catalog/usage sources, 14 trustworthy quality tasks and 0 mature cohorts.
- Hidden, isolated whole Electron app, actual preload/main IPC, actual Stats menu and DOM passed. Final live snapshot: 17 quota rows, 25 source rows, 2 client rows and 2 most-used-model rows; each count was compared with that same live IPC response, not an older fixed target. Window/client/model counts can differ from the earlier reader observation.
- Wallet zero USD is visible as paid-only / no active subscription, unknown quota remains unknown, reset/query columns are separate, and client usage and diagnostics can be scrolled into view.
- Hidden launch uses existing E2E HOME isolation and background activation policy; only a temporary read-only alias to the Gateway credential-owner file is present. No Codex/Claude native credential store is copied. The isolated app is closed and its temporary profile removed.
- Native acceptance found an initially misplaced JSX branch that rendered Grok for the new option. Menu regressions failed for zero and nonzero native agents; the branch was moved to the usage-panel selector and both now pass.

Private operator receipts: `~/.agent-gateway/receipts/studio-operations-20261011/` (`native-reader-proof.json`, `native-ui-proof.json`, screenshot views and bounded diagnostics). No private credentials or raw API payloads are committed.

## Delivery boundary

This verifies the new source and an isolated native app consuming the real Gateway. It does not claim that the user's installed Desktop has loaded this build. Other active Studio worktrees, Codex Headroom, Easel configuration, provider authorization, and Gateway routing remain untouched. Exact installed-consumer deployment remains a separate acceptance boundary. Complete source-by-source eligibility, category usage, compression/net-benefit metrics, natural quality maturity and media-quality improvements remain in the Gateway sole plan; this view does not create those observations.

## Admission-view extension — 2026-10-11

`AgentGatewayAdmissionPane.tsx` consumes the same admission owner as full inventory. Multiple capability assignments overlap, text-contract eligibility is separate from request-specific Auto eligibility, and unknown request/adaptive counts stay null. Source details expand stage input/accepted/dropped/reasons; this adds no classifier, routing gate or collector. Complete-scope validation rejects paged payloads. Associated regressions: 3 files / 13 tests and 43 existing Node tests passed; whole-project typecheck, 9 changed-code quality checks and production Electron/Vite build passed. Live light-view and hidden whole-Electron acceptance passed: 1781 deployment classifications, 4467 overlapping capability memberships, 23 source details and all 7 global stages rendered from the same protected IPC snapshot. Expanding a source reveals stage counts and reasons. The live complete and lightweight owner projections match; response size was 34,914,013 versus 75,713 bytes for that same 1781-deployment catalog. The first read happened before the restarted Gateway listener was ready and failed; the post-readiness test passed. Installed user Desktop remains outside this acceptance.

## Token savings owner extension — 2026-10-11

The same main-only management reader adds `/admin/token-savings?range=24h`, projecting selected fields through the existing IPC/schema. `AgentGatewaySavingsPane` distinguishes verified cumulative history from bounded24h context measurements and provider-input observations. Signed context difference and summed-denominator ratios retain growth; absent measurement remains unknown. Positive cache-read observations are separate. This is estimated context change, not invoice/net task benefit; recovery/retry/output costs are not deducted. History completeness and timestamps remain visible. The existing web stub returns unsupported, without a browser credential/read path. No collection/qualification/polling/state owner is added.

Evidence: reader/renderer RED3missing-consumer cases then14associated tests;43existing Node tests; whole-project typecheck (first caught a missing web stub field, corrected), native/typed quality8changed files and production Electron/Vite build passed. Gateway authentication RED3returned200 then corrected to existing403/401/200. Default pre-commit lint caught a missing brace on the new pane’s early return; fixed, default lint/14associated tests/production build passed again. Gateway sourcec51e7325 now enforces401/401/200/no-store,19future waits unchanged. Actual protected main IPC and hidden whole-Electron savings/menu/admission/usage consumption passed; the same hidden Electron test loaded the real Gateway page and rendered its authenticated savings response. Initial native table-order assertion was corrected to heading-owned tables. Screenshot inspection found packed table headers; layout spacing added,14associated tests/production build/native acceptance and visual review passed. Sourcee1fe720c already adopted on main; this closing layout/doc patch is pending exact remote SHA. Installed user Desktop remains separate. Sole Gateway plan retains per-client/category historical attribution and natural/independent net-benefit requirements.

## Request time window (2026-10-11)

The main-only reader requests `usage-summary?range=24h`, matching the token-savings trend window. Optional `range`/`since` fields survive the existing IPC whitelist and appear above request metrics. Gateway remains the aggregator; Studio neither reparses Ledger nor creates a usage store. The reported log coverage is bounded retained evidence, not a complete-day or historical billing guarantee. Catalog/quotas are current snapshots and media HTTP audit retains its separately labelled sample. Older Gateway responses without window metadata remain compatible.

## Task-quality maintenance consumer — 2026-10-12

The existing admission-summary response now includes optional `taskQualityMaintenance`. The shared IPC schema whitelists aggregate counters by source and nine task families; raw attempts and model descriptors stay in Gateway. `AgentGatewayAdmissionPane.tsx` displays model membership, evidence due, evaluation eligibility, reasons, blockers, and next actions. Counts do not claim completed evaluation, request admission, or natural task success. Missing fields from an older Gateway show “Task quality maintenance has not been reported”; disabled automatic evaluation is separately identified.

Validation: 2 related Vitest files / 16 tests and the test command's 43 Node checks passed; typecheck, changed-code quality, and desktop build passed. A background Electron instance with an isolated home read the actual protected IPC against Gateway `244bcd9a2dd31ab30946bde9e028a252a41e0c57`: 9 families, 1,314 model–family memberships, and source-family rows rendered correctly. All windows stayed hidden. The IPC and UI perform separate reads: stable membership counters matched, while changing reason counters are covered by same-response Gateway reconciliation and isolated UI tests. No installed app replacement or user desktop-menu acceptance is claimed.

Private acceptance artifacts: `~/.agent-gateway/receipts/six-item-closure-20261012/studio/native-quality-maintenance-proof.json`, `native-quality-maintenance.png`, `maintenance-tests-final.log`, `quality-final.log`, and `build.log`.
