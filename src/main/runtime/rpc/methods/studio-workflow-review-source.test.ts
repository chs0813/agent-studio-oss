import { describe, expect, it, vi } from 'vitest'
import { OrcaRuntimeService } from '../../orca-runtime'
import { RpcDispatcher } from '../dispatcher'
import type { WorkflowReviewSourceRead } from '../../../../shared/agent-studio/workflow-review-source-read'

const method = 'studio.workflowReview.readAcceptedArtifact'
const request = {
  id: 'source-read',
  authToken: 'fixture-only',
  method,
  params: { contractId: 'review-1' }
}
const source: WorkflowReviewSourceRead = {
  ok: true,
  content: 'Accepted source',
  refId: 'accepted-ref',
  uri: 'studio-file://fixture',
  sha256: 'a'.repeat(64),
  mediaType: 'text/plain',
  byteLength: 15,
  source: { contractId: 'review-1', workflowRunId: 'workflow-1' }
}

describe('current Studio review source RPC', () => {
  it('uses the host reader for both unary IPC and unary requests over WebSocket', async () => {
    const read = vi.fn(() => source)
    const dispatcher = new RpcDispatcher({
      runtime: new OrcaRuntimeService(null),
      readStudioWorkflowReviewSource: read
    })
    const direct = await dispatcher.dispatch(request)
    expect(direct).toMatchObject({ ok: true, result: source })
    const replies: unknown[] = []
    await dispatcher.dispatchStreaming(
      request,
      (reply) => {
        replies.push(JSON.parse(reply))
      },
      { clientKind: 'runtime' }
    )
    expect(replies).toContainEqual(expect.objectContaining({ ok: true, result: source }))
    expect(read.mock.calls).toEqual([['review-1'], ['review-1']])
  })

  it('refuses mobile scope before reading private artifact bytes', async () => {
    const read = vi.fn(() => source)
    const dispatcher = new RpcDispatcher({
      runtime: new OrcaRuntimeService(null),
      readStudioWorkflowReviewSource: read
    })
    expect(await dispatcher.dispatch(request, { clientKind: 'mobile' })).toMatchObject({
      ok: true,
      result: { ok: false, reason: 'runtime_scope_required' }
    })
    expect(read).not.toHaveBeenCalled()
  })

  it('does not create a new owner in a runtime without the desktop reader', async () => {
    const dispatcher = new RpcDispatcher({ runtime: new OrcaRuntimeService(null) })
    expect(await dispatcher.dispatch(request)).toMatchObject({
      ok: true,
      result: { ok: false, reason: 'studio_owner_unavailable' }
    })
  })

  it('does not accept caller-supplied authority or hide an original artifact refusal', async () => {
    const refused: WorkflowReviewSourceRead = { ok: false, reason: 'artifact_drifted' }
    const read = vi.fn(() => refused)
    const dispatcher = new RpcDispatcher({
      runtime: new OrcaRuntimeService(null),
      readStudioWorkflowReviewSource: read
    })
    expect(
      await dispatcher.dispatch({
        ...request,
        params: { contractId: 'review-1', readStudioWorkflowReviewSource: true }
      })
    ).toMatchObject({ ok: false })
    expect(read).not.toHaveBeenCalled()
    expect(await dispatcher.dispatch(request)).toMatchObject({ ok: true, result: refused })
  })
})
