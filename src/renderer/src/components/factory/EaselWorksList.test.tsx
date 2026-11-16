// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionArtifactQueryResult } from '../../../../shared/agent-studio/session-artifact-query'
import { buildAgentChatSessionTab } from '../sessions/agent-chat-session'
import { EaselWorksList } from './EaselWorksList'

const fixture = vi.hoisted(
  (): {
    result: SessionArtifactQueryResult | null
    tickets: ReturnType<typeof vi.fn>
    refresh: ReturnType<typeof vi.fn>
  } => ({
    result: null,
    tickets: vi.fn(),
    refresh: vi.fn()
  })
)
vi.mock('@/i18n/i18n', () => ({ i18n: { language: 'zh' } }))
vi.mock('../right-sidebar/use-session-artifacts', () => ({
  useSessionArtifacts: () => ({
    request: {},
    state: { phase: 'resolved', result: fixture.result },
    refresh: fixture.refresh
  })
}))
const tab = buildAgentChatSessionTab({
  title: 'Editor',
  agent: 'codex',
  worktreeId: 'global-floating-terminal',
  providerSession: { key: 'session_id', id: 'session' },
  managedAgentId: 'editor'
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('Easel work list', () => {
  it('reads original scoped artifacts, content versions, ticket links and execution status', async () => {
    fixture.result = {
      status: 'ready',
      matchedTaskCount: 1,
      binding: {
        managedAgentId: 'editor',
        tabId: 'chat',
        provider: 'codex',
        providerSessionId: 'session'
      },
      tasks: [
        {
          taskKey: 'task-key',
          taskId: 'task',
          runId: 'run',
          title: 'Video',
          status: 'completed',
          updatedAt: '2026-11-02T00:00:00Z',
          rejectedArtifactCount: 0,
          artifactRefs: [
            {
              schemaVersion: 1,
              refId: 'work',
              scope: { kind: 'task', id: 'task' },
              kind: 'studio_file',
              uri: 'outputs/video.mp4',
              mediaType: 'video/mp4',
              sha256: `sha256:${'a'.repeat(64)}`
            }
          ]
        }
      ]
    }
    fixture.tickets.mockResolvedValue([
      { ticketId: 'ticket-1', title: 'Campaign', taskContractIds: ['task'] },
      { ticketId: 'other', title: 'Unrelated', taskContractIds: ['different'] }
    ])
    vi.stubGlobal('api', { roomV2: { listTickets: fixture.tickets } })
    render(<EaselWorksList tab={tab} />)
    expect(await screen.findByText('Campaign (ticket-1)')).toBeTruthy()
    expect(screen.getByText('video.mp4')).toBeTruthy()
    expect(screen.getByText('aaaaaaaaaaaa')).toBeTruthy()
    expect(screen.getByText('已完成')).toBeTruthy()
    expect(screen.queryByText('Unrelated')).toBeNull()
    expect(screen.queryByText('素材导入')).toBeNull()
  })

  it('does not query a ticket or material source before a conversation is selected', () => {
    render(<EaselWorksList />)
    expect(screen.getByText('选择岗位会话查看作品。')).toBeTruthy()
    expect(fixture.tickets).not.toHaveBeenCalled()
  })

  it('keeps a failed work source distinct from an empty library', () => {
    fixture.result = { status: 'error', code: 'read_failed' }
    render(<EaselWorksList tab={tab} />)
    expect(screen.getByText('作品来源暂不可读取，请刷新重试。')).toBeTruthy()
    expect(screen.queryByText('当前会话暂无已登记作品。')).toBeNull()
    expect(fixture.tickets).not.toHaveBeenCalled()
  })
})
