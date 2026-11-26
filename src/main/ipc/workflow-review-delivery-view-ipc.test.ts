import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ipcMain } from 'electron'

const { repository, orchestration } = vi.hoisted(() => {
  const repository = {
    getWorkflowReviewContract: vi.fn(),
    listWorkflowReviewContracts: vi.fn(),
    getReference: vi.fn()
  }
  return { repository, orchestration: { collaborationKernel: { repository } } }
})

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

import { registerWorkflowReviewHandlers } from './workflow-review'
import { setTrustedBrowserRendererWebContentsId } from './browser-renderer-trust'

const handlers = new Map<string, (event: unknown, input: unknown) => unknown>()

function contract(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    contractId: 'contract-1',
    workflowRunId: 'run-1',
    workflowId: 'workflow-1',
    participants: {
      coordinator: { actorId: 'studio:managed-agent:c', systemId: 'claude', sessionId: 's-c' },
      executor: { actorId: 'studio:managed-agent:e', systemId: 'codex', sessionId: 's-e' },
      reviewer: { actorId: 'studio:managed-agent:r', systemId: 'grok', sessionId: 's-r' }
    },
    status: 'delivered',
    draftRefId: 'draft-1',
    acceptedDraftRefId: 'draft-1',
    reviewRefId: 'review-1',
    deliveryRefId: 'workflow-delivery:contract-1',
    reworkRefIds: [],
    reworkCount: 0,
    maxRework: 2,
    createdAt: '2026-09-30T00:00:00.000Z',
    updatedAt: '2026-09-30T00:00:01.000Z',
    ...overrides
  }
}

const artifact = {
  schemaVersion: 1,
  refId: 'draft-1',
  kind: 'studio_file',
  scope: { kind: 'workflow', id: 'run-1' },
  uri: 'file:///tmp/accepted.html',
  mediaType: 'text/html',
  byteLength: 182,
  sha256: `sha256:${'b'.repeat(64)}`
}

beforeEach(() => {
  vi.clearAllMocks()
  handlers.clear()
  vi.mocked(ipcMain.handle).mockImplementation((channel, handler) => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture supplies the repository methods used by the read-only channels; the handler receives test-controlled IPC arguments.
    handlers.set(channel, handler as never)
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture supplies the repository methods used by the read-only channels; the handler receives test-controlled IPC arguments.
  registerWorkflowReviewHandlers(orchestration as never, () => null)
})

describe('workflow review delivery view channels', () => {
  it('projects a delivered contract to its accepted artifact hash over the read channel', () => {
    repository.getWorkflowReviewContract.mockReturnValue(contract())
    repository.getReference.mockReturnValue(artifact)
    const view = handlers.get('workflow:reviewDeliveryGet')!(null, { contractId: 'contract-1' })
    expect(view).toMatchObject({
      contractId: 'contract-1',
      status: 'delivered',
      deliveryRefId: 'workflow-delivery:contract-1',
      acceptedDraftRefId: 'draft-1'
    })
    expect(view).toMatchObject({ acceptedArtifact: { sha256: artifact.sha256 } })
  })

  it('lists only contracts that reached an accepted-or-later state', () => {
    repository.listWorkflowReviewContracts.mockReturnValue([
      contract(),
      contract({ contractId: 'contract-2', status: 'in_review' })
    ])
    repository.getReference.mockReturnValue(artifact)
    const views = handlers.get('workflow:reviewDeliveryList')!(null, undefined)
    expect(views).toHaveLength(1)
    expect(views).toMatchObject([{ contractId: 'contract-1' }])
  })

  it('answers null for an unknown contract rather than inventing a view', () => {
    repository.getWorkflowReviewContract.mockReturnValue(null)
    expect(handlers.get('workflow:reviewDeliveryGet')!(null, { contractId: 'missing' })).toBeNull()
  })

  it('resolves the accepted file artifact through the run node when the ref is a value ref', () => {
    handlers.clear()
    registerWorkflowReviewHandlers(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture supplies the repository methods used by the read-only channels; the handler receives test-controlled IPC arguments.
      orchestration as never,
      () =>
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture supplies the repository methods used by the read-only channels; the handler receives test-controlled IPC arguments.
        ({
          workflowRunId: 'run-1',
          nodes: [
            {
              nodeId: 'executor',
              valueRefs: [{ refId: 'draft-value' }],
              artifactRefs: [
                {
                  schemaVersion: 1,
                  refId: 'provider-artifact:exec',
                  kind: 'studio_file',
                  scope: { kind: 'task', id: 'task-run-attempt:exec' },
                  uri: 'file:///tmp/review-draft.json',
                  mediaType: 'application/json',
                  byteLength: 182,
                  sha256: `sha256:${'f'.repeat(64)}`
                }
              ]
            }
          ]
        }) as never
    )
    repository.getWorkflowReviewContract.mockReturnValue(
      contract({ acceptedDraftRefId: 'draft-value', draftRefId: 'draft-value' })
    )
    repository.getReference.mockReturnValue({
      schemaVersion: 1,
      refId: 'draft-value',
      kind: 'inline_json',
      scope: { kind: 'workflow', id: 'run-1' },
      value: { artifactPath: 'review-draft.json' }
    })
    const view = handlers.get('workflow:reviewDeliveryGet')!(null, {
      contractId: 'contract-1'
    })
    expect(view).toMatchObject({ acceptedArtifact: { refId: 'provider-artifact:exec' } })
  })

  it('exposes a read-artifact channel keyed by contract id', () => {
    expect(handlers.has('workflow:reviewDeliveryReadArtifact')).toBe(true)
    repository.getWorkflowReviewContract.mockReturnValue(null)
    setTrustedBrowserRendererWebContentsId(901)
    const mainFrame = {}
    const event = {
      sender: {
        id: 901,
        isDestroyed: () => false,
        getType: () => 'window',
        getURL: () => process.env.ELECTRON_RENDERER_URL ?? 'file:///app/index.html',
        mainFrame
      },
      senderFrame: mainFrame
    }
    const result = handlers.get('workflow:reviewDeliveryReadArtifact')!(event, {
      contractId: 'missing'
    })
    expect(result).toEqual({ ok: false, reason: 'not_delivered' })
  })

  it('never requires a trusted renderer for these pure reads', () => {
    expect(handlers.has('workflow:reviewDeliveryList')).toBe(true)
    expect(handlers.has('workflow:reviewDeliveryGet')).toBe(true)
  })

  it('refuses content reads from untrusted embedded renderers before accessing the repository', () => {
    const mainFrame = {}
    const event = {
      sender: {
        id: 900,
        isDestroyed: () => false,
        getType: () => 'webview',
        getURL: () => 'https://untrusted.example',
        mainFrame
      },
      senderFrame: mainFrame
    }
    expect(() =>
      handlers.get('workflow:reviewDeliveryReadArtifact')!(event, {
        contractId: 'contract-1'
      })
    ).toThrow('ipc_untrusted_renderer')
    expect(repository.getWorkflowReviewContract).not.toHaveBeenCalled()
  })
})
