import { describe, expect, it, vi } from 'vitest'
import { OrcaRuntimeService } from '../../orca-runtime'
import { RpcDispatcher } from '../dispatcher'
import type { StudioKnowledgeApprovalRead } from '../../../../shared/studio-knowledge-approval'

const request = {
  id: 'knowledge-read',
  authToken: 'fixture-only',
  method: 'studio.knowledge.readApprovalDecision',
  params: { roomId: 'room', attentionId: 'approval' }
}
const refused: StudioKnowledgeApprovalRead = { ok: false, reason: 'not_found' }

describe('original Studio knowledge approval RPC', () => {
  it('carries the current host reader through unary and WebSocket dispatch', async () => {
    const read = vi.fn(() => refused)
    const dispatcher = new RpcDispatcher({
      runtime: new OrcaRuntimeService(null),
      readStudioKnowledgeApproval: read
    })
    expect(await dispatcher.dispatch(request)).toMatchObject({ ok: true, result: refused })
    const replies: unknown[] = []
    await dispatcher.dispatchStreaming(
      request,
      (reply) => {
        replies.push(JSON.parse(reply))
      },
      { clientKind: 'runtime' }
    )
    expect(replies).toContainEqual(expect.objectContaining({ ok: true, result: refused }))
    expect(read.mock.calls).toEqual([[request.params], [request.params]])
  })

  it('refuses mobile clients on both paths without reading private approval records', async () => {
    const read = vi.fn(() => refused)
    const dispatcher = new RpcDispatcher({
      runtime: new OrcaRuntimeService(null),
      readStudioKnowledgeApproval: read
    })
    const expected = { ok: true, result: { ok: false, reason: 'runtime_scope_required' } }
    expect(await dispatcher.dispatch(request, { clientKind: 'mobile' })).toMatchObject(expected)
    const replies: unknown[] = []
    await dispatcher.dispatchStreaming(
      request,
      (reply) => {
        replies.push(JSON.parse(reply))
      },
      { clientKind: 'mobile' }
    )
    expect(replies).toContainEqual(expect.objectContaining(expected))
    expect(read).not.toHaveBeenCalled()
  })

  it('never accepts caller-supplied authority or hides the original refusal', async () => {
    const read = vi.fn(() => refused)
    const dispatcher = new RpcDispatcher({
      runtime: new OrcaRuntimeService(null),
      readStudioKnowledgeApproval: read
    })
    expect(
      await dispatcher.dispatch({
        ...request,
        params: { ...request.params, approved: true, approver: 'operator' }
      })
    ).toMatchObject({ ok: false })
    expect(read).not.toHaveBeenCalled()
    expect(await dispatcher.dispatch(request)).toMatchObject({ ok: true, result: refused })
  })

  it('does not acquire a new owner when the desktop callback is unavailable', async () => {
    const dispatcher = new RpcDispatcher({ runtime: new OrcaRuntimeService(null) })
    expect(await dispatcher.dispatch(request)).toMatchObject({
      ok: true,
      result: { ok: false, reason: 'studio_owner_unavailable' }
    })
  })
})
