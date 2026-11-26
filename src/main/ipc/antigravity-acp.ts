import { app, ipcMain, net, webContents } from 'electron'
import {
  antigravityAcpHome,
  antigravityServerHome
} from '../antigravity-acp/antigravity-acp-install'
import { AntigravityAcpService } from '../antigravity-acp/antigravity-acp-service'
import { antigravityAccountStore } from '../antigravity-acp/antigravity-account-store'
import { moveServerConversationsToNativeCli } from '../antigravity-acp/antigravity-native-acp'

let service: AntigravityAcpService | null = null
const accountSwitchListeners = new Set<() => void>()

/** The one Antigravity ACP install and the Google logins every Antigravity session uses. */
export function antigravityAcp(): AntigravityAcpService {
  if (!service) {
    service = new AntigravityAcpService(
      app.getPath('userData'),
      (url) => net.fetch(url),
      antigravityAccountStore(app.getPath('userData'), antigravityServerHome()),
      (url, init) => net.fetch(url, init)
    )
    service.onAccountSwitched(() => accountSwitchListeners.forEach((listener) => listener()))
  }
  return service
}

/** Subscribes without creating the service, so importing the session adapters needs no app. */
export function onAntigravityAccountSwitched(listener: () => void): () => void {
  accountSwitchListeners.add(listener)
  return () => accountSwitchListeners.delete(listener)
}

export function registerAntigravityAcpHandlers(): void {
  const current = antigravityAcp()
  current.onChanged((status) => {
    for (const contents of webContents.getAllWebContents()) {
      contents.send('antigravityAcp:changed', status)
    }
  })
  void current.upgradeEarlierInstall().catch(() => undefined)
  // Chats run through `agy acp` when it is installed; earlier server conversations move with them.
  if (antigravityAcpHome() !== antigravityServerHome()) {
    void moveServerConversationsToNativeCli(antigravityServerHome(), antigravityAcpHome()).catch(
      () => 0
    )
  }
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
