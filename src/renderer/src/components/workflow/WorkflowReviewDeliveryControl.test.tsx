// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  WorkflowReviewDeliveryViewSchema,
  type WorkflowReviewDeliveryView
} from '../../../../shared/agent-studio/workflow-review-delivery-view'

const listReviewDeliveries = vi.fn()
const readReviewDeliveryArtifact = vi.fn()
const openInFileManager = vi.fn().mockResolvedValue({ ok: true })

import { WorkflowReviewDeliveryControl } from './WorkflowReviewDeliveryControl'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const ACCEPTED_SHA = `sha256:${'a'.repeat(64)}`

function view(overrides: Record<string, unknown> = {}): WorkflowReviewDeliveryView {
  return WorkflowReviewDeliveryViewSchema.parse({
    schemaVersion: 1,
    contractId: 'contract-1',
    workflowRunId: 'run-1',
    roomId: 'room-1',
    status: 'delivered',
    acceptedDraftRefId: 'workflow-output:draft',
    deliveryRefId: 'workflow-delivery:contract-1',
    acceptedArtifact: {
      schemaVersion: 1,
      refId: 'provider-artifact:exec',
      kind: 'studio_file',
      scope: { kind: 'task', id: 'task-run-attempt:exec' },
      uri: 'file:///workspace/review-draft.json',
      mediaType: 'application/json',
      byteLength: 182,
      sha256: ACCEPTED_SHA
    },
    updatedAt: '2026-09-30T00:00:01.000Z',
    ...overrides
  })
}

let container: HTMLDivElement
let root: Root
const render = (ui: React.ReactElement) => {
  act(() => {
    root.render(<TooltipProvider>{ui}</TooltipProvider>)
  })
}
const buttonFor = (label: RegExp) =>
  [...container.querySelectorAll('button')].find((candidate) =>
    label.test(candidate.textContent ?? '')
  )

beforeEach(() => {
  vi.clearAllMocks()
  listReviewDeliveries.mockResolvedValue([])
  readReviewDeliveryArtifact.mockResolvedValue({ ok: false, reason: 'read_failed' })
  vi.stubGlobal('api', {
    workflow: { listReviewDeliveries, readReviewDeliveryArtifact },
    shell: { openInFileManager }
  })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  vi.unstubAllGlobals()
  act(() => root.unmount())
  container.remove()
})

describe('WorkflowReviewDeliveryControl', () => {
  it('shows the accepted sha256 and locates the artifact for a delivered contract', async () => {
    listReviewDeliveries.mockResolvedValue([view()])
    await act(async () => {
      render(<WorkflowReviewDeliveryControl roomId="room-1" />)
    })
    expect(container.querySelector('[data-review-delivery-sha256]')?.textContent).toContain(
      ACCEPTED_SHA.slice(0, 10)
    )
    await act(async () => {
      buttonFor(/Show artifact|显示产物/)!.click()
    })
    expect(openInFileManager).toHaveBeenCalledWith('/workspace/review-draft.json')
  })

  it('matches by workflowRunId when rendering inside Workflow detail', async () => {
    listReviewDeliveries.mockResolvedValue([
      view({ contractId: 'other', workflowRunId: 'run-2' }),
      view()
    ])
    await act(async () => {
      render(<WorkflowReviewDeliveryControl workflowRunId="run-1" />)
    })
    expect(container.querySelector('[data-review-delivery-control]')).not.toBeNull()
    // The matched view is the run-1 contract (delivery ref), not the run-2 decoy.
    expect(container.querySelector('[data-review-delivery-sha256]')?.textContent).toContain(
      ACCEPTED_SHA.slice(0, 10)
    )
  })

  it('renders nothing when no contract was delivered for this room or run', async () => {
    listReviewDeliveries.mockResolvedValue([])
    await act(async () => {
      render(<WorkflowReviewDeliveryControl roomId="room-missing" />)
    })
    expect(container.querySelector('[data-review-delivery-control]')).toBeNull()
  })

  it('offers no open control when the accepted version carries no file artifact', async () => {
    listReviewDeliveries.mockResolvedValue([view({ acceptedArtifact: undefined })])
    await act(async () => {
      render(<WorkflowReviewDeliveryControl roomId="room-1" />)
    })
    expect(buttonFor(/Show artifact|显示产物/)).toBeUndefined()
    expect(container.querySelector('[data-review-delivery-control]')).not.toBeNull()
  })

  it('keeps the control visible but reports failure when the file is unreachable', async () => {
    listReviewDeliveries.mockResolvedValue([view()])
    openInFileManager.mockResolvedValueOnce({ ok: false, reason: 'not-found' })
    await act(async () => {
      render(<WorkflowReviewDeliveryControl roomId="room-1" />)
    })
    await act(async () => {
      buttonFor(/Show artifact|显示产物/)!.click()
    })
    expect(container.textContent).toMatch(/deleted|unreachable|无法|删除/)
  })

  it('renders nothing when the delivery channel is unavailable', async () => {
    vi.stubGlobal('api', { shell: { openInFileManager } })
    await act(async () => {
      render(<WorkflowReviewDeliveryControl roomId="room-1" />)
    })
    expect(container.querySelector('[data-review-delivery-control]')).toBeNull()
  })

  it('does not show a previous room reveal failure after changing rooms', async () => {
    let finish: ((result: { ok: false; reason: 'not-found' }) => void) | undefined
    openInFileManager.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    listReviewDeliveries.mockResolvedValue([
      view(),
      view({ roomId: 'room-2', contractId: 'contract-2' })
    ])
    await act(async () => {
      render(<WorkflowReviewDeliveryControl roomId="room-1" />)
    })
    act(() => {
      buttonFor(/Show artifact|显示产物/)!.click()
    })
    await act(async () => {
      render(<WorkflowReviewDeliveryControl roomId="room-2" />)
    })
    await act(async () => {
      finish?.({ ok: false, reason: 'not-found' })
    })
    expect(container.textContent).not.toMatch(/deleted|unreachable|无法|删除/)
  })

  it('keeps the latest reveal result when earlier requests finish later', async () => {
    let finish: ((result: { ok: false; reason: 'not-found' }) => void) | undefined
    openInFileManager.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    listReviewDeliveries.mockResolvedValue([view()])
    await act(async () => {
      render(<WorkflowReviewDeliveryControl roomId="room-1" />)
    })
    act(() => {
      buttonFor(/Show artifact|显示产物/)!.click()
    })
    await act(async () => {
      buttonFor(/Show artifact|显示产物/)!.click()
    })
    const latest = container.textContent
    await act(async () => {
      finish?.({ ok: false, reason: 'not-found' })
    })
    expect(container.textContent).toBe(latest)
  })
  it('shows the accepted file content in-app when the read succeeds', async () => {
    listReviewDeliveries.mockResolvedValue([view()])
    readReviewDeliveryArtifact.mockResolvedValue({
      ok: true,
      content: '{"title":"accepted"}',
      refId: 'provider-artifact:exec',
      uri: 'file:///workspace/review-draft.json',
      sha256: ACCEPTED_SHA,
      mediaType: 'application/json',
      byteLength: 20
    })
    await act(async () => {
      render(<WorkflowReviewDeliveryControl roomId="room-1" />)
    })
    await act(async () => {
      buttonFor(/View content|查看内容/)!.click()
    })
    expect(readReviewDeliveryArtifact).toHaveBeenCalledWith({ contractId: 'contract-1' })
    const panel = container.querySelector('[data-review-delivery-content]')
    expect(panel?.textContent).toContain('{"title":"accepted"}')
  })

  it('refuses and shows no content when the accepted file drifted', async () => {
    listReviewDeliveries.mockResolvedValue([view()])
    readReviewDeliveryArtifact.mockResolvedValue({ ok: false, reason: 'artifact_drifted' })
    await act(async () => {
      render(<WorkflowReviewDeliveryControl roomId="room-1" />)
    })
    await act(async () => {
      buttonFor(/View content|查看内容/)!.click()
    })
    expect(container.querySelector('[data-review-delivery-content]')).toBeNull()
    expect(container.querySelector('[data-review-delivery-content-refused]')).not.toBeNull()
  })

  it('refuses content whose returned identity differs from the displayed accepted version', async () => {
    listReviewDeliveries.mockResolvedValue([view()])
    readReviewDeliveryArtifact.mockResolvedValue({
      ok: true,
      content: 'different version',
      refId: 'provider-artifact:exec',
      uri: 'file:///workspace/review-draft.json',
      sha256: `sha256:${'b'.repeat(64)}`,
      mediaType: 'application/json',
      byteLength: 17
    })
    await act(async () => {
      render(<WorkflowReviewDeliveryControl roomId="room-1" />)
    })
    await act(async () => {
      buttonFor(/View content|查看内容/)!.click()
    })
    expect(container.querySelector('[data-review-delivery-content]')).toBeNull()
    expect(container.querySelector('[data-review-delivery-content-refused]')).not.toBeNull()
  })

  it('hides previously accepted content while a fresh read is still pending', async () => {
    listReviewDeliveries.mockResolvedValue([view()])
    readReviewDeliveryArtifact.mockResolvedValueOnce({
      ok: true,
      content: 'old content',
      refId: 'provider-artifact:exec',
      uri: 'file:///workspace/review-draft.json',
      sha256: ACCEPTED_SHA,
      mediaType: 'application/json',
      byteLength: 11
    })
    let finish: ((value: { ok: false; reason: 'artifact_drifted' }) => void) | undefined
    readReviewDeliveryArtifact.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    await act(async () => {
      render(<WorkflowReviewDeliveryControl roomId="room-1" />)
    })
    await act(async () => {
      buttonFor(/View content|查看内容/)!.click()
    })
    expect(container.querySelector('[data-review-delivery-content]')).not.toBeNull()
    act(() => {
      buttonFor(/View content|查看内容/)!.click()
    })
    expect(container.querySelector('[data-review-delivery-content]')).toBeNull()
    await act(async () => {
      finish?.({ ok: false, reason: 'artifact_drifted' })
    })
    expect(container.querySelector('[data-review-delivery-content-refused]')).not.toBeNull()
  })
})
