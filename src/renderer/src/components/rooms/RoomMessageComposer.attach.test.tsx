// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { RoomV2Member } from '../../../../shared/room-v2-types'
import { RoomMessageComposer } from './RoomMessageComposer'
import { TooltipProvider } from '@/components/ui/tooltip'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))

const agents: ManagedAgentInstance[] = [
  {
    id: 'agent-0',
    displayName: '知夏',
    system: 'codex',
    workspaceId: 'fixture',
    workspacePath: null,
    createdAt: '2026-10-03T00:00:00Z',
    lastOpenedAt: null,
    tabId: null
  }
]
const members: RoomV2Member[] = [
  {
    schemaVersion: 2,
    roomId: 'room-fixture',
    agentId: 'agent-0',
    status: 'active',
    role: 'member',
    joinedAt: '2026-10-03T00:00:00Z'
  }
]
const onSend = vi.fn()

function Fixture({ archived = false }: { archived?: boolean }) {
  const [value, setValue] = useState('note')
  return (
    // The composer's attachment entry carries a tooltip, and a radix tooltip needs the
    // provider that the app mounts once at its root.
    <TooltipProvider>
      <RoomMessageComposer
        archived={archived}
        mutating={false}
        activeMembers={members}
        agentById={new Map(agents.map((entry) => [entry.id, entry]))}
        composer={value}
        onComposerChange={setValue}
        onSend={onSend}
      />
    </TooltipProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function attachEntry(): HTMLElement {
  // Why the role query rather than a selector on the test hook: it proves the slot is a real
  // button carrying its state in the accessible name, which is the whole claim being made.
  return screen.getByRole('button', { name: '附件 · 尚未接入' })
}

describe('Room composer attachment entry', () => {
  it('holds the slot in the composer and names the state in the label', () => {
    render(<Fixture />)
    const entry = attachEntry()
    // Why the name carries the state rather than being a bare "Attach": the entry is
    // unavailable in every Room, so a plain noun would name a control the reader cannot
    // use and leave the reason nowhere to live.
    expect(entry).toHaveAccessibleName('附件 · 尚未接入')
    expect(entry).toHaveAttribute('aria-disabled', 'true')
  })

  it('stays focusable rather than natively disabled', () => {
    render(<Fixture />)
    const entry = attachEntry()
    // Why not `disabled`: the attribute adds `pointer-events-none`, which would take the
    // tooltip carrying the reason out of reach for the pointer and the tab order both.
    expect(entry).not.toBeDisabled()
    entry.focus()
    expect(entry).toHaveFocus()
  })

  it('does nothing when pressed and leaves the draft alone', () => {
    render(<Fixture />)
    fireEvent.click(attachEntry())
    expect(onSend).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Room 消息')).toHaveValue('note')
  })

  it('keeps the slot in an archived Room so the composer never changes shape', () => {
    render(<Fixture archived />)
    // Why this is worth pinning: the entry exists so the composer's shape is settled
    // before the behaviour lands. Hiding it in one Room state would undo exactly that.
    expect(attachEntry()).toHaveAttribute('aria-disabled', 'true')
  })
})
