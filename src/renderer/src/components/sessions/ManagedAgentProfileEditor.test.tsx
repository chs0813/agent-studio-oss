// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyDirectoryGovernance } from '../../../../shared/managed-agent-directory-types'
import { ManagedAgentProfileEditor } from './ManagedAgentProfileEditor'
import { CreateManagedAgentDialog } from './CreateManagedAgentDialog'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
const initial = () => ({
  ...emptyDirectoryGovernance(),
  projects: [{ id: 'project-a', displayName: 'Business project A' }]
})
const getDirectory = vi.fn()
const saveProfile = vi.fn()
const saveRole = vi.fn()
beforeEach(() => {
  getDirectory.mockResolvedValue(initial())
  saveProfile.mockImplementation(async (value) => ({
    ...initial(),
    revision: 1,
    profiles: [{ agentId: value.agentId, revision: 1, assignments: value.assignments }]
  }))
  saveRole.mockImplementation(async (value) => ({
    ...initial(),
    revision: 1,
    roles: [
      ...initial().roles,
      { id: 'design', name: value.name, responsibilities: value.responsibilities }
    ]
  }))
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { managedAgents: { getDirectory, saveProfile, saveRole, list: vi.fn(async () => []) } }
  })
})
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe('shared Agent profile editor', () => {
  it('saves business project, role and duties against the same identity without workspace mutation', async () => {
    render(<ManagedAgentProfileEditor agentId="stable-agent" />)
    const project = await screen.findByLabelText('Business project')
    fireEvent.change(project, { target: { value: 'project-a' } })
    fireEvent.click(screen.getByLabelText(/主控/))
    fireEvent.change(screen.getByLabelText('Additional responsibilities'), {
      target: { value: 'Close the module' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }))
    await waitFor(() =>
      expect(saveProfile).toHaveBeenCalledExactlyOnceWith({
        agentId: 'stable-agent',
        expectedRevision: 0,
        assignments: [
          {
            projectId: 'project-a',
            roleIds: ['studio-role-controller'],
            responsibilities: 'Close the module'
          }
        ]
      })
    )
    expect(await screen.findByRole('status')).not.toBeNull()
  })

  it('keeps unsaved input after a stale-write failure until explicit reload', async () => {
    saveProfile.mockRejectedValueOnce(new Error('managed_agent_profile_revision_conflict'))
    render(<ManagedAgentProfileEditor agentId="a" />)
    const duties = await screen.findByLabelText('Additional responsibilities')
    fireEvent.change(duties, { target: { value: 'keep my draft' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }))
    expect(await screen.findByRole('alert')).not.toBeNull()
    expect(screen.getByLabelText('Additional responsibilities')).toHaveProperty(
      'value',
      'keep my draft'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Reload latest (replace unsaved input)' }))
    await waitFor(() =>
      expect(screen.getByLabelText('Additional responsibilities')).toHaveProperty('value', '')
    )
  })

  it('passes configured metadata through existing creation, with execution workspace untouched', async () => {
    const onCreated = vi.fn(async () => {})
    render(
      <CreateManagedAgentDialog
        open
        defaultSystem="codex"
        workspaceId="folder-workspace"
        workspacePath={null}
        canCreateIndependentWorktree={false}
        onCreated={onCreated}
        onOpenChange={vi.fn()}
      />
    )
    fireEvent.change(await screen.findByLabelText('Business project'), {
      target: { value: 'project-a' }
    })
    fireEvent.change(screen.getByLabelText('Agent name'), { target: { value: 'Creator' } })
    fireEvent.change(screen.getByLabelText('Default model'), { target: { value: 'light' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Agent' }))
    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceId: 'folder-workspace', displayName: 'Creator' }),
        true,
        {
          expectedRevision: 0,
          // No department yet: the Agent shows under Unassigned, on the tier chosen here.
          modelTier: 'light',
          assignments: [{ projectId: 'project-a', roleIds: [], responsibilities: '' }]
        }
      )
    )
  })

  it('seats the new Agent in an existing post of the chosen department', async () => {
    getDirectory.mockResolvedValue({
      ...initial(),
      organizationUnits: [
        { id: 'dev', name: '开发部', kind: 'department', parentId: null, leadRoleId: 'dev-lead' }
      ],
      roles: [
        { id: 'dev-lead', name: '开发经理', responsibilities: '', organizationUnitId: 'dev' },
        {
          id: 'dev-review',
          name: '代码评审',
          responsibilities: '',
          organizationUnitId: 'dev',
          managerRoleId: 'dev-lead'
        }
      ]
    })
    const onCreated = vi.fn(async () => {})
    render(
      <CreateManagedAgentDialog
        open
        defaultSystem="codex"
        workspaceId="folder-workspace"
        workspacePath={null}
        canCreateIndependentWorktree={false}
        onCreated={onCreated}
        onOpenChange={vi.fn()}
      />
    )
    fireEvent.change(await screen.findByLabelText('Department'), { target: { value: 'dev' } })
    fireEvent.change(screen.getByLabelText('Post'), { target: { value: 'dev-review' } })
    fireEvent.change(screen.getByLabelText('Agent name'), { target: { value: 'Reviewer' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Agent' }))
    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith(expect.anything(), true, {
        expectedRevision: 0,
        // A post that does not lead its department starts on the standard tier.
        modelTier: 'standard',
        assignments: [{ projectId: null, roleIds: ['dev-review'], responsibilities: '' }]
      })
    )
  })
})
