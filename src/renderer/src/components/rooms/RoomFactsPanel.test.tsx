// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RoomV2Snapshot } from '../../../../shared/room-v2-api-types'
import { RoomFactsPanel } from './RoomFactsPanel'

vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string, params?: Record<string, string | number>) =>
    fallback.replace(/{{(\w+)}}/g, (_match, name: string) => String(params?.[name] ?? ''))
}))
afterEach(cleanup)

const snapshot = {
  room: { id: 'room-1' },
  members: [],
  attentionItems: [
    {
      schemaVersion: 2,
      id: 'attention-1',
      roomId: 'room-1',
      source: { kind: 'delivery', id: 'room-delivery-internal-id' },
      category: 'human_required',
      status: 'open',
      createdAt: '2026-09-12T12:00:00.000Z',
      updatedAt: '2026-09-12T12:01:00.000Z'
    },
    {
      schemaVersion: 2,
      id: 'attention-2',
      roomId: 'room-1',
      source: { kind: 'delivery', id: 'resolved-id' },
      category: 'delivery_failed',
      status: 'resolved',
      createdAt: '2026-09-12T12:00:00.000Z',
      updatedAt: '2026-09-12T12:01:00.000Z'
    }
  ]
} as unknown as RoomV2Snapshot

describe('RoomFactsPanel', () => {
  it('keeps receipt verification available for quota failures after execution started', () => {
    render(
      <RoomFactsPanel
        snapshot={{
          ...snapshot,
          attentionItems: [
            { ...snapshot.attentionItems[0]!, id: 'room-recovery-quota', category: 'held' }
          ]
        }}
      />
    )
    expect(screen.getByRole('button', { name: '取消这一轮（停止后继续）' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '查看待恢复消息' })).not.toBeInTheDocument()
  })
  it('explains open operator attention without presenting a retry action', () => {
    render(<RoomFactsPanel snapshot={snapshot} />)
    expect(screen.getByText('待处理事项 · 1 项')).toBeInTheDocument()
    expect(screen.getByText('需要人工确认')).toBeInTheDocument()
    expect(screen.getByText(/原 Agent 可能已收到消息/)).toBeInTheDocument()
    expect(screen.queryByText(/重新投递/)).not.toBeInTheDocument()
    expect(screen.getByText('技术详情').closest('details')).not.toHaveAttribute('open')
    expect(screen.getByText(/room-delivery-internal-id/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '取消这一轮（停止后继续）' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /重发|重投/ })).not.toBeInTheDocument()
    expect(screen.queryByText('resolved-id')).not.toBeInTheDocument()
  })

  it.each([
    ['delivery_failed', /没有送到该成员/],
    ['held', /投递已被安全门暂停/],
    ['approval_required', /请到工作流中核对运行与审批节点/]
  ] as const)('provides category-specific guidance for %s', (category, guidance) => {
    const withAttention: RoomV2Snapshot = {
      ...snapshot,
      attentionItems: [{ ...snapshot.attentionItems[0], category }]
    }
    render(<RoomFactsPanel snapshot={withAttention} />)
    expect(screen.getByText(guidance)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('offers resend, edit-and-resend and cancel for an undelivered message', async () => {
    const listUndelivered = vi.fn(async () => [
      {
        attentionId: 'attention-1',
        eventId: 'event-4',
        sequence: 4,
        agentId: 'agent-codex',
        body: '请回群',
        reason: 'room_native_owner_unavailable',
        failedAt: '2026-09-12T12:01:00.000Z'
      }
    ])
    const resolveUndelivered = vi.fn(async () => undefined)
    const checkResendable = vi.fn(async (): Promise<string | null> => null)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the panel reads only these Room methods.
    window.api = {
      roomV2: { listUndelivered, resolveUndelivered, checkResendable }
    } as unknown as typeof window.api
    const onResend = vi.fn(async () => undefined)
    const onRecovered = vi.fn()
    render(
      <RoomFactsPanel
        snapshot={{
          ...snapshot,
          attentionItems: [
            {
              ...snapshot.attentionItems[0],
              source: { kind: 'event', id: 'event-4' },
              category: 'delivery_failed'
            }
          ]
        }}
        agentName={() => '测试·Codex'}
        onResend={onResend}
        onRecovered={onRecovered}
      />
    )
    expect(await screen.findByText('未送达：测试·Codex · 第 4 条')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '修改后重发' }))
    fireEvent.change(screen.getByLabelText('修改要重发的内容'), {
      target: { value: '请改为回报目录' }
    })
    // A busy recipient is explained and nothing is sent or closed.
    checkResendable.mockResolvedValueOnce('room_native_member_busy')
    fireEvent.click(screen.getByRole('button', { name: '发送修改后的内容' }))
    expect(await screen.findByText(/正在处理上一条消息/)).toBeInTheDocument()
    expect(onResend).not.toHaveBeenCalled()
    expect(resolveUndelivered).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '发送修改后的内容' }))
    await vi.waitFor(() => expect(onRecovered).toHaveBeenCalled())
    expect(onResend).toHaveBeenCalledWith('agent-codex', '（补发第 4 条）\n请改为回报目录')
    expect(resolveUndelivered).toHaveBeenCalledWith({
      roomId: 'room-1',
      attentionId: 'attention-1',
      outcome: 'resent'
    })
  })

  it('labels an overlapping-agent workflow as related, not owned by the Room', () => {
    const onOpenWorkflowRun = vi.fn()
    const withWorkflow: RoomV2Snapshot = {
      ...snapshot,
      attentionItems: [
        {
          ...snapshot.attentionItems[0],
          source: { kind: 'workflow', id: 'run-related' },
          category: 'approval_required'
        }
      ]
    }
    render(<RoomFactsPanel snapshot={withWorkflow} onOpenWorkflowRun={onOpenWorkflowRun} />)
    expect(screen.getByText('相关智能体的工作流待审批')).toBeInTheDocument()
    expect(screen.getByText(/此处不是审批入口/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '查看该工作流运行' }))
    expect(onOpenWorkflowRun).toHaveBeenCalledExactlyOnceWith('run-related')
  })

  it('leaves the member roster to the status section instead of listing it twice', () => {
    const withMember = {
      ...snapshot,
      members: [{ agentId: 'agent-1', status: 'active' }]
    } as unknown as RoomV2Snapshot
    render(<RoomFactsPanel snapshot={withMember} />)
    // Why this asserts an absence: the roster moved to `RoomMemberStatusPanel`, which owns the one
    // list of members in the details pane. A member row reappearing here would be a second list of
    // the same Agents, and the surface could then disagree with itself about one of them.
    expect(screen.queryByText(/agent-1/)).not.toBeInTheDocument()
  })
})
