const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
if (!process.env.STUDIO_SPIKE_USER_DATA) {
  throw new Error('Isolated userData required')
}
app.setPath('userData', process.env.STUDIO_SPIKE_USER_DATA)
app.whenReady().then(() => {
  const window = new BrowserWindow({
    show: false,
    width: 1440,
    height: 900,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.loadFile(join(__dirname, 'dist/index.html'))
})
app.on('window-all-closed', () => app.quit())
