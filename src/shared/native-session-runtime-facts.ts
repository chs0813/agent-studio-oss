export type NativeSessionModelExecutionEvidence = {
  id: string
  source: 'assistant-message'
  messageId: string
  observedAt: string
}

/** Provider response or persisted record, not an Agent-wide grant or live status. */
export type NativeSessionRuntimeFacts = {
  sessionId: string
  source:
    | 'thread/start'
    | 'thread/resume'
    | 'session.create'
    | 'session.resume'
    | 'session.summary'
    | 'system/init'
    | 'sessions.patch'
  observedAt: string
  model: string | null
  /** Verified output usage, separate from the model selected in session configuration. */
  lastExecutionModel?: NativeSessionModelExecutionEvidence
  modelProvider: string | null
  /** Directory the provider says the session runs in; absent when the provider does not report it. */
  cwd?: string
  approvalPolicy: string | { granular: Record<string, boolean> } | null
  sandbox: {
    type: 'readOnly' | 'workspaceWrite' | 'dangerFullAccess' | 'externalSandbox'
    networkAccess?: boolean | 'enabled' | 'restricted'
    writableRoots?: string[]
    excludeSlashTmp?: boolean
    excludeTmpdirEnvVar?: boolean
  } | null
}
