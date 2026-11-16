// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ManagedAgentNameEditor } from './ManagedAgentNameEditor'
import { updateManagedAgentInstance } from './managed-agent-registry'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'

vi.mock('./managed-agent-registry', () => ({ updateManagedAgentInstance: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

const instance = (system: ManagedAgentInstance['system']): ManagedAgentInstance => ({
  id: 'existing-agent',
  system,
  displayName: 'Original',
  workspaceId: 'original-workspace',
  workspacePath: '/original',
  createdAt: '',
  lastOpenedAt: null,
  tabId: 'original-tab',
  providerSession: { key: 'session_id', id: 'original-thread' }
})

describe('original managed Agent rename owner', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy'] as const)(
    'renames %s using its stable Agent id without rewriting the native binding',
    async (system) => {
      const existing = instance(system)
      const before = structuredClone(existing)
      vi.mocked(updateManagedAgentInstance).mockResolvedValue([
        { ...existing, displayName: 'Renamed' }
      ])
      const onSaved = vi.fn()
      render(<ManagedAgentNameEditor instance={existing} onSaved={onSaved} />)
      fireEvent.change(screen.getByRole('textbox'), { target: { value: '  Renamed  ' } })
      const form = screen.getByRole('textbox').closest('form')
      if (!form) {
        throw new Error('rename form missing')
      }
      fireEvent.submit(form)
      await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
      expect(updateManagedAgentInstance).toHaveBeenCalledExactlyOnceWith(existing.id, {
        displayName: 'Renamed'
      })
      expect(existing).toEqual(before)
    }
  )

  it('shares the save form with explicit native name registration', async () => {
    const saveName = vi.fn().mockResolvedValue(undefined)
    const onSaved = vi.fn()
    render(
      <ManagedAgentNameEditor
        instance={{ id: 'native-group', displayName: 'Original' }}
        saveName={saveName}
        onSaved={onSaved}
      />
    )
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '  Review lead  ' } })
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
    expect(saveName).toHaveBeenCalledExactlyOnceWith('Review lead')
    expect(updateManagedAgentInstance).not.toHaveBeenCalled()
  })

  it('retains the editor and original identity when the durable owner rejects a duplicate', async () => {
    vi.mocked(updateManagedAgentInstance).mockRejectedValue(
      new Error('managed_agent_name_conflict')
    )
    const onSaved = vi.fn()
    render(<ManagedAgentNameEditor instance={instance('claude')} onSaved={onSaved} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Taken' } })
    const form = screen.getByRole('textbox').closest('form')
    if (!form) {
      throw new Error('rename form missing')
    }
    fireEvent.submit(form)
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    expect(onSaved).not.toHaveBeenCalled()
    expect(screen.getByRole('textbox')).toHaveProperty('value', 'Taken')
  })
})
