import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import type * as NodeOs from 'node:os'
import { join } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process'
import { expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ home: '' }))
vi.mock('node:os', async (original) => ({
  ...(await original<typeof NodeOs>()),
  homedir: () => state.home
}))
import { prepareRoleTemplateClaudeFixture } from './managed-agent-role-template-claude-fixture.mjs'

it.skipIf(process.platform === 'win32')(
  'runs the existing launcher under isolated HOME without copying credentials or deleting shared runtime',
  async () => {
    const base = mkdtempSync(join(tmpdir(), 'agent-studio-claude-runtime-'))
    state.home = join(base, 'original')
    const isolated = join(base, 'isolated')
    const originalBin = join(state.home, '.npm-global', 'bin')
    const runtime = join(state.home, '.agent-gateway', 'current', 'dist', 'server')
    mkdirSync(originalBin, { recursive: true })
    mkdirSync(runtime, { recursive: true })
    const originalEntry = join(runtime, 'index.js')
    writeFileSync(originalEntry, "console.log('existing-package-loaded')\n")
    writeFileSync(
      join(originalBin, 'agent-gateway'),
      `#!/bin/sh\nexec '${process.execPath}' "$HOME/.agent-gateway/current/dist/server/index.js" "$@"\n`,
      { mode: 0o700 }
    )
    writeFileSync(join(state.home, '.agent-gateway', 'credentials.json'), 'PRIVATE_CREDENTIAL')
    const fixture = prepareRoleTemplateClaudeFixture(isolated)
    try {
      const result = await runProcess({
        program: join(isolated, '.npm-global', 'bin', 'agent-gateway'),
        args: [],
        env: { ...process.env, HOME: isolated },
        maxOutputBytes: 4096,
        terminationBarrier: true
      })
      expect(result.code).toBe(0)
      expect(result.stdout.trim()).toBe('existing-package-loaded')
      expect(existsSync(join(isolated, '.agent-gateway', 'credentials.json'))).toBe(false)
      fixture.cleanup()
      expect(existsSync(join(isolated, '.agent-gateway', 'current'))).toBe(false)
      expect(readFileSync(originalEntry, 'utf8')).toContain('existing-package-loaded')
      expect(readFileSync(join(state.home, '.agent-gateway', 'credentials.json'), 'utf8')).toBe(
        'PRIVATE_CREDENTIAL'
      )
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  }
)
