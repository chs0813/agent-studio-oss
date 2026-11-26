import { ipcMain } from 'electron'
import { z } from 'zod'

import type { Store } from '../persistence'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'
import {
  readSavedAgentModel,
  readSavedAgentSettings,
  saveAgentSettings
} from '../native-session/saved-agent-model-source'
import {
  StudioAgentSessionSettingsWriteSchema,
  StudioAgentSettingsRequestSchema,
  StudioAgentSettingsWriteSchema
} from '../../shared/studio-agent-settings'
import { clearStudioPostModelOverrides } from '../studio-staffing/studio-post-model-unification'
import { chooseStudioAgentModel } from '../studio-staffing/studio-agent-model-choice'

type TierStore = Partial<
  Pick<
    Store,
    | 'getManagedAgentDirectory'
    | 'saveManagedAgentModelTiers'
    | 'getManagedAgentInstances'
    | 'saveManagedAgentProfile'
  >
>

const AgentRequestSchema = z.object({ agentId: z.string().min(1).max(160) }).strict()

/** The tier table as the operator edits it, and putting an Agent's sessions on its tier. */
export function registerStudioModelTierHandlers(
  store: TierStore,
  runtime: Partial<Pick<RoomV2Runtime, 'tickets'>>,
  requireReady: () => unknown
): void {
  const tiers = () => {
    requireReady()
    const sessions = runtime.tickets?.modelTiers
    if (!sessions) {
      throw new Error('studio_model_tiers_unavailable')
    }
    return sessions
  }
  ipcMain.handle('studioModelTiers:choices', () => tiers().choices())
  ipcMain.handle('studioModelTiers:clearPostOverrides', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    tiers()
    const read = store.getManagedAgentDirectory?.bind(store)
    const agents = store.getManagedAgentInstances?.bind(store)
    const save = store.saveManagedAgentProfile?.bind(store)
    if (!read || !agents || !save) {
      throw new Error('studio_model_tiers_unavailable')
    }
    return clearStudioPostModelOverrides(
      {
        getManagedAgentDirectory: read,
        getManagedAgentInstances: agents,
        saveManagedAgentProfile: save
      },
      input
    )
  })
  ipcMain.handle('studioModelTiers:observations', (_event, input: unknown) =>
    tiers().observations(AgentRequestSchema.parse(input).agentId)
  )
  ipcMain.handle('studioModelTiers:savedModel', (_event, input: unknown) => {
    requireReady()
    return readSavedAgentModel(AgentRequestSchema.parse(input).agentId)
  })
  ipcMain.handle('studioModelTiers:agentSettings', (_event, input: unknown) => {
    requireReady()
    const request = StudioAgentSettingsRequestSchema.parse(input)
    return readSavedAgentSettings(request.agentId, request.system)
  })
  ipcMain.handle('studioModelTiers:saveAgentSettings', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    requireReady()
    const { agentId, system, ...next } = StudioAgentSettingsWriteSchema.parse(input)
    const saved = saveAgentSettings(agentId, system, next)
    if (next.model) {
      chooseStudioAgentModel({ id: agentId, system }, next.model)
    }
    return saved
  })
  const sessionSettings = () => {
    requireReady()
    const service = runtime.tickets?.agentSessionSettings
    if (!service) {
      throw new Error('studio_agent_settings_unavailable')
    }
    return service
  }
  ipcMain.handle('studioModelTiers:agentSessionSettings', (_event, input: unknown) =>
    sessionSettings().read(AgentRequestSchema.parse(input).agentId)
  )
  ipcMain.handle('studioModelTiers:saveAgentSessionSettings', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return sessionSettings().save(StudioAgentSessionSettingsWriteSchema.parse(input))
  })
  ipcMain.handle('studioModelTiers:effect', (_event, input: unknown) => {
    requireReady()
    const effect = runtime.tickets?.configEffect
    if (!effect) {
      throw new Error('studio_model_tiers_unavailable')
    }
    return effect.read(AgentRequestSchema.parse(input).agentId)
  })
  ipcMain.handle('studioModelTiers:save', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    tiers()
    if (!store.saveManagedAgentModelTiers) {
      throw new Error('studio_model_tiers_unavailable')
    }
    const snapshot = store.saveManagedAgentModelTiers(input)
    return snapshot
  })
  ipcMain.handle('studioModelTiers:apply', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return tiers().apply(AgentRequestSchema.parse(input).agentId)
  })
}
