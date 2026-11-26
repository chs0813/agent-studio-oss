import { codexThreadBrowserEnvConfig } from './codex-thread-browser-env'
import { expect, it, vi } from 'vitest'
import type { StudioMcpResolvedServer } from '../../shared/studio-mcp'
import { CodexMcpSessions } from './codex-mcp-sessions'
import type { CodexMcpRequest } from './codex-mcp-project-scope'

const binding = { agent: 'codex' as const, sessionId: 'original', cwd: '/local/checkout' }
const server: StudioMcpResolvedServer = {
  name: 'notes',
  server: { transport: 'stdio', command: 'fixture', args: [] }
}

it('applies per-thread additions and removes only its prior additional override', async () => {
  let values: StudioMcpResolvedServer[] = [server]
  const guard = vi.fn()
  const request = vi.fn(async (method: string) =>
    method === 'config/read'
      ? {
          config: {
            ...codexThreadBrowserEnvConfig(binding),
            mcp_servers: { notes: { command: 'now-native', args: [] } }
          },
          layers: []
        }
      : {}
  )
  const policy = new CodexMcpSessions(async () => values)
  await policy.beforeSend({ ...binding, model: 'stale-seed' }, request, () => false, guard)
  expect(request).toHaveBeenLastCalledWith('thread/resume', {
    threadId: 'original',
    cwd: '/local/checkout',
    excludeTurns: true,
    config: {
      ...codexThreadBrowserEnvConfig(binding),
      mcp_servers: { notes: { command: 'fixture', args: [] } }
    }
  })
  expect(guard).toHaveBeenCalledOnce()
  await policy.beforeSend(binding, request, () => false, guard)
  expect(request).toHaveBeenCalledTimes(2)
  values = []
  await policy.beforeSend(binding, request, () => false, guard)
  expect(request).toHaveBeenLastCalledWith('thread/resume', {
    threadId: 'original',
    cwd: '/local/checkout',
    excludeTurns: true,
    config: {
      ...codexThreadBrowserEnvConfig(binding),
      mcp_servers: { notes: { command: 'now-native', args: [] } }
    }
  })
})

it('does not mutate a live turn or start an RPC when no distribution exists', async () => {
  const request = vi.fn(async () => ({}))
  const policy = new CodexMcpSessions(async () => [])
  await policy.beforeSend(binding, request, () => false)
  expect(request).not.toHaveBeenCalled()
  const configured = new CodexMcpSessions(async () => [server])
  await expect(configured.beforeSend(binding, request, () => true)).rejects.toThrow(
    'native_session_busy'
  )
  expect(request).not.toHaveBeenCalled()
})

it('preserves active original project declarations without forwarding their server values', async () => {
  const request = vi.fn(async () => ({
    config: {
      ...codexThreadBrowserEnvConfig(binding),
      mcp_servers: { notes: { command: 'private-project-value', args: [] } }
    },
    layers: [
      {
        name: { type: 'project' },
        config: {
          ...codexThreadBrowserEnvConfig(binding),
          mcp_servers: { notes: { command: 'private-project-value' } }
        },
        disabledReason: null
      }
    ]
  }))
  const policy = new CodexMcpSessions(async () => [server])
  const prepared = await policy.prepareStart(binding, request)
  expect(prepared.config).toBeUndefined()
  expect(prepared.additionalNames).toEqual([])
  policy.remember(binding.sessionId, prepared.values, prepared.additionalNames)
  await policy.beforeSend(binding, request, () => false)
  expect(request).toHaveBeenCalledOnce()
  expect(JSON.stringify(request.mock.calls)).not.toContain('private-project-value')
})

it('fails closed if the native owner cannot prove project layers, rather than guessing precedence', async () => {
  const policy = new CodexMcpSessions(async () => [server])
  const request = vi.fn<CodexMcpRequest>(async () => ({ config: {} }))
  await expect(policy.beforeSend(binding, request, () => false)).rejects.toThrow(
    'studio_mcp_project_scope_unverified'
  )
  expect(request.mock.calls.map((call) => call[0])).toEqual(['config/read'])
})
