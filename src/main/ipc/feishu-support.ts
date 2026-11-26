import { ipcMain } from 'electron'
import type { FeishuSupportSaveInput, FeishuSupportStatus } from '../../shared/feishu-support-types'
import { feishuSupport } from '../feishu-support/feishu-support-registry'

const offline: FeishuSupportStatus = { available: false, bots: [], agents: [] }

function owner() {
  const service = feishuSupport()
  if (!service) {
    throw new Error('feishu_support_unavailable: Studio organization is not ready')
  }
  return service
}

function saveInput(value: unknown): FeishuSupportSaveInput {
  const input = value as Partial<Record<keyof FeishuSupportSaveInput, unknown>> | null
  if (
    typeof input?.agentId !== 'string' ||
    typeof input.appId !== 'string' ||
    typeof input.appSecret !== 'string' ||
    typeof input.enabled !== 'boolean'
  ) {
    throw new Error('feishu_support_invalid_input')
  }
  return {
    agentId: input.agentId,
    appId: input.appId,
    appSecret: input.appSecret,
    enabled: input.enabled
  }
}

/** Settings for the Feishu support-group bots; the app secret only ever travels inward. */
export function registerFeishuSupportHandlers(): void {
  ipcMain.handle('feishuSupport:status', () => feishuSupport()?.status() ?? offline)
  ipcMain.handle('feishuSupport:save', (_event, input: unknown) => owner().save(saveInput(input)))
  ipcMain.handle('feishuSupport:remove', (_event, appId: unknown) => {
    if (typeof appId !== 'string') {
      throw new Error('feishu_support_invalid_input')
    }
    return owner().remove(appId)
  })
}
