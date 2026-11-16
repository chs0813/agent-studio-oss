/** Hidden source-panel image qualification, with the existing shared Python execution owner. */
import { app, BrowserWindow, ipcMain } from 'electron'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { imageOperationRequestSchema } from '../../src/shared/media/image-operations.ts'
import { createEaselImageOperations } from '../../src/main/media/easel-image-operations.ts'
const directory = process.env.EASEL_MEME_UI_DIRECTORY
const project = process.env.EASEL_MEME_UI_PROJECT
if (!directory || !project || process.env.ORCA_BACKGROUND_LAUNCH !== '1') {
  throw new Error('Isolated hidden meme acceptance required')
}
app.setPath('userData', join(directory, 'profile'))
app.commandLine.appendSwitch('remote-debugging-port', '0')
app.dock?.hide()
const images = createEaselImageOperations({
  bundleRoot: join(project, 'resources/plugins/launch/agent-studio.easel'),
  python: process.env.ORCA_MEDIA_PYTHON,
  resolveContext: async () => ({ path: join(directory, 'workspace'), executionHostId: 'local' })
})
ipcMain.handle('meme-proof:image', async (_event, fields) => {
  const request = imageOperationRequestSchema.parse(fields)
  const result = await images(request)
  appendFileSync(join(directory, 'image-calls.jsonl'), `${JSON.stringify({ request, result })}\n`)
  return result
})
ipcMain.handle('meme-proof:state', () => ({
  visible: BrowserWindow.getAllWindows().some((window) => window.isVisible()),
  focused: Boolean(BrowserWindow.getFocusedWindow())
}))
ipcMain.on('meme-proof:finish', () => app.quit())
app.on('window-all-closed', () => app.quit())
const deadline = setTimeout(() => app.quit(), 120000)
app.on('before-quit', () => clearTimeout(deadline))
app
  .whenReady()
  .then(async () => {
    const window = new BrowserWindow({
      show: false,
      focusable: false,
      skipTaskbar: true,
      width: 1200,
      height: 1100,
      webPreferences: {
        preload: join(directory, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    })
    await window.loadFile(join(project, 'resources/plugins/launch/agent-studio.easel/panel.html'))
  })
  .catch((error) => {
    process.stderr.write(String(error))
    app.quit()
  })
