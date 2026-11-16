import type { NativeSessionRuntimeFacts } from './native-session-runtime-facts'

export type StudioModelObservation = {
  sessionId: string
  scope: 'private' | 'room'
  model: string | null
  source: 'default' | 'manual' | 'unknown'
  lastExecutionModel: NativeSessionRuntimeFacts['lastExecutionModel'] | null
}
