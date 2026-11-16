import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '../../shared/child-process/run-process'
import { resolveCodexCommand } from '../../shared/node-cli-command-resolution'

const PROBE_TIMEOUT_MS = 5_000

export async function resolveCodexAppServerCommand(): Promise<string> {
  const resolved = resolveCodexCommand()
  const candidates = [resolved]
  if (process.platform === 'darwin') {
    for (const root of ['/Applications', join(homedir(), 'Applications')]) {
      const bundled = join(root, 'ChatGPT.app', 'Contents', 'Resources', 'codex')
      if (existsSync(bundled) && !candidates.includes(bundled)) {
        candidates.push(bundled)
      }
    }
  }
  for (const program of candidates) {
    try {
      const result = await runProcess({ program, args: ['--version'], timeoutMs: PROBE_TIMEOUT_MS })
      if (result.code === 0 && /^codex-cli\s+\S+/m.test(result.stdout)) {
        return program
      }
    } catch {
      // An installed shim can be executable while its platform package is missing.
    }
  }
  throw new Error('codex_native_cli_unavailable')
}
