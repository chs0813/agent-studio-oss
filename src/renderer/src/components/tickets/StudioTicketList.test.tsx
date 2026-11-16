import { setPendingRoomFocus } from '../studio-ops/studio-pending-room-focus'
// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StudioTicket } from '../../../../shared/studio-ticket'
import type { StudioTicketListItem } from '../../../../shared/studio-ticket-dispatch-issue'
import { StudioTicketList } from './StudioTicketList'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'zh' },
  translate: (_key: string, fallback: string) => fallback
}))
afterEach(() => cleanup())

const at = '2026-10-28T00:00:00.000Z'
const base: StudioTicket = {
  schemaVersion: 1,
  ticketId: 't-1',
  kind: 'work',
  hire: null,
  staffing: null,
  parentTicketId: null,
  title: '排期工具',
  goal: '定时发布',
  acceptance: '能定时',
  priority: 'normal',
  department: '开发部',
  unitId: 'dev',
  projectId: null,
  requester: { kind: 'agent', roomId: 'tank', agentId: 'chair' },
  source: { kind: 'memo', roomId: 'tank', eventId: 'memo', item: 0 },
  status: 'delivered',
  waitingReason: null,
  returns: 0,
  dispatch: { roomId: 'dev-room', eventId: 'e', leadAgentId: 'lead' },
  report: '做完了',
  reviewNote: null,
  taskContractIds: ['c-1'],
  createdAt: at,
  updatedAt: at
}

function mount(tickets: StudioTicket[], agentId?: string) {
  const reviewTicket = vi.fn(async () => base)
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      roomV2: { listTickets: vi.fn(async () => tickets), reviewTicket },
      n8nEngine: {
        reviewTasks: {
          list: vi.fn(async () => [
            {
              contractId: 'c-1',
              title: '写调度',
              executorAgentId: 'eng',
              contractStatus: 'accepted'
            }
          ])
        }
      }
    }
  })
  render(
    <StudioTicketList
      roomId="tank"
      {...(agentId ? { agentId } : {})}
      agentName={(id) => ({ lead: '开发经理', eng: '工程师' })[id] ?? id}
    />
  )
  return reviewTicket
}

describe('ticket list', () => {
  it('puts what needs the operator first and returns with a note', async () => {
    const reviewTicket = mount([
      { ...base, ticketId: 't-0', title: '已完成的', status: 'accepted' },
      base
    ])
    const items = await screen.findAllByRole('listitem')
    expect(items[0]?.textContent).toContain('排期工具')
    fireEvent.click(screen.getByRole('button', { name: /排期工具/ }))
    expect(await screen.findByText('写调度 · 工程师')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '退回' }))
    fireEvent.change(screen.getByLabelText('需要改什么'), { target: { value: '缺测试' } })
    fireEvent.click(screen.getAllByRole('button', { name: '退回' }).at(-1)!)
    await waitFor(() =>
      expect(reviewTicket).toHaveBeenCalledWith({
        ticketId: 't-1',
        verdict: 'return',
        note: '缺测试'
      })
    )
  })

  it('names the original owner when the post has since changed hands', async () => {
    const changed: StudioTicketListItem = { ...base, leadChanged: true }
    mount([changed])
    expect(await screen.findByText(/原负责人 开发经理/)).toBeTruthy()
  })

  it('in a private chat shows only tickets the Agent leads or requested', async () => {
    mount(
      [
        base,
        {
          ...base,
          ticketId: 't-2',
          title: '别人的',
          requester: { kind: 'operator' },
          dispatch: null
        }
      ],
      'lead'
    )
    await screen.findByText('排期工具')
    expect(screen.queryByText('别人的')).toBeNull()
  })
})

it('focuses a waiting global ticket with a null Room without inventing a dispatch Room', async () => {
  mount([base])
  Element.prototype.scrollIntoView = vi.fn()
  setPendingRoomFocus({
    target: { kind: 'ticket', ticketId: base.ticketId, roomId: null },
    events: []
  })
  render(<StudioTicketList agentName={(id) => id} />)
  await waitFor(() => expect(screen.getByText(base.goal)).toBeTruthy())
})
