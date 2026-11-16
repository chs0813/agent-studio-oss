// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { RoomCreateDialog } from './RoomCreateDialog'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))

const created: ManagedAgentInstance = {
  id: 'agent-new',
  system: 'codex',
  displayName: 'Reviewer',
  workspaceId: 'floating',
  workspacePath: null,
  createdAt: '2026-10-29T00:00:00Z',
  lastOpenedAt: null,
  tabId: null,
  providerSession: { key: 'session_id', id: 'codex-session' }
}

vi.mock('./RoomNewAgentButton', () => ({
  RoomNewAgentButton: ({ onReady }: { onReady: (instance: ManagedAgentInstance) => void }) => (
    <button type="button" onClick={() => onReady(created)}>
      New Agent
    </button>
  )
}))

afterEach(() => cleanup())

describe('creating an Agent while creating a Room', () => {
  it('lists the new Agent, selects it and makes it a member', async () => {
    const create = vi.fn(async () => undefined)
    render(
      <RoomCreateDialog
        open
        agents={[]}
        discovered={[]}
        discovering={false}
        busy={false}
        error={null}
        onOpenChange={vi.fn()}
        onCreate={create}
      />
    )
    fireEvent.change(screen.getByLabelText('Room 名称'), { target: { value: 'Review' } })
    fireEvent.click(screen.getByRole('button', { name: 'New Agent' }))
    await waitFor(() => expect(screen.getByText('Reviewer')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '创建 Room' }))
    await waitFor(() => expect(create).toHaveBeenCalledOnce())
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ memberAgentIds: ['agent-new'] }))
  })
})
