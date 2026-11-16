import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeSecureJsonFile } from '../../shared/secure-file'
import type { WorkBuddyAccountStatus } from '../../shared/workbuddy-account-types'
import {
  pollWorkBuddyLoginToken,
  readWorkBuddyLoginAccount,
  refreshWorkBuddyAccountToken,
  requestWorkBuddyLoginState,
  type WorkBuddyAccountSession
} from './workbuddy-account-api'

/** Encrypts with Studio's own OS keychain entry (Electron safeStorage); never plaintext. */
export type WorkBuddyAccountCipher = {
  available: () => boolean
  encrypt: (plaintext: string) => Buffer
  decrypt: (ciphertext: Buffer) => string
}

type Persisted = { version: 1; ciphertext: string }

const LOGIN_TIMEOUT_MS = 5 * 60_000
const LOGIN_POLL_MS = 1_500
/** Refresh this long before expiry so a CLI is never launched with a token about to lapse. */
const REFRESH_MARGIN_MS = 24 * 60 * 60_000

function isSession(value: unknown): value is WorkBuddyAccountSession {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const record: Record<string, unknown> = { ...value }
  return (
    typeof record.accessToken === 'string' &&
    typeof record.refreshToken === 'string' &&
    typeof record.expiresAt === 'number' &&
    typeof record.uid === 'string' &&
    (record.nickname === null || typeof record.nickname === 'string')
  )
}

/**
 * Studio's own WorkBuddy account login. It is independent of the WorkBuddy desktop app and of
 * Agent Gateway: Studio signs in through WorkBuddy's official browser login, keeps the token
 * encrypted, refreshes it itself, and hands the access token to each WorkBuddy CLI it launches.
 */
export class WorkBuddyAccount {
  private session: WorkBuddyAccountSession | null | undefined
  private expired = false
  private login: { authUrl: string; abort: AbortController } | null = null
  private refreshing: Promise<WorkBuddyAccountSession | null> | null = null
  private readonly listeners = new Set<(status: WorkBuddyAccountStatus) => void>()
  private readonly path: string

  constructor(
    userDataPath: string,
    private readonly cipher: WorkBuddyAccountCipher,
    private readonly openExternal: (url: string) => Promise<void>
  ) {
    this.path = join(userDataPath, 'workbuddy-account.json')
  }

  onChanged(listener: (status: WorkBuddyAccountStatus) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  status(): WorkBuddyAccountStatus {
    if (this.login) {
      return { state: 'signing_in', authUrl: this.login.authUrl }
    }
    const session = this.read()
    if (session) {
      return {
        state: 'signed_in',
        uid: session.uid,
        nickname: session.nickname,
        expiresAt: session.expiresAt
      }
    }
    return this.expired ? { state: 'expired' } : { state: 'signed_out' }
  }

  /** Opens WorkBuddy's sign-in page and resolves once the person has signed in there. */
  async signIn(): Promise<WorkBuddyAccountStatus> {
    if (!this.cipher.available()) {
      throw new Error('workbuddy_account_keychain_unavailable')
    }
    this.cancelSignIn()
    const abort = new AbortController()
    const { state, authUrl } = await requestWorkBuddyLoginState()
    this.login = { authUrl, abort }
    this.emit()
    try {
      await this.openExternal(authUrl)
      const deadline = Date.now() + LOGIN_TIMEOUT_MS
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, LOGIN_POLL_MS))
        if (abort.signal.aborted) {
          throw new Error('workbuddy_account_login_cancelled')
        }
        const token = await pollWorkBuddyLoginToken(state, abort.signal)
        if (token) {
          const session = await readWorkBuddyLoginAccount(state, token)
          this.login = null
          this.store(session)
          return this.status()
        }
      }
      throw new Error('workbuddy_account_login_timeout')
    } finally {
      if (this.login?.abort === abort) {
        this.login = null
      }
      this.emit()
    }
  }

  cancelSignIn(): void {
    this.login?.abort.abort()
    this.login = null
  }

  signOut(): void {
    this.cancelSignIn()
    this.session = null
    this.expired = false
    rmSync(this.path, { force: true })
    this.emit()
  }

  /** A currently valid access token, refreshed first when it is close to expiry; null if none. */
  async accessToken(): Promise<string | null> {
    const session = this.read()
    if (!session) {
      return null
    }
    if (session.expiresAt - Date.now() > REFRESH_MARGIN_MS) {
      return session.accessToken
    }
    this.refreshing ??= refreshWorkBuddyAccountToken(session)
      .then((next) => {
        this.store(next)
        return next
      })
      .catch((error: unknown) => {
        if (error instanceof Error && error.message === 'workbuddy_account_signed_out') {
          this.session = null
          this.expired = true
          rmSync(this.path, { force: true })
          this.emit()
          return null
        }
        // A transient refresh failure keeps the stored login; it is still valid until expiry.
        return session.expiresAt > Date.now() ? session : null
      })
      .finally(() => {
        this.refreshing = null
      })
    return (await this.refreshing)?.accessToken ?? null
  }

  private read(): WorkBuddyAccountSession | null {
    if (this.session !== undefined) {
      return this.session
    }
    this.session = null
    if (!existsSync(this.path) || !this.cipher.available()) {
      return null
    }
    try {
      const persisted: unknown = JSON.parse(readFileSync(this.path, 'utf8'))
      if (
        typeof persisted === 'object' &&
        persisted !== null &&
        'ciphertext' in persisted &&
        typeof persisted.ciphertext === 'string'
      ) {
        const session: unknown = JSON.parse(
          this.cipher.decrypt(Buffer.from(persisted.ciphertext, 'base64'))
        )
        this.session = isSession(session) ? session : null
      }
    } catch {
      this.session = null
    }
    return this.session
  }

  private store(session: WorkBuddyAccountSession): void {
    const persisted: Persisted = {
      version: 1,
      ciphertext: this.cipher.encrypt(JSON.stringify(session)).toString('base64')
    }
    writeSecureJsonFile(this.path, persisted)
    this.session = session
    this.expired = false
    this.emit()
  }

  private emit(): void {
    const status = this.status()
    for (const listener of this.listeners) {
      listener(status)
    }
  }
}
