import type { OpenClawSessionModelPatch } from './openclaw-acp-support'
import { spawnNativeSessionProcess } from './native-session-process'

export function openClawGatewayEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return {
    ...Object.fromEntries(
      Object.entries(source).filter(
        ([key]) =>
          key !== 'VITEST' && !key.startsWith('VITEST_') && !key.startsWith('OPENCLAW_VITEST_')
      )
    ),
    ...(source.NODE_ENV === 'test' ? { NODE_ENV: 'production' } : {}),
    OPENCLAW_HIDE_BANNER: '1',
    OPENCLAW_SUPPRESS_NOTES: '1'
  }
}

export function requestOpenClawGatewaySession(
  patch: Pick<OpenClawSessionModelPatch, 'command' | 'argsPrefix' | 'cwd' | 'timeoutMs'>,
  method: 'sessions.patch' | 'sessions.describe',
  params: Record<string, unknown>
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawnNativeSessionProcess(
      patch.command,
      [
        ...(patch.argsPrefix ?? []),
        'gateway',
        'call',
        method,
        '--params',
        JSON.stringify(params),
        '--json'
      ],
      {
        cwd: patch.cwd,
        env: openClawGatewayEnv(),
        stdio: ['ignore', 'pipe', 'pipe']
      }
    )
    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      if (!settled) {
        settled = true
        reject(new Error(`OpenClaw ${method} timed out`))
      }
    }, patch.timeoutMs)
    child.stdout.on('data', (chunk: Buffer) => {
      stdout = `${stdout}${chunk.toString()}`.slice(-1_000_000)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-1_000_000)
    })
    child.once('error', (error) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      reject(error)
    })
    child.once('close', (code, signal) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      if (code !== 0) {
        reject(
          new Error(
            stderr.trim() || stdout.trim() || `OpenClaw ${method} exited with ${signal ?? code}`
          )
        )
        return
      }
      try {
        const result: unknown = JSON.parse(stdout)
        resolve(result)
      } catch (parseError) {
        reject(
          new Error(
            `OpenClaw ${method} returned invalid JSON: ${
              parseError instanceof Error ? parseError.message : String(parseError)
            }`
          )
        )
      }
    })
  })
}
