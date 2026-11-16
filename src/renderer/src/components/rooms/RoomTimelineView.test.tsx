// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import type { ComponentProps } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { RoomV2Actor, RoomV2Event } from '../../../../shared/room-v2-types'
import { TooltipProvider } from '@/components/ui/tooltip'
import { RoomTimelineView } from './RoomTimelineView'
import { localDateKey } from './room-timeline-rows'

const virtual = vi.hoisted(() => ({
  count: 0,
  api: {
    getTotalSize: () => virtual.count * 72,
    getVirtualItems: () =>
      Array.from({ length: virtual.count }, (_, index) => ({
        index,
        key: index,
        start: index * 72,
        size: 72
      })),
    measureElement: vi.fn(),
    scrollToIndex: vi.fn()
  }
}))
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => {
    virtual.count = count
    return virtual.api
  }
}))

const OPERATOR: RoomV2Actor = { kind: 'operator', id: 'operator' }
const HERMES: RoomV2Actor = { kind: 'agent', id: 'agent-hermes' }
const GROK: RoomV2Actor = { kind: 'agent', id: 'agent-grok' }
const DAY_ONE = '2026-08-30T11:00:00.000+08:00'
const DAY_TWO = '2026-08-31T09:00:00.000+08:00'

function message(
  sequence: number,
  actor: RoomV2Actor = OPERATOR,
  createdAt: string = DAY_ONE
): RoomV2Event {
  return {
    schemaVersion: 2,
    id: `event-${sequence}`,
    roomId: 'room-a',
    idempotencyKey: `key-${sequence}`,
    type: 'message',
    actor,
    correlationId: 'correlation',
    body: `Message ${sequence}`,
    sequence,
    createdAt
  }
}

const agents = new Map([
  ['agent-hermes', { displayName: 'Hermes 助手' }],
  ['agent-grok', { displayName: 'Grok Auto' }]
])

/**
 * Why every render goes through here: a member's state dot is a Radix tooltip, which throws
 * outside a `TooltipProvider`. The app mounts one at the root (`App.tsx`), so the timeline is
 * always inside one in production; wrapping here keeps the tests honest about that requirement
 * instead of discovering it the first time a row grows a tooltip.
 */
function timeline(props: ComponentProps<typeof RoomTimelineView>): React.JSX.Element {
  return (
    <TooltipProvider>
      <RoomTimelineView {...props} />
    </TooltipProvider>
  )
}

describe('RoomTimelineView conversation surface', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(cleanup)

  it('renders message Markdown through the shared sanitized renderer', async () => {
    // Warm the real lazy chunk so module transformation is outside the DOM assertion timeout.
    await import('@/components/sidebar/CommentMarkdown')
    const { container } = render(
      timeline({
        events: [
          {
            ...message(1, HERMES),
            body: '**Ready**\n\n`result.json`\n\n<script>alert(1)</script>\n[unsafe](javascript:alert(1))'
          }
        ],
        loading: false,
        onLoadOlder: vi.fn()
      })
    )
    await waitFor(() => expect(container.querySelector('strong')?.textContent).toBe('Ready'))
    expect(container.querySelector('code')?.textContent).toBe('result.json')
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull()
  })

  it('shows the operator message as typed instead of as Markdown', () => {
    const body = 'run sum(i*i for i in x) and *keep* this'
    const { container } = render(
      timeline({ events: [{ ...message(1), body }], loading: false, onLoadOlder: vi.fn() })
    )
    expect(container.querySelector('[data-room-operator-text]')?.textContent).toBe(body)
    expect(container.querySelector('em')).toBeNull()
  })

  it('resolves membership events to registry names without changing persisted identity', () => {
    const joined = { ...message(1), type: 'member_added' as const, subjectAgentId: 'agent-grok' }
    const removed = { ...message(2), type: 'member_removed' as const, subjectAgentId: 'agent-grok' }
    render(
      timeline({
        events: [joined, removed],
        loading: false,
        onLoadOlder: vi.fn(),
        agentById: agents
      })
    )
    expect(screen.getByText('Member joined: Grok Auto')).toBeInTheDocument()
    expect(screen.getByText('Member removed: Grok Auto')).toBeInTheDocument()
    expect(joined.subjectAgentId).toBe('agent-grok')
  })

  it('collapses one run of messages from one sender into a single turn', () => {
    const { container } = render(
      timeline({
        events: [message(1), message(2), message(3)],
        loading: false,
        onLoadOlder: vi.fn()
      })
    )

    expect(container.querySelectorAll('[data-room-message-group]')).toHaveLength(1)
    expect(screen.getAllByText('Me')).toHaveLength(1)
    expect(screen.getByText('Message 1')).toBeInTheDocument()
    expect(screen.getByText('Message 3')).toBeInTheDocument()
    // One clock for the turn, not one per line.
    expect(container.querySelectorAll('time')).toHaveLength(1)
  })

  it('gives the turn the timestamp of the message that opened it', () => {
    const { container } = render(
      timeline({
        events: [
          message(1, OPERATOR, '2026-08-30T11:00:00.000+08:00'),
          message(2, OPERATOR, '2026-08-30T11:02:00.000+08:00')
        ],
        loading: false,
        onLoadOlder: vi.fn()
      })
    )

    expect(container.querySelector('time')).toHaveAttribute('datetime', DAY_ONE)
  })

  it('starts a new turn when the sender changes', () => {
    const { container } = render(
      timeline({
        events: [message(1, OPERATOR), message(2, HERMES)],
        loading: false,
        onLoadOlder: vi.fn(),
        agentById: agents
      })
    )

    expect(container.querySelectorAll('[data-room-message-group]')).toHaveLength(2)
    expect(screen.getByText('Me')).toBeInTheDocument()
    expect(screen.getByText('Hermes 助手')).toBeInTheDocument()
  })

  it('starts a new turn when the same sender returns after the grouping gap', () => {
    const { container } = render(
      timeline({
        events: [
          message(1, OPERATOR, '2026-08-30T11:00:00.000+08:00'),
          message(2, OPERATOR, '2026-08-30T11:06:00.000+08:00')
        ],
        loading: false,
        onLoadOlder: vi.fn()
      })
    )

    expect(container.querySelectorAll('[data-room-message-group]')).toHaveLength(2)
    expect(screen.getAllByText('Me')).toHaveLength(2)
  })

  it('closes the turn around a non-message event', () => {
    const joined = { ...message(2), type: 'member_added' as const, subjectAgentId: 'agent-grok' }
    const { container } = render(
      timeline({
        events: [message(1), joined, message(3)],
        loading: false,
        onLoadOlder: vi.fn(),
        agentById: agents
      })
    )

    expect(container.querySelectorAll('[data-room-message-group]')).toHaveLength(2)
    expect(container.querySelectorAll('[data-room-system-event]')).toHaveLength(1)
  })

  it('separates calendar days once each', () => {
    const { container } = render(
      timeline({
        events: [
          message(1, OPERATOR, DAY_ONE),
          message(2, OPERATOR, DAY_TWO),
          message(3, OPERATOR, '2026-08-31T09:05:00.000+08:00')
        ],
        loading: false,
        onLoadOlder: vi.fn()
      })
    )

    const separators = container.querySelectorAll('[data-room-date-separator]')
    expect(separators).toHaveLength(2)
    expect(separators[0]).toHaveAttribute('data-room-date-separator', localDateKey(DAY_ONE))
    expect(separators[1]).toHaveAttribute('data-room-date-separator', localDateKey(DAY_TWO))
    // Two turns, one per day: the separator is also a grouping boundary.
    expect(container.querySelectorAll('[data-room-message-group]')).toHaveLength(2)
  })

  it('anchors older navigation rather than jumping to the latest message', () => {
    const load = vi.fn().mockResolvedValue(undefined)
    const view = render(
      timeline({
        events: [message(3), message(4, HERMES)],
        loading: false,
        onLoadOlder: load,
        agentById: agents
      })
    )
    expect(virtual.api.scrollToIndex).toHaveBeenLastCalledWith(2, { align: 'end' })
    fireEvent.click(screen.getByRole('button', { name: 'Load earlier messages' }))
    view.rerender(
      timeline({
        events: [message(1), message(2, HERMES), message(3), message(4, HERMES)],
        loading: false,
        onLoadOlder: load,
        agentById: agents
      })
    )
    // The anchor is event-3, which is now the fourth row behind the date separator.
    expect(virtual.api.scrollToIndex).toHaveBeenLastCalledWith(3, { align: 'start' })
    expect(screen.queryByRole('button', { name: 'Load earlier messages' })).not.toBeInTheDocument()
  })

  it('does not force-scroll new messages while the user is reading earlier content', () => {
    const load = vi.fn().mockResolvedValue(undefined)
    const view = render(timeline({ events: [message(1)], loading: false, onLoadOlder: load }))
    const scroller = view.container.querySelector('[data-room-v2-timeline]')!
    Object.defineProperties(scroller, {
      scrollHeight: { value: 2000 },
      clientHeight: { value: 500 },
      scrollTop: { value: 0 }
    })
    fireEvent.scroll(scroller)
    virtual.api.scrollToIndex.mockClear()
    view.rerender(
      timeline({
        events: [message(1), message(2, HERMES)],
        loading: false,
        onLoadOlder: load,
        agentById: agents
      })
    )
    expect(virtual.api.scrollToIndex).not.toHaveBeenCalled()
  })

  it('shows a state only for the members the host has reported on', () => {
    const { container } = render(
      timeline({
        events: [message(1, HERMES), message(2, GROK)],
        loading: false,
        onLoadOlder: vi.fn(),
        agentById: agents,
        statusByAgentId: new Map([['agent-hermes', 'working']])
      })
    )

    expect(screen.getByLabelText('Working')).toBeInTheDocument()
    expect(container.querySelectorAll('[data-room-message-group]')).toHaveLength(2)
    // Grok was never reported on, so it must carry no state at all rather than a guessed one.
    expect(screen.queryByLabelText('Done')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Needs attention')).not.toBeInTheDocument()
  })
})
