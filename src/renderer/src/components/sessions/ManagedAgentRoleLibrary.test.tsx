// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { emptyDirectoryGovernance } from '../../../../shared/managed-agent-directory-types'
import type { CustomRoleTemplate } from '../../../../shared/role-library'
import { CreateManagedAgentDialog } from './CreateManagedAgentDialog'
import { ManagedAgentRoleAssignment } from './ManagedAgentRoleAssignment'
import { RoleLibraryPanel } from './RoleLibraryPanel'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
afterEach(() => cleanup())

const custom: CustomRoleTemplate[] = [
  {
    id: 'custom.writer',
    name: 'Writer',
    versions: [
      { version: '1', content: 'Write posts.', contentHash: 'a'.repeat(64), createdAt: 1 },
      {
        version: '2',
        content: 'Write posts with sources.',
        contentHash: 'b'.repeat(64),
        createdAt: 2
      }
    ]
  }
]
const snapshot = {
  ...emptyDirectoryGovernance(),
  projects: [],
  roleTemplates: custom,
  roleTemplateSystems: ['codex' as const, 'claude' as const]
}

describe('choosing a role when creating an Agent', () => {
  it('fills the name from the role and system and pins the chosen version', async () => {
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        managedAgents: { list: vi.fn(async () => []), getDirectory: vi.fn(async () => snapshot) }
      }
    })
    const onCreated = vi.fn(async () => {})
    render(
      <CreateManagedAgentDialog
        open
        defaultSystem="codex"
        workspaceId="folder"
        workspacePath={null}
        canCreateIndependentWorktree={false}
        onCreated={onCreated}
        onOpenChange={vi.fn()}
      />
    )
    fireEvent.click(await screen.findByRole('option', { name: /^工程实现/ }))
    expect(screen.getByLabelText('Agent name')).toHaveProperty('value', '工程实现 · Codex')
    fireEvent.click(screen.getByRole('radio', { name: 'Claude' }))
    expect(screen.getByLabelText('Agent name')).toHaveProperty('value', '工程实现 · Claude')
    fireEvent.click(screen.getByRole('button', { name: 'Create Agent' }))
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce())
    expect(onCreated.mock.calls[0]).toMatchObject([
      { system: 'claude', displayName: '工程实现 · Claude' },
      true,
      { roleTemplate: { templateId: 'edict.bingbu', version: '1.0.0' } }
    ])
  })
})

describe('creating an Agent in a post with a suggested role', () => {
  it('starts with the post’s role and a name derived from it', async () => {
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        managedAgents: {
          list: vi.fn(async () => []),
          getDirectory: vi.fn(async () => ({
            ...snapshot,
            roles: [
              ...snapshot.roles,
              {
                id: 'ops-1',
                name: '运维工程师',
                responsibilities: '',
                suggestedRoleTemplateId: 'edict.gongbu'
              }
            ]
          }))
        }
      }
    })
    render(
      <CreateManagedAgentDialog
        open
        defaultSystem="codex"
        workspaceId="folder"
        workspacePath={null}
        canCreateIndependentWorktree={false}
        presetPostId="ops-1"
        onCreated={vi.fn(async () => {})}
        onOpenChange={vi.fn()}
      />
    )
    await waitFor(() =>
      expect(screen.getByLabelText('Agent name')).toHaveProperty('value', '基础设施 · Codex')
    )
  })
})

describe('an Agent pinned to an older role version', () => {
  it('offers the newer version and moves only when the user accepts', () => {
    const onChange = vi.fn()
    render(
      <ManagedAgentRoleAssignment
        snapshot={snapshot}
        supported
        selection={{ templateId: 'custom.writer', version: '1', contentHash: 'a'.repeat(64) }}
        customization="notes"
        disabled={false}
        onChange={onChange}
      />
    )
    expect(screen.getByText('Write posts.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Update' }))
    expect(onChange).toHaveBeenCalledWith(
      { templateId: 'custom.writer', version: '2', contentHash: 'b'.repeat(64) },
      'notes'
    )
  })
})

describe('role library', () => {
  it('copies a built-in role into a new custom role', async () => {
    const onSave = vi.fn(async () => snapshot)
    render(<RoleLibraryPanel snapshot={snapshot} onSave={onSave} />)
    fireEvent.click(screen.getByRole('option', { name: /^质量审计/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Copy as custom role' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ name: '质量审计 (copy)', expectedRevision: 0 })
      )
    )
  })
})
