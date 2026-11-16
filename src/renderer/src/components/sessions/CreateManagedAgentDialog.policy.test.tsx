// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CreateManagedAgentDialog } from './CreateManagedAgentDialog'
import { emptyDirectoryGovernance } from '../../../../shared/managed-agent-directory-types'
import type { ManagedAgentCreationProfile } from '../../../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, text: string) => text
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function setup(supported = true) {
  const snapshot = {
    ...emptyDirectoryGovernance(),
    projects: [],
    ...(supported ? { codexReadOnlyAtCreation: true } : {})
  }
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      managedAgents: {
        list: vi.fn(async () => []),
        getDirectory: vi.fn(async () => snapshot)
      }
    }
  })
  const onCreated = vi.fn(
    async (
      _instance: ManagedAgentInstance,
      _open: boolean,
      _profile?: ManagedAgentCreationProfile
    ) => {}
  )
  const props = {
    open: true,
    defaultSystem: 'codex' as const,
    workspaceId: 'folder',
    workspacePath: null,
    canCreateIndependentWorktree: false,
    onCreated,
    onOpenChange: vi.fn()
  }
  const view = render(<CreateManagedAgentDialog {...props} />)
  return { onCreated, props, view }
}

describe('fixed Codex policy creation', () => {
  it('resets an unsaved native policy when the creation form is reopened', async () => {
    const { view, props, onCreated } = setup()
    fireEvent.change(await screen.findByLabelText('Codex native execution policy'), {
      target: { value: 'read-only' }
    })
    view.rerender(<CreateManagedAgentDialog {...props} open={false} />)
    view.rerender(<CreateManagedAgentDialog {...props} open />)
    expect(await screen.findByLabelText('Codex native execution policy')).toHaveProperty(
      'value',
      'native'
    )
    fireEvent.change(screen.getByLabelText('Agent name'), { target: { value: 'Reopened Agent' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Agent' }))
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce())
    expect(onCreated.mock.calls[0][0]).not.toHaveProperty('codexSandboxMode')
  })
  it('stores the selected native policy once, on the created Agent identity', async () => {
    const { onCreated } = setup()
    const policy = await screen.findByLabelText('Codex native execution policy')
    fireEvent.change(policy, { target: { value: 'read-only' } })
    fireEvent.change(screen.getByLabelText('Agent name'), { target: { value: 'Read-only Agent' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Agent' }))
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce())
    expect(onCreated.mock.calls[0][0]).toMatchObject({
      system: 'codex',
      codexSandboxMode: 'read-only'
    })
    expect(onCreated.mock.calls[0][2]).not.toHaveProperty('codexSandboxMode')
  })

  it('leaves the native policy omitted by default', async () => {
    const { onCreated } = setup()
    await screen.findByLabelText('Codex native execution policy')
    fireEvent.change(screen.getByLabelText('Agent name'), { target: { value: 'Default Agent' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Agent' }))
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce())
    expect(onCreated.mock.calls[0][0]).not.toHaveProperty('codexSandboxMode')
  })

  it('does not expose an unsupported switch for an older owner', async () => {
    setup(false)
    await screen.findByLabelText('Business project')
    expect(screen.queryByLabelText('Codex native execution policy')).toBeNull()
  })

  it('does not carry a Codex policy into a different system', async () => {
    const { onCreated } = setup()
    fireEvent.change(await screen.findByLabelText('Codex native execution policy'), {
      target: { value: 'read-only' }
    })
    fireEvent.click(screen.getByRole('radio', { name: 'Grok' }))
    expect(screen.queryByLabelText('Codex native execution policy')).toBeNull()
    fireEvent.change(screen.getByLabelText('Agent name'), { target: { value: 'Grok Agent' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Agent' }))
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce())
    expect(onCreated.mock.calls[0][0]).not.toHaveProperty('codexSandboxMode')
  })
})
