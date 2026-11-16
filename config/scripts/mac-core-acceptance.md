# Mac core acceptance gate

`mac-core-acceptance.mjs` is the release gate for the first Mac-local Agent Studio scope. It
orchestrates existing acceptance programs; it does not launch Electron or call a provider unless
the caller passes both `--execute` and (for provider stages) `--execute-providers`.

```sh
node config/scripts/mac-core-acceptance.mjs \
  --manifest config/scripts/mac-core-acceptance.example.json \
  --execute \
  --execute-providers
```

Every stage must write a fresh JSON receipt to `ORCA_ACCEPTANCE_STAGE_RECEIPT`. An exit code of zero
without that receipt fails. The receipt contract is:

```json
{
  "schemaVersion": "agent-studio-mac-core-acceptance-stage.v1",
  "stageId": "manifest-stage-id",
  "gate": "agent",
  "generatedAt": "2026-09-22T00:00:00.000Z",
  "status": "passed",
  "assertions": { "directoryVisible": true },
  "identities": {
    "providers": [{ "provider": "codex" }],
    "sessions": [{ "provider": "codex", "sessionId": "..." }],
    "runs": [],
    "tasks": [],
    "artifacts": []
  }
}
```

Assertions may be split across multiple stages in the same gate. This allows thin receipt adapters
around the existing scripts instead of duplicating their logic:

- Agent: `studio-organization-business.real.test.ts` with the existing stable test Agent bindings,
  `agent-studio-session-history-acceptance.mjs`, plus a real terminal send-receipt probe.
- Workflow: original n8n source UI and consumer cutover acceptance; retained V2 definitions are
  read-only. The retired candidate canvas/creation scripts called removed V2 authoring APIs and
  are no longer current acceptance commands.
- Room: `room-v2-cross-provider-canary.ts`, plus managed-agent, grant-revocation, and installed-app
  restart stages.
- Workflow: `native-workflow-business-artifact-canary.ts`, original n8n template and consumer
  cutover acceptance, and failure-recovery acceptance.

The example manifest names the current base canaries, but they do not yet emit this normalized
receipt by themselves. Therefore running the example currently fails closed. Do not translate a
base canary's zero exit into assertions it did not prove: for example, the current Room cross-provider
canary reports runtime/store reopen but explicitly reports `appRestartTested: false`.

The final receipt records the installed app version, build version, `app.asar` SHA-256, isolated
profile, stage outcomes, and provider/session/run/task/artifact identities. Any skipped stage,
missing required assertion, stale stage receipt, or missing identity makes the overall status
`failed` and exits with status 2.
