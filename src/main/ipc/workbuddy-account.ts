import { app, ipcMain, safeStorage, shell, webContents } from 'electron'
import { WorkBuddyAccount } from '../native-session/workbuddy-account'
import type { WorkBuddyAccountActionResult } from '../../shared/workbuddy-account-types'

let account: WorkBuddyAccount | null = null

/** Studio's own WorkBuddy account sign-in, shared by every WorkBuddy CLI Studio launches. */
export function workBuddyAccount(): WorkBuddyAccount {
  account ??= new WorkBuddyAccount(
    app.getPath('userData'),
    {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (plaintext) => safeStorage.encryptString(plaintext),
      decrypt: (ciphertext) => safeStorage.decryptString(ciphertext)
    },
    (url) => shell.openExternal(url)
  )
  return account
}

export function registerWorkBuddyAccountHandlers(onSignInChanged: () => void): void {
  const current = workBuddyAccount()
  let signedIn = current.status().state === 'signed_in'
  current.onChanged((status) => {
    for (const contents of webContents.getAllWebContents()) {
      contents.send('workbuddyAccount:changed', status)
    }
    const next = status.state === 'signed_in'
    if (next !== signedIn) {
      signedIn = next
      onSignInChanged()
    }
  })
  ipcMain.handle('workbuddyAccount:status', () => current.status())
  ipcMain.handle('workbuddyAccount:signIn', async (): Promise<WorkBuddyAccountActionResult> => {
    try {
      return { ok: true, status: await current.signIn() }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        status: current.status()
      }
    }
  })
  ipcMain.handle('workbuddyAccount:cancelSignIn', () => {
    current.cancelSignIn()
    return current.status()
  })
  ipcMain.handle('workbuddyAccount:signOut', () => {
    current.signOut()
    return current.status()
  })
}
