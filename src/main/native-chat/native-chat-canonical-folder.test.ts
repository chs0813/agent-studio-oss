import { mkdirSync, mkdtempSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { NativeChatQueueScope } from '../../shared/native-chat-message-queue'
import { canonicalNativeChatFolder } from './native-chat-canonical-folder'
import { findNativeChatFolderHolder } from './native-chat-folder-lock'
import { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { recordFolderWrite } from './native-chat-folder-writes.test-support'

function linkedProject() {
  const root = mkdtempSync(join(tmpdir(), 'folder-lock-'))
  const real = join(root, '项目', '永安检测')
  mkdirSync(join(real, 'backend'), { recursive: true })
  const link = join(root, 'volumes-kingston')
  symlinkSync(real, link)
  return { real, link }
}

// Why: 11-18 two Agents worked in one project through a symlink and its real path at once.
it('holds a chat whose folder is a symlink to the folder another chat is writing in', () => {
  const { real, link } = linkedProject()
  const store = new NativeChatMessageQueueStore(':memory:')
  const holder: NativeChatQueueScope = {
    hostKey: 'local',
    binding: { agent: 'codex', sessionId: 'd4', cwd: join(real, 'backend') }
  }
  const waiter: NativeChatQueueScope = {
    hostKey: 'local',
    binding: { agent: 'grok', sessionId: 'd5', cwd: link }
  }
  try {
    store.putScopeState(holder, 'working', new Date().toISOString())
    recordFolderWrite(holder.binding)
    expect(findNativeChatFolderHolder(store, waiter)).toMatchObject({ sessionId: 'd4' })
  } finally {
    store.close()
  }
})

it('canonicalizes a folder that does not exist yet through its existing parent', () => {
  const { real, link } = linkedProject()
  expect(canonicalNativeChatFolder(join(link, 'new', 'deep'))).toBe(
    join(canonicalNativeChatFolder(real), 'new', 'deep')
  )
})
