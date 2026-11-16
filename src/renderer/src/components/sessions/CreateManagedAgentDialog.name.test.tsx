// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CreateManagedAgentDialog } from './CreateManagedAgentDialog'
import { ManagedAgentNameNotice } from './ManagedAgentNameNotice'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string, values: Record<string, string | number> = {}) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (match, name: string) => String(values[name] ?? match))
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('directory-wide name feedback', () => {
  it('creates the connected WorkBuddy identity in the selected workspace without switching systems', async () => {
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { managedAgents: { list: vi.fn(async () => []) } }
    })
    const onCreated = vi.fn()
    const worktree = vi.fn()
    render(
      <CreateManagedAgentDialog
        open
        defaultSystem="workbuddy"
        workspaceId="project-1"
        workspacePath={null}
        canCreateIndependentWorktree
        onCreateIndependentWorktree={worktree}
        onCreated={onCreated}
        onOpenChange={vi.fn()}
      />
    )
    const name = screen.getByLabelText('Agent name')
    fireEvent.change(name, { target: { value: 'Original WorkBuddy role' } })
    expect(screen.getByRole('button', { name: 'Create Agent' }).hasAttribute('disabled')).toBe(
      false
    )
    fireEvent.keyDown(name, { key: 'Enter' })
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce())
    expect(worktree).not.toHaveBeenCalled()
    expect(onCreated.mock.calls[0][0]).toMatchObject({
      system: 'workbuddy',
      workspaceId: 'project-1',
      displayName: 'Original WorkBuddy role'
    })
  })

  it('blocks a cross-system/cross-project collision before workspace creation or Agent opening', async () => {
    const list = vi.fn(async () => [
      { id: 'a', system: 'grok', displayName: 'ＡＬＩＣＥ', workspaceId: 'other-project' }
    ])
    vi.stubGlobal('api', undefined)
    Object.defineProperty(window, 'api', { configurable: true, value: { managedAgents: { list } } })
    const onCreated = vi.fn()
    const worktree = vi.fn()
    render(
      <CreateManagedAgentDialog
        open
        defaultSystem="codex"
        workspaceId="project-1"
        workspacePath={null}
        canCreateIndependentWorktree
        onCreateIndependentWorktree={worktree}
        onCreated={onCreated}
        onOpenChange={vi.fn()}
      />
    )
    fireEvent.change(screen.getByLabelText('Agent name'), { target: { value: 'alice' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Agent' }))
    const { toast } = await import('sonner')
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('不同系统和项目也不能重名'))
    )
    expect(onCreated).not.toHaveBeenCalled()
    expect(worktree).not.toHaveBeenCalled()
  })

  it('translates a race rejected by main and preserves the creation dialog', async () => {
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { managedAgents: { list: vi.fn(async () => []) } }
    })
    const onOpenChange = vi.fn()
    render(
      <CreateManagedAgentDialog
        open
        defaultSystem="codex"
        workspaceId="project-1"
        workspacePath={null}
        canCreateIndependentWorktree={false}
        onCreated={vi.fn(async () => {
          throw new Error('Error invoking remote method: managed_agent_name_conflict')
        })}
        onOpenChange={onOpenChange}
      />
    )
    fireEvent.change(screen.getByLabelText('Agent name'), { target: { value: '林舟' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Agent' }))
    const { toast } = await import('sonner')
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('通讯录中已存在同名'))
    )
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Agent name')).toHaveProperty('value', '林舟')
  })

  it('reports preserved legacy conflicts and incomplete imports without claiming successful cleanup', () => {
    const base = {
      system: 'codex' as const,
      workspaceId: 'p',
      workspacePath: null,
      createdAt: 'now',
      lastOpenedAt: null,
      tabId: null
    }
    render(
      <ManagedAgentNameNotice
        instances={[
          { ...base, id: 'a', displayName: 'Alice' },
          { ...base, id: 'b', displayName: 'ＡＬＩＣＥ' }
        ]}
        error="通讯录导入未完成；旧缓存未删除。"
      />
    )
    expect(screen.getByRole('alert').textContent).toContain(
      'Found 1 existing duplicate-name groups.'
    )
    expect(screen.getByRole('alert').textContent).toContain('旧缓存未删除')
  })
})
