import { app, ipcMain, net, webContents } from 'electron'
import { antigravityAcpHome } from '../antigravity-acp/antigravity-acp-install'
import { AntigravityAcpService } from '../antigravity-acp/antigravity-acp-service'
import { antigravityAccountStore } from '../antigravity-acp/antigravity-account-store'

let service: AntigravityAcpService | null = null

/** The one Antigravity ACP install and the Google logins every Antigravity session uses. */
export function antigravityAcp(): AntigravityAcpService {
  service ??= new AntigravityAcpService(
    app.getPath('userData'),
    (url) => net.fetch(url),
    antigravityAccountStore(app.getPath('userData'), antigravityAcpHome()),
    (url, init) => net.fetch(url, init)
  )
  return service
}

export function registerAntigravityAcpHandlers(): void {
  const current = antigravityAcp()
  current.onChanged((status) => {
    for (const contents of webContents.getAllWebContents()) {
      contents.send('antigravityAcp:changed', status)
    }
  })
  ipcMain.handle('antigravityAcp:status', () => current.status())
  ipcMain.handle('antigravityAcp:install', () => current.install())
  ipcMain.handle('antigravityAcp:signIn', () => current.startSignIn())
  ipcMain.handle('antigravityAcp:cancelSignIn', () => current.cancelSignIn())
  ipcMain.handle('antigravityAcp:addAccount', () => current.addAccount())
  ipcMain.handle('antigravityAcp:switchAccount', (_event, id: unknown) =>
    current.switchAccount(String(id))
  )
  ipcMain.handle('antigravityAcp:removeAccount', (_event, id: unknown) =>
    current.removeAccount(String(id))
  )
}
