import { z } from 'zod'
import { runProcess } from '../../shared/child-process/run-process'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionControlsSnapshot } from '../../shared/native-session-controls'
import type { SessionOptionValue } from '../../shared/native-chat-session-options'
import { resolveOpenClawLaunch, type OpenClawAcpOptions } from './openclaw-acp-support'
import {
  openClawGatewayEnv,
  patchOpenClawGatewayPermission
} from './openclaw-gateway-session-model'

const mode = z.enum(['read-only', 'guarded', 'workspace', 'full'])
const sessions = z.object({
  sessions: z.array(
    z.object({
      key: z.string(),
      permissionMode: z.unknown().optional(),
      model: z.unknown().optional(),
      modelProvider: z.unknown().optional(),
      modelOverrideSource: z.unknown().optional()
    })
  )
})

function reportedSessionModel(row: z.infer<typeof sessions>['sessions'][number]): string | null {
  const model = typeof row.model === 'string' ? row.model.trim() : ''
  const provider = typeof row.modelProvider === 'string' ? row.modelProvider.trim() : ''
  const overrideSource = row.modelOverrideSource
  if (
    !model ||
    !provider ||
    (overrideSource !== null &&
      (typeof overrideSource !== 'string' || overrideSource.trim().length === 0))
  ) {
    return null
  }
  return model.startsWith(`${provider}/`) ? model : `${provider}/${model}`
}

/** The Gateway owns execution permissions; elevated_level alone is not an approval policy. */
export async function withOpenClawGatewayPermissions(
  snapshot: NativeSessionControlsSnapshot,
  binding: NativeSessionBinding,
  options: OpenClawAcpOptions
): Promise<NativeSessionControlsSnapshot> {
  let result: Awaited<ReturnType<typeof runProcess>>
  try {
    const launch = resolveOpenClawLaunch(options.command)
    result = await runProcess({
      program: launch.command,
      args: [
        ...(launch.argsPrefix ?? []),
        'gateway',
        'call',
        'sessions.list',
        '--params',
        JSON.stringify({ limit: 200, search: binding.sessionId }),
        '--json'
      ],
      cwd: options.cwd ?? binding.cwd ?? undefined,
      env: openClawGatewayEnv(),
      timeoutMs: 20_000,
      maxOutputBytes: 1024 * 1024
    })
  } catch {
    return snapshot
  }
  if (result.code !== 0) {
    return snapshot
  }
  let parsed: z.infer<typeof sessions>
  try {
    parsed = sessions.parse(JSON.parse(result.stdout))
  } catch {
    return snapshot
  }
  const row = parsed.sessions.find((entry) => entry.key === binding.sessionId)
  if (!row) {
    return snapshot
  }
  const reported = mode.safeParse(row.permissionMode)
  const model = reportedSessionModel(row)
  return {
    ...snapshot,
    ...(model ? { reportedModel: { id: model, source: 'session-configuration' as const } } : {}),
    options: [
      ...snapshot.options,
      {
        id: 'permissionMode',
        label: 'Execution permissions',
        category: 'mode',
        transport: 'agent-session',
        valueSource: reported.success ? 'reported' : 'unknown',
        settable: true,
        kind: {
          type: 'select',
          currentValue: reported.success ? reported.data : undefined,
          choices: mode.options.map((value) => ({ value, label: value }))
        }
      }
    ]
  }
}

export async function setOpenClawGatewayPermission(
  binding: NativeSessionBinding,
  value: SessionOptionValue,
  options: OpenClawAcpOptions,
  busy: boolean
): Promise<void> {
  if (busy) {
    throw new Error('native_session_busy')
  }
  const selected = mode.safeParse(value)
  if (!selected.success) {
    throw new Error('native_session_control_unsupported')
  }
  const launch = resolveOpenClawLaunch(options.command)
  await patchOpenClawGatewayPermission(
    {
      command: launch.command,
      argsPrefix: launch.argsPrefix,
      cwd: options.cwd ?? binding.cwd ?? process.cwd(),
      sessionKey: binding.sessionId,
      timeoutMs: 30_000
    },
    selected.data
  )
}
