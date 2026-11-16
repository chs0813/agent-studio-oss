import type { LocalCliPresenceState } from '../agent-hooks/local-agent-cli-presence'
import type { FactoryPythonState } from './factory-python-runtime'
import {
  easelDoctorSystemSchema,
  studioDoctorStatus,
  type EaselDoctorCheck,
  type EaselDoctorSystem
} from '../../shared/media/easel-studio-doctor'

export type EaselStudioDoctorSnapshot = {
  graphReady: boolean
  hookListener: boolean
  nativeHost: { enabled: boolean; listening: boolean }
  queue: { open: boolean; pending: number | null } | null
  engine: { configured: boolean; connected: boolean | null }
  cliPresence: Partial<Record<EaselDoctorSystem, LocalCliPresenceState>>
  agentStates: Partial<Record<EaselDoctorSystem, readonly string[]>>
  agentStateScopeVerified?: boolean
  factoryPython?: { state: FactoryPythonState; detail: string }
}

export function studioDoctorHostChecks(
  snapshot: EaselStudioDoctorSnapshot,
  selected: readonly EaselDoctorSystem[]
) {
  const checks: EaselDoctorCheck[] = [
    {
      id: 'studio.runtime',
      status: snapshot.graphReady ? 'passed' : 'failed',
      detail: snapshot.graphReady
        ? 'Studio runtime graph is ready; task execution is not verified.'
        : 'Studio runtime graph is not ready.'
    },
    {
      id: 'studio.hook-listener',
      status: snapshot.hookListener ? 'passed' : 'failed',
      detail: snapshot.hookListener
        ? 'Hook listener is listening; Agent states come only from its events.'
        : 'Required Studio hook listener is not listening.'
    },
    {
      id: 'studio.n8n-callback',
      status: !snapshot.nativeHost.enabled
        ? 'skipped'
        : snapshot.nativeHost.listening
          ? 'passed'
          : 'failed',
      detail: !snapshot.nativeHost.enabled
        ? 'Native n8n callback is disabled; not probed or started.'
        : snapshot.nativeHost.listening
          ? 'Enabled native callback listener is listening.'
          : 'Enabled native callback listener is unavailable.'
    },
    {
      id: 'studio.native-queue',
      status: snapshot.queue === null ? 'on_demand' : snapshot.queue.open ? 'passed' : 'failed',
      detail:
        snapshot.queue === null
          ? 'Native queue initializes on demand; no owner was created for this check.'
          : snapshot.queue.open
            ? `Existing native queue is open and readable (${snapshot.queue.pending} open items); no task was sent or resumed.`
            : 'Existing native queue is closed.'
    },
    {
      id: 'studio.n8n-engine',
      status: !snapshot.engine.configured
        ? 'skipped'
        : snapshot.engine.connected === null
          ? 'unverifiable'
          : snapshot.engine.connected
            ? 'passed'
            : 'failed',
      detail: !snapshot.engine.configured
        ? 'n8n engine is not configured; online checks skipped.'
        : snapshot.engine.connected === null
          ? 'Configured n8n engine could not be verified; this does not prove its process exited.'
          : snapshot.engine.connected
            ? 'Configured n8n namespace and authentication verified by its current connection owner.'
            : 'Configured n8n engine credentials or namespace are invalid.'
    }
  ]
  if (snapshot.factoryPython) {
    const { state, detail } = snapshot.factoryPython
    checks.push({
      id: 'factory.python',
      status:
        state === 'ready' || state === 'override'
          ? 'passed'
          : state === 'installing'
            ? 'unverifiable'
            : 'failed',
      detail
    })
  }
  for (const system of easelDoctorSystemSchema.options) {
    const used = selected.includes(system)
    const presence = snapshot.cliPresence[system]
    checks.push({
      id: `system.${system}`,
      status: !used
        ? 'skipped'
        : presence === 'found'
          ? 'passed'
          : presence === 'missing'
            ? 'failed'
            : 'unverifiable',
      detail: !used
        ? 'System not selected; no CLI, process, online or routing probe.'
        : presence === 'found'
          ? 'Selected CLI found. System may remain idle and start on demand; execution and model routes are not verified.'
          : presence === 'missing'
            ? 'Selected system CLI is missing.'
            : 'Selected system CLI presence could not be verified.'
    })
  }
  if (selected.length && snapshot.agentStateScopeVerified === false) {
    checks.push({
      id: 'studio.agent-state-scope',
      status: 'unverifiable',
      detail: 'Selected workspace hook states could not be scoped; no process exit was inferred.'
    })
  }
  return {
    checks,
    status: studioDoctorStatus(checks),
    agentStates: selected.map((system) => ({
      system,
      states: Array.from(new Set(snapshot.agentStates[system] ?? [])).slice(0, 10),
      source: 'hook_server_cache' as const
    }))
  }
}
