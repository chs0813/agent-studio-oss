import type { OpenClawSessionModelPatch, OpenClawSessionModelReport } from './openclaw-acp-support'
import { requestOpenClawGatewaySession } from './openclaw-gateway-session-request'
export { openClawGatewayEnv } from './openclaw-gateway-session-request'

/**
 * Apply a durable per-session model override through OpenClaw's supported
 * Gateway surface. ACP deliberately does not advertise a `model` config
 * option, so sending `session/set_config_option` would always fail.
 */
export function patchOpenClawGatewaySessionModel(
  patch: OpenClawSessionModelPatch
): Promise<OpenClawSessionModelReport> {
  return patchGatewaySession(patch, { model: patch.model })
}

/** ACP's adaptive choice means the Gateway default, represented by a cleared override. */
export function clearOpenClawGatewayThinking(
  patch: Omit<OpenClawSessionModelPatch, 'model'>
): Promise<OpenClawSessionModelReport> {
  return patchGatewaySession(patch, { thinkingLevel: null })
}

export function patchOpenClawGatewayPermission(
  patch: Omit<OpenClawSessionModelPatch, 'model'>,
  permissionMode: string | null
): Promise<OpenClawSessionModelReport> {
  return patchGatewaySession(patch, { permissionMode })
}

async function patchGatewaySession(
  patch: Omit<OpenClawSessionModelPatch, 'model'>,
  fields: Record<string, unknown>
): Promise<OpenClawSessionModelReport> {
  const result = await requestOpenClawGatewaySession(patch, 'sessions.patch', {
    key: patch.sessionKey,
    ...fields
  })
  if (
    !result ||
    typeof result !== 'object' ||
    !('ok' in result) ||
    result.ok !== true ||
    !('key' in result) ||
    result.key !== patch.sessionKey
  ) {
    throw new Error('OpenClaw sessions.patch returned an invalid result')
  }
  const resolved =
    'resolved' in result && result.resolved && typeof result.resolved === 'object'
      ? result.resolved
      : null
  return {
    model:
      resolved && 'model' in resolved && typeof resolved.model === 'string'
        ? resolved.model.trim() || null
        : null,
    modelProvider:
      resolved && 'modelProvider' in resolved && typeof resolved.modelProvider === 'string'
        ? resolved.modelProvider.trim() || null
        : null
  }
}
