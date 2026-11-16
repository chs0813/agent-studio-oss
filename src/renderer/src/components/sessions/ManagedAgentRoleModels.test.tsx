// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { ManagedAgentRoleModels } from './ManagedAgentRoleModels'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
afterEach(cleanup)
const role = {
  id: 'engineer',
  name: 'Engineer',
  responsibilities: '',
  suggestedModelTier: 'standard' as const
}
const agents: ManagedAgentInstance[] = ['one', 'two'].map((id) => ({
  id,
  system: 'claude',
  displayName: id,
  workspaceId: 'folder',
  workspacePath: '/work',
  createdAt: '',
  lastOpenedAt: null,
  tabId: null
}))
const snapshot: ManagedAgentDirectorySnapshot = {
  ...emptyDirectoryGovernance(),
  projects: [],
  revision: 4,
  roles: [role],
  modelTiers: { claude: { standard: 'sonnet', strong: 'opus' } },
  profiles: agents.map((agent) => ({
    agentId: agent.id,
    revision: 1,
    modelTier: 'strong',
    assignments: [{ projectId: null, roleIds: [role.id], responsibilities: '' }]
  }))
}

function fixture(stale = false) {
  const saveProfile = vi.fn().mockResolvedValue(snapshot)
  const clear = vi.fn(async () => {
    if (stale) {
      throw new Error('studio_model_preview_stale')
    }
    return { cleared: 2, failed: false }
  })
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      managedAgents: {
        saveProfile,
        clearPostModelOverrides: clear,
        getDirectory: vi.fn(async () => ({ ...snapshot, revision: stale ? 5 : 4 })),
        modelObservations: vi.fn(async () => [
          {
            sessionId: 'native',
            scope: 'private',
            model: 'sonnet',
            source: 'unknown',
            lastExecutionModel: null
          }
        ])
      }
    }
  })
  const reload = vi.fn(async () => snapshot)
  const view = render(
    <ManagedAgentRoleModels
      snapshot={snapshot}
      agents={agents}
      role={role}
      disabled={false}
      onSave={vi.fn()}
      reload={reload}
    />
  )
  return { saveProfile, clear, reload, view }
}

it('previews concrete changes before clearing personal overrides and keeps execution unknown', async () => {
  const f = fixture()
  await screen.findAllByText(/Native record：sonnet/)
  expect(screen.getAllByText(/No verified execution/)).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: 'Unify by post (preview first)' }))
  expect(screen.getByText('one · claude · opus → sonnet')).toBeInTheDocument()
  expect(f.saveProfile).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Clear these personal overrides' }))
  await waitFor(() => expect(f.clear).toHaveBeenCalledOnce())
  expect(f.clear).toHaveBeenCalledWith({ roleId: 'engineer', expectedRevision: 4 })
  expect(f.saveProfile).not.toHaveBeenCalled()
})

it('rejects a stale preview before the first write', async () => {
  const f = fixture(true)
  fireEvent.click(screen.getByRole('button', { name: 'Unify by post (preview first)' }))
  fireEvent.click(screen.getByRole('button', { name: 'Clear these personal overrides' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Personal overrides cleared: 0.')
  expect(f.saveProfile).not.toHaveBeenCalled()
})

it('reports partial failure without retrying or hiding already saved overrides', async () => {
  const f = fixture()
  f.clear.mockResolvedValueOnce({ cleared: 1, failed: true })
  fireEvent.click(screen.getByRole('button', { name: 'Unify by post (preview first)' }))
  fireEvent.click(screen.getByRole('button', { name: 'Clear these personal overrides' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Personal overrides cleared: 1.')
  expect(f.clear).toHaveBeenCalledOnce()
  expect(f.reload).toHaveBeenCalled()
})

it('requires a fresh preview when the directory changes after review', () => {
  const f = fixture()
  fireEvent.click(screen.getByRole('button', { name: 'Unify by post (preview first)' }))
  f.view.rerender(
    <ManagedAgentRoleModels
      snapshot={{ ...snapshot, revision: 5 }}
      agents={agents}
      role={role}
      disabled={false}
      onSave={vi.fn()}
      reload={f.reload}
    />
  )
  expect(screen.getByRole('button', { name: 'Clear these personal overrides' })).toBeDisabled()
  expect(f.clear).not.toHaveBeenCalled()
})

it('shows the saved model, otherwise the tier, otherwise nothing', async () => {
  const openRole = { id: 'post', name: 'Post', responsibilities: '' }
  const rows = [
    {
      id: 'claude-saved',
      system: 'claude' as const,
      tier: 'strong' as const,
      saved: 'opus',
      shown: 'opus'
    },
    {
      id: 'codex-saved',
      system: 'codex' as const,
      tier: 'strong' as const,
      saved: 'gpt-6.1-sol',
      shown: 'gpt-6.1-sol'
    },
    {
      id: 'claude-tier',
      system: 'claude' as const,
      tier: 'light' as const,
      saved: null,
      shown: 'haiku'
    },
    {
      id: 'codex-tier',
      system: 'codex' as const,
      tier: 'standard' as const,
      saved: null,
      shown: 'gpt-6.1-sol'
    },
    {
      id: 'claude-empty',
      system: 'claude' as const,
      tier: null,
      saved: null,
      shown: 'System default'
    },
    {
      id: 'codex-empty',
      system: 'codex' as const,
      tier: null,
      saved: null,
      shown: 'System default'
    },
    {
      id: 'hermes-empty',
      system: 'hermes' as const,
      tier: null,
      saved: null,
      shown: 'antigravity:gemini-3.8-flash-medium'
    },
    {
      id: 'hermes-tier',
      system: 'hermes' as const,
      tier: 'strong' as const,
      saved: null,
      shown: 'antigravity:gemini-3.8-flash-medium'
    },
    {
      id: 'grok-light',
      system: 'grok' as const,
      tier: 'light' as const,
      saved: null,
      shown: 'grok-4.7'
    }
  ]
  const pageAgents: ManagedAgentInstance[] = rows.map((row) => ({
    id: row.id,
    system: row.system,
    displayName: row.id,
    workspaceId: 'folder',
    workspacePath: '/work',
    createdAt: '',
    lastOpenedAt: null,
    tabId: null
  }))
  const pageSnapshot: ManagedAgentDirectorySnapshot = {
    ...emptyDirectoryGovernance(),
    projects: [],
    revision: 1,
    roles: [openRole],
    modelTiers: {
      claude: { strong: 'sonnet', light: 'haiku' },
      codex: { strong: 'gpt-6.1-terra', standard: 'gpt-6.1-sol' },
      hermes: {
        strong: 'antigravity:gemini-3.8-flash-high',
        standard: 'antigravity:gemini-3.8-flash-medium'
      },
      grok: { strong: 'grok-4.7', standard: 'grok-4.7', light: 'grok-4.6' }
    },
    profiles: rows.map((row) => ({
      agentId: row.id,
      revision: 1,
      ...(row.tier ? { modelTier: row.tier } : {}),
      assignments: [{ projectId: null, roleIds: [openRole.id], responsibilities: '' }]
    }))
  }
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      managedAgents: {
        modelObservations: vi.fn(async () => []),
        savedModel: vi.fn(
          async (agentId: string) => rows.find((row) => row.id === agentId)?.saved ?? null
        )
      }
    }
  })
  render(
    <ManagedAgentRoleModels
      snapshot={pageSnapshot}
      agents={pageAgents}
      role={openRole}
      disabled={false}
      onSave={vi.fn()}
    />
  )
  await waitFor(() => {
    for (const row of rows) {
      const article = screen.getByText(`${row.id} · ${row.system}`).closest('article')
      expect(article).toHaveTextContent(row.shown)
    }
  })
  expect(screen.getByText('claude-saved · claude').closest('article')).not.toHaveTextContent(
    'sonnet'
  )
  expect(screen.getByText('codex-saved · codex').closest('article')).not.toHaveTextContent(
    'gpt-6.1-terra'
  )
  expect(screen.getByText('hermes-tier · hermes').closest('article')).not.toHaveTextContent(
    'flash-high'
  )
  expect(screen.getByText('grok-light · grok').closest('article')).not.toHaveTextContent('grok-4.6')
})
