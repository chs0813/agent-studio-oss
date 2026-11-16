// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginHostListEntry } from '../../../../preload/api-types'
import { pluginPanelTabKey } from '../../../../shared/plugins/plugin-tab-key'
import { usePluginPanelsStore } from '@/store/plugin-panels'
import { useAppStore } from '@/store'
import { SuperFactoryPage } from './SuperFactoryPage'
import type { PanelActionCall } from '../right-sidebar/plugin-panel-bridge-host'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'

const mocks = vi.hoisted(
  (): {
    stage: ReturnType<typeof vi.fn>
    viewer: ReturnType<typeof vi.fn>
    callback: ((call: PanelActionCall, value: unknown) => Promise<void>) | undefined
  } => ({ stage: vi.fn(), viewer: vi.fn(), callback: undefined })
)
const selectedRole: ManagedAgentInstance = {
  id: 'factory-writer',
  system: 'codex',
  displayName: 'Writer',
  workspaceId: 'workspace-a',
  workspacePath: '/workspace',
  createdAt: '2026-10-04T00:00:00Z',
  lastOpenedAt: null,
  tabId: null,
  providerSession: { key: 'session_id', id: 'thread-a' }
}
vi.mock('./easel-output-viewer', () => ({ openEaselOutputViewer: mocks.viewer }))
vi.mock('./workshop-skill-task', () => ({ stageWorkshopSkillTask: mocks.stage }))
vi.mock('./WorkshopReviewTask', () => ({
  WorkshopReviewTask: ({ draft }: { draft: { executorAgentId?: string } | null }) => (
    <div data-testid="workshop-review">{draft?.executorAgentId ?? 'over-limit'}</div>
  )
}))

vi.mock('@/components/right-sidebar/PluginPanel', () => ({
  default: ({
    tabKey,
    onActionResult
  }: {
    tabKey: string
    onActionResult?: (call: PanelActionCall, value: unknown) => Promise<void>
  }) => {
    mocks.callback = onActionResult
    return <div data-mounted-panel={tabKey} />
  }
}))
vi.mock('./WorkshopRoleAgents', () => ({
  WorkshopRoleAgents: ({
    onSelectedAgentChange
  }: {
    onSelectedAgentChange?: (agent: ManagedAgentInstance) => void
  }) => (
    <div data-workshop-agent-tools>
      <button onClick={() => onSelectedAgentChange?.(selectedRole)}>Select existing writer</button>
    </div>
  )
}))

function plugin(status: PluginHostListEntry['status'] = 'idle'): PluginHostListEntry {
  return {
    pluginKey: 'studio.easel',
    consentFingerprint: 'test',
    name: 'Easel',
    version: '1.0.0',
    publisher: 'studio',
    status,
    needsReconsent: false,
    isDev: false,
    official: false,
    bundled: false,
    capabilities: [],
    commands: [],
    hasWorker: false,
    restarts: 0,
    panels: [{ id: 'media', title: 'Media', tabKey: pluginPanelTabKey('studio.easel', 'media') }],
    workshops: [
      {
        id: 'media',
        title: 'Media workshop',
        panelId: 'media',
        capabilities: ['image.resize'],
        tabKey: pluginPanelTabKey('studio.easel', 'media')
      }
    ]
  }
}

beforeEach(() => {
  useAppStore.setState({ activeWorktreeId: 'workspace-a' })
  usePluginPanelsStore.setState({ plugins: [plugin()], fetchStatus: 'ready' })
})
afterEach(() => {
  cleanup()
  mocks.stage.mockReset()
  mocks.viewer.mockReset()
  mocks.callback = undefined
  usePluginPanelsStore.setState({ plugins: [], fetchStatus: 'idle' })
})

describe('Super factory workshop lifecycle', () => {
  it('opens existing plugin settings when no workshop is available', () => {
    usePluginPanelsStore.setState({ plugins: [], fetchStatus: 'ready' })
    useAppStore.setState({ activeView: 'super-factory', settingsNavigationTarget: null })
    render(<SuperFactoryPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Plugin settings' }))
    expect(useAppStore.getState()).toMatchObject({
      activeView: 'settings',
      previousViewBeforeSettings: 'super-factory',
      settingsNavigationTarget: { pane: 'plugins', repoId: null }
    })
  })

  it('binds a conversation draft to its explicit source request and only stages it after role choice', async () => {
    const entry = plugin()
    entry.workshops?.[0].capabilities.push('agents.roles')
    usePluginPanelsStore.setState({ plugins: [entry] })
    render(<SuperFactoryPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Open workshop' }))
    const result = {
      workspace: { name: 'business', path: '/workspace' },
      module: 'easel.content',
      sourceHashes: { 'persona.py': '0'.repeat(64), 'templates.py': '0'.repeat(64) },
      value: {
        kind: 'conversation_task',
        prompt: 'A reviewed conversation',
        workspacePath: '/workspace',
        source: null
      }
    }
    await act(async () => {
      await mocks.callback?.(
        { sessionToken: 'owned', action: 'content.read', params: { operation: 'assets.list' } },
        result
      )
    })
    expect(screen.queryByText('Prepared workshop task')).toBeNull()
    await act(async () => {
      await mocks.callback?.(
        {
          sessionToken: 'owned',
          action: 'content.read',
          params: {
            operation: 'chat.prepare',
            assetId: '1'.repeat(32),
            sessionId: 'missing',
            storageKey: 'easel_sessions',
            text: 'Question'
          }
        },
        result
      )
    })
    expect(screen.queryByText('Prepared workshop task')).toBeNull()
    await act(async () => {
      await mocks.callback?.(
        {
          sessionToken: 'owned',
          action: 'content.read',
          params: {
            operation: 'chat.prepare',
            assetId: null,
            sessionId: null,
            storageKey: null,
            text: 'Question'
          }
        },
        result
      )
    })
    expect(mocks.stage).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Select existing writer' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Prepare role draft' }))
    })
    expect(mocks.stage).toHaveBeenCalledExactlyOnceWith(selectedRole, result.value.prompt)
  })
  it('stages the shared XHS authentication prompt only after the explicit auth request and role choice', async () => {
    const entry = plugin()
    entry.workshops?.[0].capabilities.push('agents.roles')
    usePluginPanelsStore.setState({ plugins: [entry] })
    render(<SuperFactoryPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Open workshop' }))
    const value = {
      kind: 'account_auth_task',
      platform: 'xiaohongshu',
      capabilityId: 'skill:xhs-auth',
      prompt: 'Only check the shared XHS account; no publishing'
    }
    await act(async () => {
      await mocks.callback?.(
        {
          sessionToken: 'owned',
          action: 'easel.accounts.read',
          params: { operation: 'accounts.list' }
        },
        value
      )
    })
    expect(screen.queryByText('Prepared workshop task')).toBeNull()
    await act(async () => {
      await mocks.callback?.(
        {
          sessionToken: 'owned',
          action: 'easel.accounts.read',
          params: { operation: 'accounts.auth.prepare', platform: 'xiaohongshu', intent: 'check' }
        },
        value
      )
    })
    expect(mocks.stage).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Select existing writer' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Prepare role draft' }))
    })
    expect(mocks.stage).toHaveBeenCalledExactlyOnceWith(selectedRole, value.prompt)
  })
  it.each(['/workspace', '/other-workspace'])(
    'prepares operating recipes but only stages them in their matching workspace (%s)',
    async (workspacePath) => {
      const entry = plugin()
      entry.workshops?.[0].capabilities.push('agents.roles')
      usePluginPanelsStore.setState({ plugins: [entry] })
      render(<SuperFactoryPage />)
      fireEvent.click(screen.getByRole('button', { name: 'Open workshop' }))
      fireEvent.click(screen.getByRole('button', { name: 'Select existing writer' }))
      await act(async () => {
        await mocks.callback?.(
          { sessionToken: 'owned', action: 'content.read' },
          {
            workspace: { name: 'business', path: workspacePath },
            module: 'easel.content',
            sourceHashes: { 'persona.py': '0'.repeat(64), 'templates.py': '0'.repeat(64) },
            value: {
              kind: 'workflow_task',
              id: 'content-preflight',
              title: 'Preflight',
              workspacePath,
              input: 'Original draft',
              profile: null,
              prompt: 'Ordered original skills, real artifacts only',
              reviewDraft: {
                title: 'Preflight',
                prompt: 'Read pinned original source',
                reviewCriteria: 'Check actual files'
              },
              steps: [
                { skill: 'text-polisher', sha256: `sha256:${'0'.repeat(64)}`, references: [] }
              ]
            }
          }
        )
      })
      const draft = screen.getByRole('button', { name: 'Prepare role draft' })
      if (workspacePath === '/workspace') {
        expect(screen.getByTestId('workshop-review').textContent).toBe(selectedRole.id)
        await act(async () => {
          fireEvent.click(draft)
        })
        expect(mocks.stage).toHaveBeenCalledWith(
          selectedRole,
          'Ordered original skills, real artifacts only'
        )
      } else {
        expect(screen.queryByTestId('workshop-review')).toBeNull()
        expect(draft.hasAttribute('disabled')).toBe(true)
        expect(screen.getByRole('alert').textContent).toContain('Select an Agent')
        fireEvent.click(draft)
        expect(mocks.stage).not.toHaveBeenCalled()
      }
    }
  )
  it('offers native role creation only when the workshop advertises it', () => {
    const entry = plugin()
    for (const workshop of entry.workshops ?? []) {
      workshop.capabilities.push('agents.roles')
    }
    usePluginPanelsStore.setState({ plugins: [entry] })
    render(<SuperFactoryPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Open workshop' }))
    expect(document.querySelector('[data-workshop-agent-tools]')).not.toBeNull()
    act(() => {
      usePluginPanelsStore.setState({ plugins: [plugin()] })
    })
    expect(document.querySelector('[data-workshop-agent-tools]')).toBeNull()
  })
  it('offers a real script task and stages it only after the user chooses the selected role draft', async () => {
    const entry = plugin()
    entry.workshops?.[0].capabilities.push('agents.roles')
    usePluginPanelsStore.setState({ plugins: [entry] })
    render(<SuperFactoryPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Open workshop' }))
    const value = {
      workspace: { name: 'workspace' },
      module: 'easel.content',
      sourceHashes: { 'persona.py': '0'.repeat(64), 'templates.py': '0'.repeat(64) },
      value: {
        kind: 'script_task',
        skill: 'video-script',
        mode: 'short',
        sourceAuthority: 'skills/openclaw/video-script/SKILL.md',
        targetSeconds: 30,
        targetCount: 125,
        speed: 250,
        tolerance: 0.1,
        profile: null,
        prompt: 'Original task with its guide',
        skillSha256: `sha256:${'0'.repeat(64)}`,
        references: [],
        missingReferences: [],
        expectedOutputs: {
          script: 'outputs/topic/script.md',
          narration: 'outputs/topic/narration.txt'
        },
        input: {
          topic: 'topic',
          targetSeconds: 30,
          mode: 'short',
          platform: null,
          contentType: null,
          tone: null,
          keyPoints: 'facts'
        }
      }
    }
    await act(async () => {
      await mocks.callback?.({ sessionToken: 'owned', action: 'content.write' }, value)
    })
    expect(mocks.stage).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Prepare role draft' }))
    })
    expect(mocks.stage).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Select existing writer' }))
    await act(async () => {
      await mocks.callback?.({ sessionToken: 'owned', action: 'content.write' }, value)
    })
    expect(mocks.stage).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Prepare role draft' }))
    })
    expect(mocks.stage).toHaveBeenCalledExactlyOnceWith(
      selectedRole,
      'Original task with its guide'
    )
    const staleCallback = mocks.callback
    act(() => useAppStore.setState({ activeWorktreeId: 'workspace-b' }))
    await act(async () => {
      await staleCallback?.({ sessionToken: 'owned', action: 'content.write' }, value)
    })
    expect(screen.queryByText('Prepared workshop task')).toBeNull()
    const beforeDisable = mocks.callback
    act(() => usePluginPanelsStore.setState({ plugins: [plugin('disabled')] }))
    act(() => usePluginPanelsStore.setState({ plugins: [entry] }))
    await act(async () => {
      await beforeDisable?.({ sessionToken: 'owned', action: 'content.write' }, value)
    })
    expect(screen.queryByText('Prepared workshop task')).toBeNull()
    await act(async () => {
      await mocks.callback?.({ sessionToken: 'owned', action: 'content.write' }, value)
    })
    expect(screen.getByText('Prepared workshop task')).toBeTruthy()
  })
  it('opens the existing plugin panel and unmounts it when disabled', () => {
    render(<SuperFactoryPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Open workshop' }))
    expect(
      document.querySelector('[data-mounted-panel="plugin:studio.easel/media"]')
    ).not.toBeNull()
    act(() => {
      usePluginPanelsStore.setState({ plugins: [plugin('disabled')] })
    })
    expect(document.querySelector('[data-mounted-panel]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Open workshop' }).hasAttribute('disabled')).toBe(
      true
    )
  })

  it.each(['pending', 'errored', 'disabled'] as const)('does not activate %s plugins', (status) => {
    usePluginPanelsStore.setState({ plugins: [plugin(status)] })
    render(<SuperFactoryPage />)
    const open = screen.getByRole('button', { name: 'Open workshop' })
    fireEvent.click(open)
    expect(open.hasAttribute('disabled')).toBe(true)
    expect(document.querySelector('[data-mounted-panel]')).toBeNull()
  })

  it('requires renewed consent and tolerates an older host without workshops', () => {
    usePluginPanelsStore.setState({ plugins: [{ ...plugin(), needsReconsent: true }] })
    const { rerender } = render(<SuperFactoryPage />)
    expect(screen.getByRole('button', { name: 'Open workshop' }).hasAttribute('disabled')).toBe(
      true
    )
    act(() => {
      usePluginPanelsStore.setState({ plugins: [{ ...plugin(), workshops: undefined }] })
    })
    rerender(<SuperFactoryPage />)
    expect(screen.getByText('No workshops installed')).not.toBeNull()
  })
})

it.each([
  ['report.html', 'html'],
  ['sound.mp3', 'audio'],
  ['clip.mp4', 'video']
])(
  'opens only a matching native %s viewer response and reveals the workspace',
  async (name, format) => {
    const entry = plugin()
    entry.workshops?.[0].capabilities.push('agents.roles')
    usePluginPanelsStore.setState({ plugins: [entry] })
    const close = vi.fn()
    render(<SuperFactoryPage onClose={close} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open workshop' }))
    const path = `outputs/docs/${name}`
    const call = {
      sessionToken: 's'.repeat(32),
      action: 'content.read',
      params: { operation: 'outputs.viewer', path }
    }
    const target = {
      kind: 'output_viewer',
      path,
      format,
      worktreeId: 'workspace-a',
      workspacePath: '/workspace',
      filePath: `/workspace/${path}`
    }
    const result = {
      workspace: { name: 'workspace' },
      module: 'easel.content',
      sourceHashes: { 'persona.py': '0'.repeat(64), 'templates.py': '0'.repeat(64) },
      value: target
    }
    await act(async () => {
      await mocks.callback?.(
        { ...call, params: { operation: 'outputs.preview', path: target.path } },
        result
      )
    })
    expect(mocks.viewer).not.toHaveBeenCalled()
    await act(async () => {
      await mocks.callback?.(call, {
        ...result,
        value: { ...target, path: 'outputs/docs/another.html' }
      })
    })
    expect(mocks.viewer).not.toHaveBeenCalled()
    await act(async () => {
      await mocks.callback?.(call, result)
    })
    expect(mocks.viewer).toHaveBeenCalledExactlyOnceWith(target, 'workspace-a')
    expect(close).toHaveBeenCalledOnce()
  }
)
