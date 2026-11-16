import { join } from 'node:path'
import { z } from 'zod'
import type {
  NativeSessionBinding,
  NativeSessionExecutionState
} from '../../shared/native-session-adapter-types'
import type { OpenClawAcpBridge } from './openclaw-acp-bridge'
import { resolveOpenClawLaunch, type OpenClawAcpOptions } from './openclaw-acp-support'
import { resolveOpenClawNativeSessionBinding } from './openclaw-session-identity'
import { requestOpenClawGatewaySession } from './openclaw-gateway-session-request'

const Description = z.object({
  session: z.object({ key: z.string(), hasActiveRun: z.boolean() }).nullable()
})

/** ACP cancellation can resolve before the Gateway stops; only its explicit run state proves idle. */
export async function inspectOpenClawExecutionState(
  binding: NativeSessionBinding,
  options: OpenClawAcpOptions,
  bridges: ReadonlyMap<string, Pick<OpenClawAcpBridge, 'isBusy'>>,
  closed: boolean
): Promise<NativeSessionExecutionState> {
  if (closed || binding.agent !== 'openclaw') {
    return 'unverifiable'
  }
  try {
    const resolved = await resolveOpenClawNativeSessionBinding(
      binding,
      options.stateDir ? join(options.stateDir, 'agents') : undefined
    )
    if (bridges.get(resolved.sessionId)?.isBusy()) {
      return 'live'
    }
    const launch = resolveOpenClawLaunch(options.command)
    const result = Description.safeParse(
      await requestOpenClawGatewaySession(
        {
          ...launch,
          cwd: options.cwd ?? binding.cwd ?? process.cwd(),
          timeoutMs: 30_000
        },
        'sessions.describe',
        { key: resolved.sessionId }
      )
    )
    if (bridges.get(resolved.sessionId)?.isBusy()) {
      return 'live'
    }
    if (!result.success || result.data.session?.key !== resolved.sessionId) {
      return 'unverifiable'
    }
    return result.data.session.hasActiveRun ? 'live' : 'exited'
  } catch {
    return 'unverifiable'
  }
}
