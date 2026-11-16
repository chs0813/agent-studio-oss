import type { NativeSessionSpawn } from '../../src/main/native-session/native-session-process'
import { spawnNativeSessionProcess } from '../../src/main/native-session/native-session-process'
import { forceTerminateProcessTree } from '../../src/shared/child-process/process-tree-termination'
import type { CanaryScope } from './native-artifact-canary-lifecycle'

/** Only children created detached by this scope may use the process-tree terminator. */
export function scopedCanarySpawn(
  scope: CanaryScope,
  workspace: string,
  codexHome: string | null,
  spawn: NativeSessionSpawn = spawnNativeSessionProcess,
  terminate = forceTerminateProcessTree
): NativeSessionSpawn {
  return (command, args, options) => {
    scope.checkpoint()
    const child = spawn(command, args, {
      ...options,
      detached: true,
      cwd: workspace,
      env: { ...options.env, ...(codexHome ? { CODEX_HOME: codexHome } : {}) }
    })
    scope.onCleanup(async () => {
      if (!(await terminate(child))) {
        throw new Error('canary_provider_exit_unverified')
      }
    })
    return child
  }
}
