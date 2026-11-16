import type {
  RuntimeCapabilities,
  RuntimeDiscoverParams,
  RuntimeListParams,
  RuntimeSessionSummary,
  RuntimeSystem,
  SessionFocusParams,
  SessionFocusResult
} from '../../shared/session-runtime-types'

export type SessionRuntimeApi = {
  discover: (params?: RuntimeDiscoverParams) => Promise<RuntimeSessionSummary>
  list: (system: RuntimeSystem, params?: RuntimeListParams) => Promise<RuntimeSessionSummary>
  capabilities: () => Promise<RuntimeCapabilities>
  systems: () => Promise<readonly string[]>
  focus: (params: SessionFocusParams) => Promise<SessionFocusResult>
}
