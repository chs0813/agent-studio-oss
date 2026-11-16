import type { RuntimeSessionSummary, RuntimeSystem } from '../../shared/session-runtime-types'

export function errorSummary(system: RuntimeSystem | null, message: string): RuntimeSessionSummary {
  return {
    ok: false,
    error: message,
    run_id: null,
    session_id: null,
    system,
    agent_id: null,
    transport: null,
    capability_status: 'unknown',
    correlation_id: `runtime-error:${Date.now()}`,
    sessions: [],
    identities: []
  }
}

export function okListSummary(
  system: RuntimeSystem,
  entries: RuntimeSessionEntry[]
): RuntimeSessionSummary {
  return {
    ok: true,
    run_id: null,
    session_id: null,
    system,
    agent_id: null,
    transport: null,
    capability_status: 'implementation_verified',
    correlation_id: `runtime-list:${Date.now()}`,
    sessions: entries,
    identities: []
  }
}

export type RuntimeSessionEntry = NonNullable<RuntimeSessionSummary['sessions']>[number]
