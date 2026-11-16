import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { chmod, copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import type { AntigravityAcpAccount } from '../../shared/antigravity-acp-types'

/**
 * Several Google accounts for Studio's one Antigravity ACP server. The server keeps one login;
 * with `AGY_ACP_FORCE_FILE_STORAGE` it reads it from `<home>/acp_token.json` instead of the
 * keychain, so switching means putting another saved token there and restarting the server.
 * Conversations stay in the one home, so every account sees the same history.
 */
export const ANTIGRAVITY_FORCE_FILE_STORAGE_ENV = 'AGY_ACP_FORCE_FILE_STORAGE'
/** The server's own file name for the consumer login, inside its home. */
export const ANTIGRAVITY_ACP_TOKEN_FILE = 'acp_token.json'

const StateSchema = z.object({
  activeId: z.string().nullable(),
  accounts: z.array(z.object({ id: z.string(), email: z.string(), addedAt: z.number() }))
})
type AccountState = z.infer<typeof StateSchema>
const EMPTY: AccountState = { activeId: null, accounts: [] }

export class AntigravityAccountStore {
  constructor(
    /** Studio's own directory for saved logins, e.g. `<userData>/antigravity-accounts`. */
    private readonly root: string,
    /** The server's home, `~/.gemini/antigravity-acp`. */
    private readonly home: string
  ) {}

  /** Where a sign-in for a new account runs, so it never touches the active login. */
  get signInHome(): string {
    return join(this.root, 'sign-in', '.gemini')
  }

  /** Sync, for the session launch: file storage only once a saved account is in place. */
  usesFileStorage(): boolean {
    const state = this.readSync()
    return state.activeId !== null && existsSync(this.activeTokenPath())
  }

  async list(): Promise<AntigravityAcpAccount[]> {
    const state = await this.read()
    return state.accounts.map((account) => ({
      id: account.id,
      email: account.email,
      active: account.id === state.activeId
    }))
  }

  /**
   * Saves the login a sign-in wrote into `tokenFile` (same email replaces the old one) and makes
   * it active when nothing is active yet. Returns the account id.
   */
  async add(tokenFile: string, email: string): Promise<string> {
    const state = await this.read()
    const existing = state.accounts.find((account) => account.email === email)
    const id = existing?.id ?? randomUUID()
    await this.saveToken(tokenFile, this.tokenPath(id))
    const accounts = existing
      ? state.accounts
      : [...state.accounts, { id, email, addedAt: Date.now() }]
    const activeId = state.activeId ?? id
    await this.write({ activeId, accounts })
    if (activeId === id) {
      await this.saveToken(this.tokenPath(id), this.activeTokenPath())
    }
    return id
  }

  /** Puts `id`'s login in the server home, keeping the outgoing one's refreshed token first. */
  async activate(id: string): Promise<void> {
    const state = await this.read()
    if (!state.accounts.some((account) => account.id === id)) {
      throw new Error('antigravity_account_not_found')
    }
    await this.keepActiveToken(state)
    await this.saveToken(this.tokenPath(id), this.activeTokenPath())
    await this.write({ ...state, activeId: id })
  }

  /** Forgets an account; removing the active one activates the next, or returns to the keychain. */
  async remove(id: string): Promise<void> {
    const state = await this.read()
    const accounts = state.accounts.filter((account) => account.id !== id)
    await rm(this.tokenPath(id), { force: true })
    if (state.activeId !== id) {
      await this.write({ ...state, accounts })
      return
    }
    const next = accounts[0]?.id ?? null
    await (next
      ? this.saveToken(this.tokenPath(next), this.activeTokenPath())
      : rm(this.activeTokenPath(), { force: true }))
    await this.write({ activeId: next, accounts })
  }

  private async keepActiveToken(state: AccountState): Promise<void> {
    if (state.activeId && existsSync(this.activeTokenPath())) {
      await this.saveToken(this.activeTokenPath(), this.tokenPath(state.activeId))
    }
  }

  private activeTokenPath(): string {
    return join(this.home, ANTIGRAVITY_ACP_TOKEN_FILE)
  }

  private tokenPath(id: string): string {
    return join(this.root, 'tokens', `${id}.json`)
  }

  /** Copies a login through a temp file, readable by this user only. */
  private async saveToken(from: string, to: string): Promise<void> {
    await mkdir(dirname(to), { recursive: true, mode: 0o700 })
    const temp = `${to}.${process.pid}.tmp`
    await copyFile(from, temp)
    await chmod(temp, 0o600)
    await rename(temp, to)
  }

  private statePath(): string {
    return join(this.root, 'accounts.json')
  }

  private readSync(): AccountState {
    try {
      return parseState(readFileSync(this.statePath(), 'utf8'))
    } catch {
      return EMPTY
    }
  }

  private async read(): Promise<AccountState> {
    try {
      return parseState(await readFile(this.statePath(), 'utf8'))
    } catch {
      return EMPTY
    }
  }

  private async write(state: AccountState): Promise<void> {
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    const temp = `${this.statePath()}.${process.pid}.tmp`
    await writeFile(temp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 })
    await rename(temp, this.statePath())
  }
}

function parseState(text: string): AccountState {
  const parsed = StateSchema.safeParse(JSON.parse(text))
  return parsed.success ? parsed.data : EMPTY
}

/** Studio's saved Antigravity accounts, beside its other per-user data. */
export function antigravityAccountStore(userData: string, home: string): AntigravityAccountStore {
  return new AntigravityAccountStore(join(userData, 'antigravity-accounts'), home)
}

/** The server's environment: file storage once a saved account is active, else the keychain. */
export function antigravityAcpLaunchEnv(
  store: AntigravityAccountStore,
  env: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  return store.usesFileStorage() ? { ...env, [ANTIGRAVITY_FORCE_FILE_STORAGE_ENV]: '1' } : env
}
