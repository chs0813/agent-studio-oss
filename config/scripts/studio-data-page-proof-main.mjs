import { app, BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
const directory = process.env.STUDIO_PAGE_PROOF_DIR
if (!directory || process.env.ORCA_BACKGROUND_LAUNCH !== '1') {
  throw new Error('Hidden isolated proof required')
}
app.setPath('userData', join(directory, 'profile'))
app.setActivationPolicy?.('prohibited')
app.commandLine.appendSwitch('remote-debugging-port', '0')
ipcMain.handle('studio-proof:state', () => ({
  visible: BrowserWindow.getAllWindows().some((w) => w.isVisible()),
  focused: Boolean(BrowserWindow.getFocusedWindow())
}))
ipcMain.once('studio-proof:finish', () => app.quit())
app.on('window-all-closed', () => app.quit())
const deadline = setTimeout(() => app.quit(), 180000)
app.on('before-quit', () => clearTimeout(deadline))
app
  .whenReady()
  .then(async () => {
    const window = new BrowserWindow({
      show: false,
      focusable: false,
      skipTaskbar: true,
      width: 1320,
      height: 980,
      webPreferences: {
        preload: join(directory, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    })
    await window.loadFile(join(directory, 'index.html'))
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
