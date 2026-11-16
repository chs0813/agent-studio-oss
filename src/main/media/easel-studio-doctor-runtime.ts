import type { AgentStatusIpcPayload } from '../../shared/agent-status-types'
import type { GlobalSettings } from '../../shared/global-settings-types'
import { getTuiAgentDetectCommands, TUI_AGENT_CONFIG } from '../../shared/tui-agent-config'
import { readN8nNativeHostSettings } from '../../shared/workflow-n8n-settings'
import type { N8nProcessRuntime } from '../startup/n8n-process-runtime'
import type { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { detectLocalManagedAgentCliPresence } from '../agent-hooks/local-agent-cli-presence'
import { easelDoctorSystemSchema } from '../../shared/media/easel-studio-doctor'
import type { EaselStudioDoctorReader } from './easel-studio-doctor-operation'
import type { EaselStudioDoctorSnapshot } from './easel-studio-doctor'
import type { EaselExecutionContext } from './easel-module-execution'
import type { FactoryPythonState } from './factory-python-runtime'

type Dependencies = {
  getSettings: () => GlobalSettings
  graphReady: () => boolean
  hookListener: () => boolean
  hookStatuses: () => readonly AgentStatusIpcPayload[]
  worktreeIds: (context: EaselExecutionContext) => Promise<readonly string[]>
  existingN8n: () => N8nProcessRuntime | undefined
  existingQueue: () => NativeChatMessageQueue | undefined
  detectCli?: typeof detectLocalManagedAgentCliPresence
  factoryPython?: () => { state: FactoryPythonState; detail: string }
}

export function createEaselStudioDoctorReader(deps: Dependencies): EaselStudioDoctorReader {
  return async (context, systems) => {
    if (context.executionHostId !== 'local') {
      throw new Error('studio_doctor_requires_execution_host')
    }
    const settings = deps.getSettings()
    const targets = systems.map((system) => ({
      agent: system,
      tuiAgent: system,
      executableCandidates: getTuiAgentDetectCommands(TUI_AGENT_CONFIG[system])
    }))
    const presence = targets.length
      ? await (deps.detectCli ?? detectLocalManagedAgentCliPresence)(targets, settings, {
          shouldHydrateShellPath: false
        })
      : {}
    const native = deps.existingN8n()
    const queue = deps.existingQueue()
    const snapshot: EaselStudioDoctorSnapshot = {
      graphReady: deps.graphReady(),
      hookListener: deps.hookListener(),
      nativeHost: {
        enabled: readN8nNativeHostSettings(settings.n8nNativeHost)?.enabled === true,
        listening: native?.host.status().running ?? false
      },
      queue: queue ? queue.diagnostics() : null,
      engine: { configured: Boolean(settings.n8nEngine), connected: null },
      cliPresence: {},
      agentStates: {},
      agentStateScopeVerified: true,
      ...(deps.factoryPython ? { factoryPython: deps.factoryPython() } : {})
    }
    for (const system of systems) {
      snapshot.cliPresence[system] =
        Object.entries(presence).find(([name]) => name === system)?.[1]?.state ?? 'unknown'
    }
    if (systems.length) {
      try {
        const ids = new Set(await deps.worktreeIds(context))
        for (const row of deps.hookStatuses()) {
          const system = easelDoctorSystemSchema.safeParse(row.agentType)
          if (
            system.success &&
            systems.includes(system.data) &&
            row.connectionId === null &&
            row.worktreeId &&
            ids.has(row.worktreeId)
          ) {
            snapshot.agentStates[system.data] = [
              ...(snapshot.agentStates[system.data] ?? []),
              row.state
            ]
          }
        }
      } catch {
        snapshot.agentStateScopeVerified = false
      }
    }
    if (snapshot.engine.configured && native) {
      if (!native.connection.status().settings || !native.connection.status().hasCredential) {
        snapshot.engine.connected = false
      } else {
        try {
          snapshot.engine.connected =
            (await native.connection.verifiedNativeEngineIdentities()).length > 0
        } catch (error) {
          if (error instanceof Error && error.message === 'n8n_execution_engine_mismatch') {
            snapshot.engine.connected = false
          }
        }
      }
    }
    return snapshot
  }
}
