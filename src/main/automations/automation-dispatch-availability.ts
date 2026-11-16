import type { WebContents } from 'electron'
import type { Automation } from '../../shared/automations-types'
import type { Store } from '../persistence'
import { resolveAutomationRunTarget, type AutomationRunTargetResult } from './run-target-resolution'

export function resolveAutomationDispatchTarget(
  store: Store,
  automation: Automation,
  allowRemoteHostScheduling: boolean
): AutomationRunTargetResult {
  return resolveAutomationRunTarget(store, automation, { allowRemoteHostScheduling })
}

export function isAutomationRendererDispatchAvailable(
  webContents: Pick<WebContents, 'isDestroyed'> | null,
  rendererReady: boolean
): boolean {
  return Boolean(webContents && !webContents.isDestroyed() && rendererReady)
}
