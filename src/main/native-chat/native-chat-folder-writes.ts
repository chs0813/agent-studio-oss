import { isAbsolute, resolve } from 'node:path'
import { deriveAgentChatChanges } from '../../shared/agent-chat-changes'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import { canonicalNativeChatFolder } from './native-chat-canonical-folder'

type TurnWrites = { turnId: string | null; paths: Set<string> }

const writes = new Map<string, TurnWrites>()

/**
 * Files each chat's reply in progress has edited, from its own edit tool calls. Why: the folder
 * lock used to treat a chat's launch folder as the place it writes. 11-19 every 运维部 member
 * shared the department folder while each edited its own worktree elsewhere, so one member's
 * reply blocked the others and the operator's chat with the manager. A reply now holds only
 * the folders it actually wrote in.
 */
export function observeNativeChatFolderWrites(event: NativeSessionEvent): void {
  const scopeKey = nativeChatQueueScopeKey({ hostKey: 'local', binding: event.binding })
  const lifecycle = event.lifecycle
  if (lifecycle?.state === 'working' && writes.get(scopeKey)?.turnId !== lifecycle.turnId) {
    // A new reply: edits replayed from earlier turns belong to finished work.
    writes.set(scopeKey, { turnId: lifecycle.turnId, paths: new Set() })
  }
  const messages = [...(event.messages ?? []), ...(event.message ? [event.message] : [])]
  const cwd = event.binding.cwd?.trim()
  for (const change of deriveAgentChatChanges(messages)) {
    if (!isAbsolute(change.path) && !cwd) {
      continue
    }
    const entry = writes.get(scopeKey) ?? { turnId: null, paths: new Set<string>() }
    writes.set(scopeKey, entry)
    entry.paths.add(canonicalNativeChatFolder(cwd ? resolve(cwd, change.path) : change.path))
  }
  if (lifecycle && lifecycle.state !== 'working') {
    writes.delete(scopeKey)
  }
}

/** Files the chat's current reply has written, canonical and absolute. */
export function nativeChatFolderWritesOf(scopeKey: string): readonly string[] {
  return [...(writes.get(scopeKey)?.paths ?? [])]
}

export function resetNativeChatFolderWritesForTests(): void {
  writes.clear()
}
