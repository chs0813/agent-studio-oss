import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { reviewCanaryCodexArgs } from './native-workflow-review-canary-codex'

const directory = mkdtempSync(join(tmpdir(), 'studio-canary-policy-'))
afterAll(() => rmSync(directory, { recursive: true, force: true }))

it('explicitly scopes writes and disables extra temp roots and network', () => {
  const args = reviewCanaryCodexArgs({ directory, model: 'gpt-6-astra', workspaceWrite: true })
  expect(args.filter((value) => value !== '--config')).toEqual([
    'sandbox_mode="workspace-write"',
    'approval_policy="on-request"',
    `sandbox_workspace_write.writable_roots=${JSON.stringify([realpathSync(directory)])}`,
    'sandbox_workspace_write.network_access=false',
    'sandbox_workspace_write.exclude_tmpdir_env_var=true',
    'sandbox_workspace_write.exclude_slash_tmp=true',
    'model="gpt-6-astra"'
  ])
  expect(args.join(' ')).not.toMatch(/danger-full-access|bypass|CODEX_HOME/)
})

it('refuses a missing directory before starting a provider process', () => {
  expect(() =>
    reviewCanaryCodexArgs({
      directory: join(directory, 'missing'),
      model: null,
      workspaceWrite: false
    })
  ).toThrow()
})

it('keeps the default read-only without a model override', () => {
  const args = reviewCanaryCodexArgs({ directory, model: null, workspaceWrite: false })
  expect(args).toContain('sandbox_mode="read-only"')
  expect(args.some((value) => value.startsWith('model='))).toBe(false)
})
