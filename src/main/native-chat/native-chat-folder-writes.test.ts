import { afterEach, describe, expect, it } from 'vitest'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import {
  nativeChatFolderWritesOf,
  observeNativeChatFolderWrites,
  resetNativeChatFolderWritesForTests
} from './native-chat-folder-writes'
import { recordFolderWrite } from './native-chat-folder-writes.test-support'

const binding: NativeSessionBinding = {
  agent: 'codex',
  managedAgentId: 'member',
  sessionId: 'session-1',
  cwd: '/department'
}
const key = nativeChatQueueScopeKey({ hostKey: 'local', binding })

function lifecycle(state: 'working' | 'completed', turnId: string) {
  observeNativeChatFolderWrites({ binding, lifecycle: { state, turnId, timestamp: null } })
}

afterEach(resetNativeChatFolderWritesForTests)

describe('native chat folder writes', () => {
  it('records where a reply edits, not where the chat was launched', () => {
    lifecycle('working', 'turn-1')
    recordFolderWrite(binding, '/worktrees/b1')
    expect(nativeChatFolderWritesOf(key)).toEqual(['/worktrees/b1/edited.txt'])
  })

  it('starts empty for each new reply and clears when the reply ends', () => {
    lifecycle('working', 'turn-1')
    recordFolderWrite(binding, '/worktrees/b1')
    lifecycle('working', 'turn-1')
    expect(nativeChatFolderWritesOf(key)).toHaveLength(1)
    lifecycle('working', 'turn-2')
    expect(nativeChatFolderWritesOf(key)).toEqual([])
    recordFolderWrite(binding, '/worktrees/b1')
    lifecycle('completed', 'turn-2')
    expect(nativeChatFolderWritesOf(key)).toEqual([])
  })

  it('resolves a relative edit against the chat folder', () => {
    observeNativeChatFolderWrites({
      binding,
      message: {
        id: 'm',
        role: 'assistant',
        timestamp: null,
        source: 'transcript',
        blocks: [
          {
            type: 'tool-call',
            callId: 'c',
            name: 'Edit',
            input: { file_path: 'src/a.ts', old_string: 'a', new_string: 'b' }
          }
        ]
      }
    })
    expect(nativeChatFolderWritesOf(key)).toEqual(['/department/src/a.ts'])
  })
})
