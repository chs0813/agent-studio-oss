import { spawnProcess, type ProcessSpec } from '../../shared/child-process/run-process'
import { signalProcessTree } from '../../shared/child-process/process-tree-termination'

export type NativeSessionChildProcess = ReturnType<typeof spawnProcess>

type NativeSessionSpawnOptions = Pick<
  ProcessSpec,
  'cwd' | 'env' | 'stdio' | 'detached' | 'windowsVerbatimArguments'
>

export type NativeSessionSpawn = (
  program: string,
  args: readonly string[],
  options: NativeSessionSpawnOptions
) => NativeSessionChildProcess

// Why: provider adapters retain their injectable Node-style spawn seam while production uses
// Orca's single cross-platform process boundary.
export const spawnNativeSessionProcess: NativeSessionSpawn = (program, args, options) =>
  spawnProcess({ ...options, program, args })

export function closeNativeSessionProcess(
  child: NativeSessionChildProcess,
  errorCode: string
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onClose = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      child.removeListener('close', onClose)
      reject(new Error(errorCode))
    }, 10_000)
    child.once('close', onClose)
    void signalProcessTree(child, 'SIGTERM').catch(() => undefined)
  })
}
