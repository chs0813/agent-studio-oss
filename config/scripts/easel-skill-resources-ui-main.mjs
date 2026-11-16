/** Hidden source-panel writing-voice preparation qualification, with the existing shared Python execution owner. */
import { app, BrowserWindow, ipcMain } from 'electron'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { easelContentReadSchema } from '../../src/shared/media/easel-content-requests.ts'
import { createEaselContentOperations } from '../../src/main/media/easel-content-operations.ts'
const directory = process.env.EASEL_VOICE_UI_DIRECTORY
const project = process.env.EASEL_VOICE_UI_PROJECT
if (!directory || !project || process.env.ORCA_BACKGROUND_LAUNCH !== '1') {
  throw new Error('Isolated hidden voice preparation acceptance required')
}
app.setPath('userData', join(directory, 'profile'))
app.commandLine.appendSwitch('remote-debugging-port', '0')
app.dock?.hide()
const content = createEaselContentOperations({
  bundleRoot: join(project, 'resources/plugins/launch/agent-studio.easel'),
  python: process.env.ORCA_MEDIA_PYTHON,
  resolveContext: async () => ({ path: join(directory, 'workspace'), executionHostId: 'local' })
})
ipcMain.handle('voice-proof:content', async (_event, fields) => {
  const request = easelContentReadSchema.parse(fields)
  const result = await content.execute(request)
  appendFileSync(join(directory, 'content-calls.jsonl'), `${JSON.stringify({ request, result })}\n`)
  return result
})
ipcMain.handle('voice-proof:state', () => ({
  visible: BrowserWindow.getAllWindows().some((window) => window.isVisible()),
  focused: Boolean(BrowserWindow.getFocusedWindow())
}))
ipcMain.on('voice-proof:finish', () => app.quit())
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
