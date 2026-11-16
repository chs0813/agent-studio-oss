# Current accepted workflow source RPC

`studio.workflowReview.readAcceptedArtifact` reads the accepted artifact of a delivered workflow review through the desktop process's current orchestration owner. Its strict params schema is `{ contractId: string }`, using the existing `WorkflowReviewContractIdRequestSchema`.

```mermaid
flowchart LR
  Consumer[Runtime client] --> Auth[Existing runtime authentication]
  Auth --> Registry[Canonical RPC method registry]
  Registry --> Callback[Desktop host reader callback]
  Callback --> Owner[Current process owner]
  Owner --> Reader[Original accepted artifact reader]
  Reader --> Consumer
```

The callback is supplied by [desktop runtime launch](../../src/main/startup/main-process-runtime-launch.ts). The unary and WebSocket dispatchers carry it in their host context. A request body cannot supply or replace it. [The owner slot](../../src/main/startup/studio-orchestration-owner.ts) exposes a read-only `current()` lookup; the source reader resolves that lookup on every call and never acquires another owner or reopens its database.

The [source reader](../../src/main/workflow/workflow-review-source-reader.ts) delegates to [the accepted artifact reader](../../src/main/workflow/workflow-review-accepted-artifact-read.ts). Execution reads use the current reviewExecutionAuthority router for n8n and retained native history. Existing delivered status, original run, execution host, approved root, realpath, media, size and accepted byte hash checks remain authoritative. Hash equality alone does not authorize a read.

On success, `result` contains the original accepted artifact fields, including `content`, `uri`, `sha256`, `mediaType` and `byteLength`, plus factual `source: { contractId, workflowRunId }`. Original reader refusals, including artifact drift, are returned unchanged. A missing desktop callback or released owner yields `studio_owner_unavailable`; mobile scope cannot read through this method. The original runtime transport may reject authentication or scope before dispatch.

A successful RPC envelope can contain a refused domain result. Consumers must check both envelope `ok` and `result.ok`, and must not replace a current refusal with a historical saved artifact. Historical delivery remains historical when current artifact bytes drift.

This method uses existing operator/runtime authentication. It does not introduce employee identity, business instance, task-specific `allowed_data` grants, or Gateway prompt/model identifiers. Those upstream permissions must be established before declaring a production employee or private-task closure. A runtime without the desktop host callback returns unavailable.

The [RPC tests](../../src/main/runtime/rpc/methods/studio-workflow-review-source.test.ts) check both dispatcher paths, mobile refusal, missing host capability and caller-supplied authority rejection. The [native source transport test](../../src/main/workflow/workflow-review-source-reader.test.ts) runs existing executor/reviewer fixtures, certified delivery, actual local socket authentication, current body reads, byte drift and owner release. Its simulated provider turns are controlled engineering evidence, not natural usage or financial benefit.
