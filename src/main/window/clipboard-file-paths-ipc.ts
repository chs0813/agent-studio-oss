import { clipboard, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { readClipboardFilePaths } from './clipboard-file-paths'

/** `clipboard:readFilePaths`: the local files on the clipboard, for a folder's Paste. */
export function registerClipboardFilePathsHandler(
  assertSender: (event: IpcMainInvokeEvent) => void
): void {
  ipcMain.removeHandler('clipboard:readFilePaths')
  ipcMain.handle('clipboard:readFilePaths', (event): string[] => {
    // Why: file paths reveal local layout, so only the trusted main renderer may read them.
    assertSender(event)
    return readClipboardFilePaths({
      platform: process.platform,
      readFormat: (format) => clipboard.read(format),
      readBuffer: (format) => clipboard.readBuffer(format)
    })
  })
}
