import { BrowserWindow, ipcMain } from 'electron'
import {
  ConversationArchiveUpdateSchema,
  ConversationDeleteRequestSchema,
  type ConversationDeleteResult
} from '../../shared/conversation-archive'
import type { ConversationArchiveStore } from '../conversation-archive/conversation-archive-store'

/** One archive for every agent system's conversations; each window is told when it changes. */
export function registerConversationArchiveHandlers(store: ConversationArchiveStore): void {
  ipcMain.handle('conversationArchive:list', () => store.list())
  ipcMain.handle('conversationArchive:setArchived', async (_event, value: unknown) => {
    if (await store.update(ConversationArchiveUpdateSchema.parse(value))) {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
          window.webContents.send('conversationArchive:changed')
        }
      }
    }
    return store.list()
  })
  ipcMain.handle(
    'conversationArchive:delete',
    (_event, value: unknown): ConversationDeleteResult => {
      ConversationDeleteRequestSchema.parse(value)
      return { ok: false, reason: 'unsupported' }
    }
  )
}
