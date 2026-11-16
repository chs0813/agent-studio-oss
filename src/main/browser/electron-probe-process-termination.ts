import type { ChildProcessHandle } from '../../shared/child-process/process-spec'
import { signalProcessTree } from '../../shared/child-process/process-tree-termination'

export async function terminateProcessTree(child: ChildProcessHandle): Promise<void> {
  if (!child.pid) {
    return
  }
  if (process.platform === 'win32') {
    await signalProcessTree(child)
    await waitForTermination(child, 5_000)
    return
  }
  if (!(await signalProcessTree(child, 'SIGTERM'))) {
    return
  }
  await waitForTermination(child, 2_000)
  await signalProcessTree(child, 'SIGKILL')
  await waitForTermination(child, 5_000)
}

function waitForTermination(child: ChildProcessHandle, timeoutMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    const timeout = setTimeout(done, timeoutMs)
    child.once('exit', done)
    function done(): void {
      clearTimeout(timeout)
      child.off('exit', done)
      resolve()
    }
  })
}
