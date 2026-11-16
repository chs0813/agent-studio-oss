/**
 * Studio runs Google Antigravity through Google's own ACP server (`agy_acp_server`, listed in the
 * ACP registry as `antigravity-acp`). Studio installs a pinned release and signs in with the
 * person's Google account; the server keeps that login under `~/.gemini/antigravity-acp/`.
 */
export type AntigravityAcpStatus = {
  /** The pinned release this Studio build installs. */
  version: string
  /** False on a platform Google publishes no server for. */
  supported: boolean
  install: 'missing' | 'installing' | 'installed'
  /** The auth method the server last stored, e.g. `oauth-personal`; null before any sign-in. */
  auth: string | null
  signingIn: boolean
  /** Google accounts Studio saved for switching; empty while the one keychain login is used. */
  accounts: AntigravityAcpAccount[]
  /** True while a sign-in is adding an account rather than renewing the current login. */
  addingAccount: boolean
}

export type AntigravityAcpAccount = { id: string; email: string; active: boolean }

export type AntigravityAcpActionResult =
  | { ok: true; status: AntigravityAcpStatus }
  | { ok: false; error: string; status: AntigravityAcpStatus }

export type AntigravityAcpApi = {
  status: () => Promise<AntigravityAcpStatus>
  /** Downloads and verifies the pinned server release. */
  install: () => Promise<AntigravityAcpActionResult>
  /** Opens Google's sign-in page; resolves when the person finishes or it fails. */
  signIn: () => Promise<AntigravityAcpActionResult>
  cancelSignIn: () => Promise<AntigravityAcpStatus>
  /** Signs in one more Google account and saves it; the first one saved becomes active. */
  addAccount: () => Promise<AntigravityAcpActionResult>
  /** Makes a saved account active and restarts only the Antigravity servers. */
  switchAccount: (id: string) => Promise<AntigravityAcpActionResult>
  removeAccount: (id: string) => Promise<AntigravityAcpActionResult>
  onChanged: (listener: (status: AntigravityAcpStatus) => void) => () => void
}
