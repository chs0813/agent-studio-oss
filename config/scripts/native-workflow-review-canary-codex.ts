import { realpathSync } from 'node:fs'
import { CodexAppServerAdapter } from '../../src/main/native-session/codex-app-server'
import type { CodexAppServerOptions } from '../../src/main/native-session/codex-app-server-protocol'
import { resolveCodexAppServerCommand } from '../../src/main/native-session/codex-app-server-command'
import {
  spawnNativeSessionProcess,
  type NativeSessionChildProcess
} from '../../src/main/native-session/native-session-process'

export function reviewCanaryCodexArgs(input: {
  directory: string
  model: string | null
  workspaceWrite: boolean
}): string[] {
  const directory = realpathSync(input.directory)
  return [
    '--config',
    `sandbox_mode=${JSON.stringify(input.workspaceWrite ? 'workspace-write' : 'read-only')}`,
    '--config',
    'approval_policy="on-request"',
    '--config',
    `sandbox_workspace_write.writable_roots=${JSON.stringify([directory])}`,
    '--config',
    'sandbox_workspace_write.network_access=false',
    '--config',
    'sandbox_workspace_write.exclude_tmpdir_env_var=true',
    '--config',
    'sandbox_workspace_write.exclude_slash_tmp=true',
    ...(input.model ? ['--config', `model=${JSON.stringify(input.model)}`] : [])
  ]
}

/** Per-process overrides only: never mutate the user's Codex home or shared config. */
export async function createReviewCanaryCodexAdapter(
  input: Parameters<typeof reviewCanaryCodexArgs>[0] & {
    ownedProcessGroup?: boolean
    onSpawn?: (child: NativeSessionChildProcess) => void
    resolveTools?: CodexAppServerOptions['resolveTools']
  }
): Promise<CodexAppServerAdapter> {
  const args = reviewCanaryCodexArgs(input)
  return new CodexAppServerAdapter({
    command: await resolveCodexAppServerCommand(),
    resolveTools: input.resolveTools,
    spawnProcess: (program, originalArgs, options) => {
      const child = spawnNativeSessionProcess(program, [...originalArgs, ...args], {
        ...options,
        ...(input.ownedProcessGroup ? { detached: process.platform !== 'win32' } : {})
      })
      input.onSpawn?.(child)
      return child
    }
  })
}
