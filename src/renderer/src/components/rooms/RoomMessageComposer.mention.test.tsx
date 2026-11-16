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

const agents: ManagedAgentInstance[] = ['知夏', '林舟'].map((displayName, index) => ({
  id: `agent-${index}`,
  displayName,
  system: 'codex',
  workspaceId: 'fixture',
  workspacePath: null,
  createdAt: '2026-10-03T00:00:00Z',
  lastOpenedAt: null,
  tabId: null
}))
const members: RoomV2Member[] = agents.map((entry) => ({
  schemaVersion: 2,
  roomId: 'room-fixture',
  agentId: entry.id,
  status: 'active',
  role: 'member',
  joinedAt: '2026-10-03T00:00:00Z'
}))
const onSend = vi.fn()

function Fixture({
  activeMembers = members,
  initial = '',
  archived = false,
  mutating = false
}: {
  activeMembers?: RoomV2Member[]
  initial?: string
  archived?: boolean
  mutating?: boolean
}) {
  const [value, setValue] = useState(initial)
  return (
    // The composer's attachment entry carries a tooltip, and a radix tooltip needs the provider
    // that the app mounts once at its root.
    <TooltipProvider>
      <RoomMessageComposer
        archived={archived}
        mutating={mutating}
        activeMembers={activeMembers}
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

function pick(): HTMLTextAreaElement {
  const input = screen.getByLabelText('Room 消息')
  if (!(input instanceof HTMLTextAreaElement)) {
    throw new Error('Room input missing')
  }
  fireEvent.change(input, { target: { value: '@知', selectionStart: 2 } })
  fireEvent.click(screen.getByRole('option', { name: /@知夏/ }))
  return input
}

describe('Room mention composer', () => {
  it('selects two explicit recipients and deduplicates an all-members mention', () => {
    render(<Fixture />)
    const input = pick()
    const next = `${input.value}@林`
    fireEvent.change(input, { target: { value: next, selectionStart: next.length } })
    fireEvent.click(screen.getByRole('option', { name: /@林舟/ }))
    fireEvent.click(screen.getByRole('button', { name: /发送/ }))
    expect(onSend).toHaveBeenLastCalledWith(['agent-0', 'agent-1'])
    const all = `${input.value}@所有`
    fireEvent.change(input, { target: { value: all, selectionStart: all.length } })
    fireEvent.click(screen.getByRole('option', { name: /@所有人/ }))
    fireEvent.click(screen.getByRole('button', { name: /发送/ }))
    expect(onSend).toHaveBeenLastCalledWith(['agent-0', 'agent-1'])
  })

  it('keeps the picker transient and sends the explicitly chosen stable ID', () => {
    render(<Fixture />)
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    const input = pick()
    expect(input).toHaveValue('@知夏 ')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /发送/ }))
    expect(onSend).toHaveBeenCalledExactlyOnceWith(['agent-0'])
  })

  it('supports arrow and Enter selection without sending a model request', () => {
    render(<Fixture />)
    const input = screen.getByLabelText('Room 消息')
    fireEvent.change(input, { target: { value: '@', selectionStart: 1 } })
    const picker = screen.getByRole('listbox', { name: 'Mention Room members' })
    expect(input.getAttribute('aria-controls')).toBe(picker.id)
    expect(
      document.getElementById(input.getAttribute('aria-activedescendant') ?? '')
    ).toHaveTextContent('知夏')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(input).toHaveValue('@林舟 ')
    expect(onSend).not.toHaveBeenCalled()
  })

  it('removing the mention removes the target rather than silently retaining it', () => {
    render(<Fixture />)
    const input = pick()
    fireEvent.change(input, { target: { value: 'plain note' } })
    fireEvent.click(screen.getByRole('button', { name: /发送/ }))
    expect(onSend).toHaveBeenCalledExactlyOnceWith([])
  })

  it('pasting and restoring names never creates a dispatch binding', () => {
    render(<Fixture initial="@知夏 restored" />)
    const input = screen.getByLabelText('Room 消息')
    fireEvent.paste(input)
    fireEvent.change(input, { target: { value: '@林', selectionStart: 2 } })
    fireEvent.keyUp(input, { key: 'v', ctrlKey: true, metaKey: true })
    fireEvent.click(input)
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(input).toHaveValue('@林')
    fireEvent.keyDown(input, { key: 'Enter' })
    // The text still looks like an address, but nothing was ever bound to it.
    expect(onSend).toHaveBeenCalledExactlyOnceWith([])
  })

  it('does not offer suggestions for quotes or fenced code', () => {
    render(<Fixture />)
    const input = screen.getByLabelText('Room 消息')
    for (const value of ['> @知', '```\n@知', '`@知']) {
      fireEvent.change(input, { target: { value, selectionStart: value.length } })
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    }
  })

  it('wrapping an explicit mention in quoted or code content clears its wake target', () => {
    render(<Fixture />)
    const input = pick()
    fireEvent.change(input, { target: { value: '> @知夏 quoted' } })
    fireEvent.click(screen.getByRole('button', { name: /发送/ }))
    expect(onSend).toHaveBeenCalledExactlyOnceWith([])
  })

  it('blocks a selected member removed before sending and preserves the message', () => {
    const view = render(<Fixture />)
    const input = pick()
    view.rerender(<Fixture activeMembers={[]} />)
    expect(screen.getByRole('alert')).toHaveTextContent('the message has not been sent')
    expect(screen.getByRole('button', { name: /发送/ })).toBeDisabled()
    expect(input).toHaveValue('@知夏 ')
    fireEvent.click(screen.getByRole('button', { name: /发送/ }))
    expect(onSend).not.toHaveBeenCalled()
  })

  it('Escape dismisses and IME Enter does not select or send', () => {
    render(<Fixture />)
    const input = screen.getByLabelText('Room 消息')
    fireEvent.change(input, { target: { value: '@知', selectionStart: 2 } })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(input).toHaveValue('@知')
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(onSend).not.toHaveBeenCalled()
  })

  it('does not submit during an existing mutation or from an archived Room', () => {
    const view = render(<Fixture initial="note" mutating />)
    fireEvent.keyDown(screen.getByLabelText('Room 消息'), { key: 'Enter' })
    expect(onSend).not.toHaveBeenCalled()
    view.rerender(<Fixture initial="note" archived />)
    expect(screen.getByRole('button', { name: /发送/ })).toBeDisabled()
  })

  it('sends on Enter and keeps Shift+Enter for a new line', () => {
    render(<Fixture initial="note" />)
    const input = screen.getByLabelText('Room 消息')
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledExactlyOnceWith([])
  })

  it('resolves an open mention picker before Enter can send', () => {
    // Why this is worth a test of its own: with Enter bound to send, a half-typed `@zz` would
    // otherwise dispatch on the keystroke the reader meant as "finish this mention".
    render(<Fixture />)
    const input = screen.getByLabelText('Room 消息')
    fireEvent.change(input, { target: { value: '@zz', selectionStart: 3 } })
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSend).not.toHaveBeenCalled()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledExactlyOnceWith([])
  })

  it('states how many members the send will wake', () => {
    render(<Fixture />)
    pick()
    expect(screen.getByRole('button', { name: /发送/ })).toHaveTextContent('1')
  })
})
