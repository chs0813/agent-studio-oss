import { existsSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {
  AntigravityAcpActionResult,
  AntigravityAcpStatus
} from '../../shared/antigravity-acp-types'
import {
  antigravityAcpRoot,
  installAntigravityAcp,
  readAntigravityAcpAuth,
  resolveAntigravityAcpLaunch,
  type AntigravityAcpFetch,
  type AntigravityAcpLaunch
} from './antigravity-acp-install'
import { ANTIGRAVITY_ACP_VERSION, antigravityAcpArtifact } from './antigravity-acp-release'
import { AntigravityAcpSignIn } from './antigravity-acp-sign-in'
import {
  readAntigravityAccountEmail,
  type AntigravityEmailFetch
} from './antigravity-account-email'
import {
  ANTIGRAVITY_ACP_TOKEN_FILE,
  ANTIGRAVITY_FORCE_FILE_STORAGE_ENV,
  type AntigravityAccountStore,
  antigravityAcpLaunchEnv
} from './antigravity-account-store'

/** Install and sign-in state for the one Antigravity server every Studio session shares. */
export class AntigravityAcpService {
  private installing: Promise<AntigravityAcpLaunch> | null = null
  private signIn: AntigravityAcpSignIn | null = null
  private addingAccount = false
  private readonly listeners = new Set<(status: AntigravityAcpStatus) => void>()
  private readonly accountListeners = new Set<() => void>()

  constructor(
    private readonly userData: string,
    private readonly fetchArchive: AntigravityAcpFetch,
    private readonly accounts: AntigravityAccountStore,
    private readonly fetchJson: AntigravityEmailFetch
  ) {}

  /** The installed server; sessions call this, so a missing install is an explicit error. */
  async launch(): Promise<AntigravityAcpLaunch> {
    const launch = await resolveAntigravityAcpLaunch(this.userData)
    if (!launch) {
      throw new Error('antigravity_acp_not_installed')
    }
    return launch
  }

  async status(): Promise<AntigravityAcpStatus> {
    const installed = (await resolveAntigravityAcpLaunch(this.userData)) !== null
    return {
      version: ANTIGRAVITY_ACP_VERSION,
      supported: antigravityAcpArtifact() !== null,
      install: this.installing ? 'installing' : installed ? 'installed' : 'missing',
      auth: await readAntigravityAcpAuth(),
      signingIn: this.signIn !== null,
      accounts: await this.accounts.list(),
      addingAccount: this.addingAccount
    }
  }

  install(): Promise<AntigravityAcpActionResult> {
    return this.act(async () => {
      this.installing ??= installAntigravityAcp(this.userData, this.fetchArchive).finally(() => {
        this.installing = null
      })
      void this.notify()
      await this.installing
    })
  }

  /**
   * Moves an earlier install to the pinned release in the background, so a release bump does not
   * leave Antigravity sessions on "not installed". Older release folders go once the new one runs.
   */
  async upgradeEarlierInstall(): Promise<boolean> {
    if ((await resolveAntigravityAcpLaunch(this.userData)) !== null) {
      return false
    }
    const parent = dirname(antigravityAcpRoot(this.userData))
    const earlier = (await readdir(parent).catch((): string[] => [])).filter(
      (name) => name !== ANTIGRAVITY_ACP_VERSION
    )
    if (earlier.length === 0) {
      return false
    }
    const result = await this.install()
    if (result.ok) {
      await Promise.all(
        earlier.map((name) => rm(join(parent, name), { recursive: true, force: true }))
      )
    }
    return result.ok
  }

  startSignIn(): Promise<AntigravityAcpActionResult> {
    return this.act(async () => {
      if (this.signIn) {
        throw new Error('antigravity_acp_sign_in_running')
      }
      await this.runSignIn(antigravityAcpLaunchEnv(this.accounts))
    })
  }

  /** Signs in under a scratch home, then saves that login next to the others. */
  addAccount(): Promise<AntigravityAcpActionResult> {
    return this.act(async () => {
      if (this.signIn) {
        throw new Error('antigravity_acp_sign_in_running')
      }
      const geminiHome = this.accounts.signInHome
      await rm(geminiHome, { recursive: true, force: true })
      this.addingAccount = true
      try {
        await this.runSignIn({
          ...process.env,
          GEMINI_HOME: geminiHome,
          [ANTIGRAVITY_FORCE_FILE_STORAGE_ENV]: '1'
        })
        const tokenFile = join(geminiHome, 'antigravity-acp', ANTIGRAVITY_ACP_TOKEN_FILE)
        if (!existsSync(tokenFile)) {
          throw new Error('antigravity_acp_account_token_missing')
        }
        const email = await readAntigravityAccountEmail(tokenFile, this.fetchJson)
        if (!email) {
          throw new Error('antigravity_acp_account_email_unknown')
        }
        const wasActive = (await this.accounts.list()).some((account) => account.active)
        await this.accounts.add(tokenFile, email)
        if (!wasActive) {
          this.accountSwitched()
        }
      } finally {
        this.addingAccount = false
        await rm(geminiHome, { recursive: true, force: true })
      }
    })
  }

  switchAccount(id: string): Promise<AntigravityAcpActionResult> {
    return this.act(async () => {
      await this.accounts.activate(id)
      this.accountSwitched()
    })
  }

  removeAccount(id: string): Promise<AntigravityAcpActionResult> {
    return this.act(async () => {
      const wasActive = (await this.accounts.list()).some(
        (account) => account.id === id && account.active
      )
      await this.accounts.remove(id)
      if (wasActive) {
        this.accountSwitched()
      }
    })
  }

  /** Called after the active Google account changed, to restart only Antigravity's servers. */
  onAccountSwitched(listener: () => void): () => void {
    this.accountListeners.add(listener)
    return () => this.accountListeners.delete(listener)
  }

  private accountSwitched(): void {
    for (const listener of this.accountListeners) {
      listener()
    }
  }

  private async runSignIn(env: NodeJS.ProcessEnv): Promise<void> {
    if (this.signIn) {
      throw new Error('antigravity_acp_sign_in_running')
    }
    const signIn = new AntigravityAcpSignIn(await this.launch(), undefined, env)
    this.signIn = signIn
    void this.notify()
    try {
      await signIn.run()
    } finally {
      if (this.signIn === signIn) {
        this.signIn = null
      }
    }
  }

  async cancelSignIn(): Promise<AntigravityAcpStatus> {
    const signIn = this.signIn
    this.signIn = null
    await signIn?.stop()
    return this.notify()
  }

  onChanged(listener: (status: AntigravityAcpStatus) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private async act(work: () => Promise<void>): Promise<AntigravityAcpActionResult> {
    try {
      await work()
      return { ok: true, status: await this.notify() }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        status: await this.notify()
      }
    }
  }

  private async notify(): Promise<AntigravityAcpStatus> {
    const status = await this.status()
    for (const listener of this.listeners) {
      listener(status)
    }
    return status
  }
}
