import { readFile } from 'node:fs/promises'
import { z } from 'zod'

const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo'
const TIMEOUT_MS = 10_000
// The server saves google-auth `Credentials.to_json()`: the access token is `token`.
const TokenFileSchema = z.looseObject({ token: z.string().min(1) })
const UserInfoSchema = z.looseObject({ email: z.string().min(1) })

export type AntigravityEmailFetch = (url: string, init: RequestInit) => Promise<Response>

/**
 * The Google account a fresh sign-in belongs to, asked the same way the server does (the
 * consumer login is scoped for `userinfo.email`). Null when it cannot be told; the token is
 * never logged or returned.
 */
export async function readAntigravityAccountEmail(
  tokenFile: string,
  fetchJson: AntigravityEmailFetch
): Promise<string | null> {
  try {
    const token = TokenFileSchema.safeParse(JSON.parse(await readFile(tokenFile, 'utf8')))
    if (!token.success) {
      return null
    }
    const response = await fetchJson(USERINFO_URL, {
      headers: { Authorization: `Bearer ${token.data.token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    if (!response.ok) {
      await response.body?.cancel()
      return null
    }
    const info = UserInfoSchema.safeParse(await response.json())
    return info.success ? info.data.email : null
  } catch {
    return null
  }
}
