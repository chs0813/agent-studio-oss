// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { emptyDirectoryGovernance } from '../../../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { RoomCreateDialog } from './RoomCreateDialog'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'zh' },
  translate: (_key: string, fallback: string) => fallback
}))

afterEach(() => cleanup())

const agent: ManagedAgentInstance = {
  id: 'agent-a',
  system: 'codex',
  displayName: 'Builder',
  workspaceId: 'floating',
  workspacePath: null,
  createdAt: '2026-10-29T00:00:00Z',
  lastOpenedAt: null,
  tabId: null,
  providerSession: { key: 'session_id', id: 'codex-a' }
}

describe('founding a department with its Room', () => {
  it('binds the new Room to the department named in the dialog', async () => {
    const bind = vi.fn(async () => ({ roomId: 'room-new', dispatch: 'needs_project' as const }))
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        managedAgents: {
          getDirectory: vi.fn(async () => ({
            ...emptyDirectoryGovernance(),
            projects: [],
            organizationUnits: [
              { id: 'root', name: '公司', kind: 'group', parentId: null },
              { id: 'ops', name: '运营部', kind: 'department', parentId: 'root', roomId: 'r1' }
            ]
          }))
        },
        roomV2: { bindRoomDepartment: bind }
      }
    })
    render(
      <RoomCreateDialog
        open
        agents={[agent]}
        discovered={[]}
        discovering={false}
        busy={false}
        error={null}
        onOpenChange={vi.fn()}
        onCreate={vi.fn(async () => 'room-new')}
      />
    )
    const select = await screen.findByLabelText('所属部门')
    // A department that already has its Room is not offered.
    expect(screen.queryByRole('option', { name: '运营部' })).toBeNull()
    fireEvent.change(select, { target: { value: '__new__' } })
    fireEvent.change(screen.getByLabelText('部门名称'), { target: { value: '设计部' } })
    fireEvent.change(screen.getByLabelText('Room 名称'), { target: { value: '设计部' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /Builder/ }))
    fireEvent.click(screen.getByRole('button', { name: '创建 Room' }))
    await waitFor(() =>
      expect(bind).toHaveBeenCalledWith({ roomId: 'room-new', unitId: null, name: '设计部' })
    )
  })
})
