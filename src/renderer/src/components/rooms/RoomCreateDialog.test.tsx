// @vitest-environment happy-dom

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { RoomCreateDialog } from './RoomCreateDialog'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Room creation from discovered local agents', () => {
  it('groups discovered systems and registers an exact session before creating the Room', async () => {
    const upsert = vi.fn(async (instance: ManagedAgentInstance) => instance)
    const create = vi.fn(async () => undefined)
    const discovered = {
      id: 'hermes-1',
      executionHostId: 'local' as const,
      agent: 'hermes' as const,
      sessionId: 'muse-session',
      title: 'Muse',
      cwd: '/tmp/work',
      branch: null,
      model: null,
      filePath: '/tmp/hermes/muse.db',
      codexHome: null,
      createdAt: null,
      updatedAt: '2026-09-24T02:00:00Z',
      modifiedAt: '2026-09-24T02:00:00Z',
      messageCount: 2,
      totalTokens: 0,
      previewMessages: [],
      queuedMessageCount: 0,
      subagentTranscriptCount: 0,
      resumeCommand: '',
      subagent: null
    }
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        managedAgents: { list: vi.fn(async () => []), upsert }
      }
    })
    render(
      <RoomCreateDialog
        open
        agents={[]}
        discovered={[discovered]}
        discovering={false}
        busy={false}
        error={null}
        onOpenChange={vi.fn()}
        onCreate={create}
      />
    )
    await waitFor(() => expect(screen.getByText('hermes · 1')).toBeTruthy())
    expect(screen.queryByLabelText('发言策略')).toBeNull()
    fireEvent.change(screen.getByLabelText('Room 名称'), { target: { value: 'Test Room' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /Muse/ }))
    fireEvent.click(screen.getByRole('button', { name: '创建 Room' }))
    await waitFor(() => expect(create).toHaveBeenCalledOnce())
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        system: 'hermes',
        providerSession: {
          key: 'session_id',
          id: 'muse-session',
          transcriptPath: '/tmp/hermes/muse.db'
        }
      })
    )
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Test Room',
        confidentiality: 'confidential',
        memberAgentIds: [upsert.mock.calls[0][0].id]
      })
    )
  })
})
