import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CLAUDE_COMPACT_MEMORY_SCRIPT } from './claude-compact-memory-script'
import {
  quotePowerShellString,
  wrapWindowsPowerShellEncodedCommand
} from '../agent-hooks/installer-utils'
import { isGitBashAvailable } from '../git-bash'

/**
 * Detail kept across auto-compaction for Studio's own Claude sessions (user decision 2026-11-08).
 * Studio writes a hook script and a settings file into its user data and passes the file with
 * `--settings` on every Studio-launched Claude turn, so the user's own ~/.claude configuration and
 * terminal sessions are untouched. Room brief turns keep their hook-free settings.
 */
let settingsPath: string | null = null

function quote(value: string): string {
  return `"${value.replace(/(["\\$`])/g, '\\$1')}"`
}

/**
 * Claude Code runs hook commands through a POSIX shell; on Windows that is Git Bash when
 * installed, otherwise the command must stand on its own. Same shape as Studio's own Claude
 * lifecycle hooks (hook-settings.ts): PowerShell's encoded launcher when Git Bash is missing.
 */
export function claudeCompactMemoryHookCommand(
  nodeExecutable: string,
  scriptPath: string,
  mode: 'pre' | 'post',
  notesDir: string,
  platform: NodeJS.Platform = process.platform,
  gitBashAvailable: () => boolean = isGitBashAvailable
): string {
  if (platform === 'win32' && !gitBashAvailable()) {
    const args = [nodeExecutable, scriptPath, mode, notesDir].map(quotePowerShellString)
    // UTF-8 both ways: Windows PowerShell pipes text as ASCII by default, which would corrupt
    // non-ASCII transcript paths and names in the hook input.
    return wrapWindowsPowerShellEncodedCommand(
      `$utf8 = New-Object System.Text.UTF8Encoding $false; [Console]::InputEncoding = $utf8; ` +
        `[Console]::OutputEncoding = $utf8; $OutputEncoding = $utf8; ` +
        `$env:ELECTRON_RUN_AS_NODE = '1'; [Console]::In.ReadToEnd() | & ${args.join(' ')}; exit $LASTEXITCODE`
    )
  }
  return `ELECTRON_RUN_AS_NODE=1 ${quote(nodeExecutable)} ${quote(scriptPath)} ${mode} ${quote(notesDir)}`
}

export function installClaudeCompactMemory(userDataPath: string, nodeExecutable: string): string {
  const dir = join(userDataPath, 'claude-compact-memory')
  const notesDir = join(dir, 'notes')
  mkdirSync(notesDir, { recursive: true })
  const scriptPath = join(dir, 'compact-memory-hook.cjs')
  writeFileSync(scriptPath, CLAUDE_COMPACT_MEMORY_SCRIPT)
  const hook = (mode: 'pre' | 'post') => ({
    type: 'command',
    command: claudeCompactMemoryHookCommand(nodeExecutable, scriptPath, mode, notesDir),
    timeout: 20
  })
  const file = join(dir, 'settings.json')
  writeFileSync(
    file,
    JSON.stringify(
      {
        hooks: {
          PreCompact: [{ hooks: [hook('pre')] }],
          SessionStart: [{ matcher: 'compact', hooks: [hook('post')] }]
        }
      },
      null,
      2
    )
  )
  settingsPath = file
  return file
}

/** Extra CLI args for a Studio Claude turn; empty until installed (and in tests). */
export function claudeCompactMemoryArgs(): string[] {
  return settingsPath ? ['--settings', settingsPath] : []
}

export function resetClaudeCompactMemoryForTests(): void {
  settingsPath = null
}
