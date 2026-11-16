import { randomBytes } from 'node:crypto'
import type { HermesGatewayOptions } from './hermes-gateway-options'
import { resolveHermesCommand } from './hermes-gateway-support'
import { spawnNativeSessionProcess } from './native-session-process'

export function spawnHermesGateway(options: HermesGatewayOptions, home: string) {
  const token = randomBytes(32).toString('base64url')
  const args = ['serve', '--host', '127.0.0.1', '--port', '0']
  if (options.profile) {
    args.unshift('--profile', options.profile)
  }
  const child = (options.spawnProcess ?? spawnNativeSessionProcess)(
    resolveHermesCommand(options.command),
    args,
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        HERMES_HOME: home,
        HERMES_DASHBOARD_SESSION_TOKEN: token,
        HERMES_DESKTOP: '1'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    }
  )
  return { child, token }
}
