import { afterEach, expect, it, vi } from 'vitest'
import { isAbsolute } from 'node:path'
import { codexThreadBrowserEnvConfig } from './codex-thread-browser-env'
import { structuredBrowserSessionId } from '../../shared/structured-browser-session-env'

afterEach(() => vi.unstubAllEnvs())

it('pins the app CLI and scopes shell configuration to each thread', () => {
  const initial = codexThreadBrowserEnvConfig({ workspaceId: 'workspace-a' })
  const resumed = codexThreadBrowserEnvConfig({ workspaceId: 'workspace-b', sessionId: 'thread-b' })
  expect(isAbsolute(String(initial['shell_environment_policy.set.ORCA_CLI_COMMAND'] ?? ''))).toBe(
    true
  )
  expect(initial['shell_environment_policy.set.ORCA_AGENT_WORKSPACE_ID']).toBe('workspace-a')
  expect(initial).not.toHaveProperty(['shell_environment_policy.set.ORCA_AGENT_SESSION_ID'])
  expect(resumed['shell_environment_policy.set.ORCA_AGENT_WORKSPACE_ID']).toBe('workspace-b')
  expect(resumed['shell_environment_policy.set.ORCA_AGENT_SESSION_ID']).toBe('thread-b')

  vi.stubEnv(
    'ORCA_STRUCTURED_CODEX',
    String(initial['shell_environment_policy.set.ORCA_STRUCTURED_CODEX'])
  )
  vi.stubEnv('ORCA_AGENT_SESSION_ID', 'stale-parent')
  vi.stubEnv('CODEX_THREAD_ID', 'thread-a')
  expect(structuredBrowserSessionId()).toBe('thread-a')
})

it('turns off Codex native browser features only for Studio threads', () => {
  const config = codexThreadBrowserEnvConfig({ workspaceId: 'workspace-a' })
  expect(config['features.browser_use']).toBe(false)
  expect(config['features.browser_use_external']).toBe(false)
  expect(config['features.in_app_browser']).toBe(false)
  // Why: desktop control stays available for sites that cannot sign in inside the Studio browser.
  expect(config).not.toHaveProperty(['features.computer_use'])
})
