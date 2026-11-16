import { join } from 'node:path'
import {
  hasUnsafeProviderSessionIdChars,
  type AgentProviderSessionMetadata
} from '../../shared/agent-session-resume'
import { canonicalDirectory, containedFile, isRegularFile } from './room-v2-native-owner-paths'

/** The Antigravity ACP server keeps one database per conversation; its presence is the proof. */
export function resolveAntigravityOwner(home: string, session: AgentProviderSessionMetadata) {
  if (!session.id || /[\\/]/.test(session.id) || hasUnsafeProviderSessionIdChars(session.id)) {
    throw new Error('room_native_session_invalid')
  }
  const root = canonicalDirectory(home)
  const database = join(root, 'conversations', `${session.id}.db`)
  if (!isRegularFile(database)) {
    throw new Error('room_native_session_missing')
  }
  return { root, profile: null, store: containedFile(root, database) }
}
