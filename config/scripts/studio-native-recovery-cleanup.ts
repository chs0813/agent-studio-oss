import type { ElectronApplication } from 'playwright'
import { ownedDescendants } from './studio-native-recovery-probe'

/** A surviving owned crashpad can hold the launch pipe open after Electron's real exit. */
export async function closeOwnedRecoveryApp(app: ElectronApplication) {
  const child = app.process()
  const descendants = child.pid ? ownedDescendants(child.pid) : []
  let forced = false
  const alreadyExited = child.exitCode !== null || child.signalCode !== null
  const exited = alreadyExited
    ? Promise.resolve()
    : new Promise<void>((resolve, reject) => {
        const deadline = setTimeout(() => {
          forced = true
          child.kill('SIGKILL')
          const killDeadline = setTimeout(
            () => reject(new Error('Owned recovery app exit unconfirmed')),
            5000
          )
          child.once('exit', () => clearTimeout(killDeadline))
        }, 15000)
        child.once('exit', () => {
          clearTimeout(deadline)
          resolve()
        })
      })
  const closed = alreadyExited
    ? Promise.resolve(false)
    : app
        .close()
        .then(() => true)
        .catch(() => false)
  let cleanupError: unknown
  try {
    await exited
  } catch (error) {
    cleanupError = error
  }
  // These PIDs were observed under this launch before quit, never from a shared profile lookup.
  for (const pid of descendants) {
    try {
      process.kill(pid, 'SIGTERM')
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) {
        cleanupError ??= error
      }
    }
  }
  if (cleanupError) {
    throw cleanupError
  }
  let deadline: ReturnType<typeof setTimeout> | undefined
  let launchPipeClosed: boolean
  try {
    launchPipeClosed = await Promise.race([
      closed,
      new Promise<false>((resolve) => {
        deadline = setTimeout(() => resolve(false), 5000)
      })
    ])
  } finally {
    clearTimeout(deadline)
  }
  return {
    pid: child.pid,
    exitCode: child.exitCode,
    signalCode: child.signalCode,
    forced,
    launchPipeClosed
  }
}
