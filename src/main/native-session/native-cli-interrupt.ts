import { randomUUID } from 'node:crypto'
/** The parts of a CLI child process an interrupt uses. */
export type NativeCliInterruptTarget = {
  readonly stdin: {
    readonly destroyed: boolean
    readonly writable: boolean
    end(chunk: string): unknown
  }
  readonly exitCode: number | null
  readonly signalCode: NodeJS.Signals | null
  kill(signal: NodeJS.Signals): boolean
  once(event: 'close', listener: () => void): unknown
}

/** How long a Claude CLI gets to end its turn on request before it is signalled. */
export const NATIVE_CLI_INTERRUPT_GRACE_MS = 3_000

/**
 * Stops the running turn. The Claude CLI is asked through its own control channel to interrupt and its
 * stdin is closed, so it ends the turn and exits like a finished turn; only if it has not
 * exited within the grace period is it signalled.
 * Why: SIGINT made the CLI tear down the background commands and sub-agents it had started
 * (a running app build was killed by a Steer message), which a normal turn end keeps.
 */
export async function interruptNativeCliTurn(
  child: NativeCliInterruptTarget,
  graceMs = NATIVE_CLI_INTERRUPT_GRACE_MS
): Promise<void> {
  if (typeof child.exitCode === 'number' || child.signalCode) {
    return
  }
  if (child.stdin.destroyed || !child.stdin.writable) {
    child.kill('SIGINT')
    return
  }
  const exited = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), graceMs)
    child.once('close', () => {
      clearTimeout(timer)
      resolve(true)
    })
  })
  const request = {
    type: 'control_request',
    request_id: `studio-interrupt-${randomUUID()}`,
    request: { subtype: 'interrupt' }
  }
  child.stdin.end(`${JSON.stringify(request)}\n`)
  if (!(await exited)) {
    child.kill('SIGINT')
  }
}
