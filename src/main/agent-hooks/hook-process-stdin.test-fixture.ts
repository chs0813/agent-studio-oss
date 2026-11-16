import { spawn } from 'node:child_process'

export const LARGE_PAYLOAD = Buffer.alloc(1_000_000, 'x')

export type HookRun = {
  exitCode: number | null
  stdinErrors: NodeJS.ErrnoException[]
  stderr: string
  stdout: string
}

export function runHookProcess(
  executable: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  // Why: `abandon` leaves the pipe open and unwritten — the shape a caller outside an Orca
  // pane produces, and the only one that can catch a read-to-EOF that never returns (#11549).
  stdin: 'close' | 'abandon' = 'close'
): Promise<HookRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { env, stdio: ['pipe', 'pipe', 'pipe'] })
    const stdinErrors: NodeJS.ErrnoException[] = []
    let stderr = ''
    let stdout = ''
    const timeout = setTimeout(() => {
      child.stdin.destroy()
      child.kill('SIGKILL')
      reject(new Error(`hook did not finish with stdin ${stdin}d`))
    }, 10_000)
    child.on('error', (error) => {
      clearTimeout(timeout)
      reject(error)
    })
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString()
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    child.stdin.on('error', (error: NodeJS.ErrnoException) => stdinErrors.push(error))
    child.on('close', (exitCode) => {
      clearTimeout(timeout)
      resolve({ exitCode, stdinErrors, stderr, stdout })
    })
    if (stdin === 'close') {
      child.stdin.end(LARGE_PAYLOAD)
    }
  })
}
