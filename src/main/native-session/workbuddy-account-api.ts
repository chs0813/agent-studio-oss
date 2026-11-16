// WorkBuddy's own account sign-in, as its CLI performs it: request a login state, let the
// person sign in on the official page in their browser, poll for the token, and refresh it
// before it expires. Studio keeps this login itself so a WorkBuddy CLI it launches can use the
// account (models, credits, skills) without reading the desktop app's encrypted login.

const WORKBUDDY_ORIGIN = 'https://www.workbuddy.ai'
const LOGIN_PLATFORM = 'CLI'
const USER_AGENT = 'CLI/2.63.2 CodeBuddy/2.63.2'
/** WorkBuddy answers this while the person has not finished signing in. */
const LOGIN_PENDING_CODE = 11217
const REQUEST_TIMEOUT_MS = 15_000

export type WorkBuddyAccountToken = {
  accessToken: string
  refreshToken: string
  /** Epoch ms after which the access token is no longer accepted. */
  expiresAt: number
}

export type WorkBuddyAccountSession = WorkBuddyAccountToken & {
  uid: string
  nickname: string | null
}

export type WorkBuddyLoginState = { state: string; authUrl: string }

type Envelope = { code?: unknown; data?: unknown }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function baseHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    'User-Agent': USER_AGENT,
    'X-Domain': 'www.workbuddy.ai',
    'X-Product': 'SaaS',
    ...extra
  }
}

function accountHeaders(
  session: Pick<WorkBuddyAccountSession, 'accessToken' | 'uid'>
): Record<string, string> {
  return baseHeaders({
    Authorization: `Bearer ${session.accessToken}`,
    'X-User-Id': session.uid,
    'X-No-Enterprise-Id': '1'
  })
}

async function envelope(response: Response): Promise<Envelope> {
  const body: unknown = await response.json().catch(() => null)
  if (!isRecord(body)) {
    throw new Error('workbuddy_account_response_invalid')
  }
  return body
}

function tokenFrom(data: unknown, now: number): WorkBuddyAccountToken | null {
  if (!isRecord(data) || typeof data.accessToken !== 'string' || !data.accessToken) {
    return null
  }
  const expiresIn = typeof data.expiresIn === 'number' && data.expiresIn > 0 ? data.expiresIn : 0
  return {
    accessToken: data.accessToken,
    refreshToken: typeof data.refreshToken === 'string' ? data.refreshToken : '',
    expiresAt: now + expiresIn * 1000
  }
}

/** The account id carried in the access token, used when the account endpoint is silent. */
function uidFromToken(accessToken: string): string | null {
  const payload = accessToken.split('.')[1]
  if (!payload) {
    return null
  }
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    if (!isRecord(claims)) {
      return null
    }
    const uid = claims.uid ?? claims.userId ?? claims.sub
    return typeof uid === 'string' && uid ? uid : null
  } catch {
    return null
  }
}

export async function requestWorkBuddyLoginState(): Promise<WorkBuddyLoginState> {
  const response = await fetch(
    `${WORKBUDDY_ORIGIN}/v2/plugin/auth/state?platform=${LOGIN_PLATFORM}`,
    {
      method: 'POST',
      headers: baseHeaders({ 'Content-Type': 'application/json' }),
      body: '{}',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    }
  )
  const body = await envelope(response)
  const data = body.data
  if (
    body.code !== 0 ||
    !isRecord(data) ||
    typeof data.state !== 'string' ||
    typeof data.authUrl !== 'string' ||
    new URL(data.authUrl).origin !== WORKBUDDY_ORIGIN
  ) {
    throw new Error('workbuddy_account_login_state_failed')
  }
  return { state: data.state, authUrl: data.authUrl }
}

/** One poll: the token once the person has signed in, `null` while they have not. */
export async function pollWorkBuddyLoginToken(
  state: string,
  signal: AbortSignal
): Promise<WorkBuddyAccountToken | null> {
  const response = await fetch(
    `${WORKBUDDY_ORIGIN}/v2/plugin/auth/token?state=${encodeURIComponent(state)}`,
    {
      headers: baseHeaders(),
      signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
    }
  )
  const body = await envelope(response)
  if (body.code === LOGIN_PENDING_CODE) {
    return null
  }
  const token = body.code === 0 ? tokenFrom(body.data, Date.now()) : null
  if (!token) {
    throw new Error('workbuddy_account_login_failed')
  }
  return token
}

export async function readWorkBuddyLoginAccount(
  state: string,
  token: WorkBuddyAccountToken
): Promise<WorkBuddyAccountSession> {
  let uid = uidFromToken(token.accessToken)
  let nickname: string | null = null
  try {
    const response = await fetch(
      `${WORKBUDDY_ORIGIN}/v2/plugin/login/account?state=${encodeURIComponent(state)}`,
      {
        headers: baseHeaders({ Authorization: `Bearer ${token.accessToken}` }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      }
    )
    const body = await envelope(response)
    if (body.code === 0 && isRecord(body.data)) {
      if (typeof body.data.uid === 'string' && body.data.uid) {
        uid = body.data.uid
      }
      if (typeof body.data.nickname === 'string' && body.data.nickname) {
        nickname = body.data.nickname
      }
    }
  } catch {
    // The token is already valid; the account row only adds a display name.
  }
  if (!uid) {
    throw new Error('workbuddy_account_identity_missing')
  }
  return { ...token, uid, nickname }
}

export async function refreshWorkBuddyAccountToken(
  session: WorkBuddyAccountSession
): Promise<WorkBuddyAccountSession> {
  if (!session.refreshToken) {
    throw new Error('workbuddy_account_refresh_unavailable')
  }
  const response = await fetch(`${WORKBUDDY_ORIGIN}/v2/plugin/auth/token/refresh`, {
    method: 'POST',
    headers: {
      ...accountHeaders(session),
      'X-Refresh-Token': session.refreshToken,
      'X-Auth-Refresh-Source': 'plugin'
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  })
  const body = await envelope(response)
  const token = body.code === 0 ? tokenFrom(body.data, Date.now()) : null
  if (!token) {
    throw new Error(
      response.status === 401 || response.status === 403
        ? 'workbuddy_account_signed_out'
        : 'workbuddy_account_refresh_failed'
    )
  }
  return { ...session, ...token, refreshToken: token.refreshToken || session.refreshToken }
}
