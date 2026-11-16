import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { net } from 'electron'
import { z } from 'zod'
import type { ProviderRateLimits, RateLimitWindow } from '../../shared/rate-limit-types'
import { fetchAntigravityCliQuota } from './antigravity-cli-quota'
import {
  readAntigravityKeychainToken,
  refreshAntigravityKeychainToken
} from './antigravity-keychain-token'

const TOKEN_PATH = path.join(homedir(), '.gemini', 'jetski-standalone-oauth-token')
const MODELS_URL = 'https://cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels'
const TIMEOUT_MS = 10_000

const TokenSchema = z.object({
  token: z.object({ access_token: z.string().min(1), expiry: z.string().optional() })
})
const ModelsSchema = z.object({
  models: z.record(
    z.string(),
    z.object({
      quotaInfo: z
        .object({ remainingFraction: z.number().optional(), resetTime: z.string().optional() })
        .optional()
    })
  )
})

type Quota = { model: string; remaining: number; resetsAt: number | null }

function unavailable(error: string, status: 'unavailable' | 'error' = 'unavailable') {
  return {
    provider: 'antigravity',
    session: null,
    weekly: null,
    updatedAt: Date.now(),
    error,
    status
  } satisfies ProviderRateLimits
}

/** The tightest quota in a group, as a window; null when the group has no metered model. */
function windowOf(quotas: Quota[], windowMinutes: number): RateLimitWindow | null {
  const tightest = quotas.toSorted((a, b) => a.remaining - b.remaining)[0]
  if (!tightest) {
    return null
  }
  return {
    usedPercent: Math.round((1 - tightest.remaining) * 100),
    windowMinutes,
    resetsAt: tightest.resetsAt,
    resetDescription: tightest.resetsAt
      ? new Date(tightest.resetsAt).toLocaleString(undefined, {
          weekday: windowMinutes > 1440 ? 'short' : undefined,
          hour: 'numeric',
          minute: '2-digit'
        })
      : null
  }
}

/**
 * Gemini quota for a Google account signed in to Antigravity, read with the token Antigravity
 * keeps fresh while it runs. Gemini models share the short window; the partner models Antigravity
 * also serves share the weekly one.
 */
type SignIn = { accessToken: string; expiry: string | undefined }

function parseSignIn(raw: string | null): SignIn | 'unreadable' | null {
  if (raw === null) {
    return null
  }
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return 'unreadable'
  }
  const parsed = TokenSchema.safeParse(json)
  return parsed.success
    ? { accessToken: parsed.data.token.access_token, expiry: parsed.data.token.expiry }
    : 'unreadable'
}

const isExpired = (signIn: SignIn): boolean =>
  signIn.expiry !== undefined && Date.parse(signIn.expiry) <= Date.now()

async function readTokenFile(): Promise<string | null> {
  try {
    return await readFile(TOKEN_PATH, 'utf-8')
  } catch {
    return null
  }
}

/**
 * The current Antigravity sign-in. Why: the CLI moved its token from the old file into the
 * macOS keychain, and only renews it while it runs, so an expired keychain token is renewed
 * through the CLI once before giving up.
 */
async function readSignIn(): Promise<SignIn | 'unreadable' | null> {
  let keychain = parseSignIn(await readAntigravityKeychainToken())
  if (
    keychain !== null &&
    keychain !== 'unreadable' &&
    isExpired(keychain) &&
    (await refreshAntigravityKeychainToken())
  ) {
    keychain = parseSignIn(await readAntigravityKeychainToken())
  }
  if (keychain !== null && keychain !== 'unreadable') {
    return keychain
  }
  return parseSignIn(await readTokenFile()) ?? keychain
}

/**
 * Antigravity usage, from the CLI's own `/quota` first. Only when that fails, and only with the
 * opt-in to read other apps' sign-ins, the stored sign-in is used against the quota endpoint.
 */
export async function fetchAntigravityRateLimits(
  readStoredSignIn: boolean
): Promise<ProviderRateLimits> {
  const fromCli = await fetchAntigravityCliQuota().catch(() => null)
  if (fromCli) {
    return fromCli
  }
  if (!readStoredSignIn) {
    return unavailable('Antigravity CLI quota could not be read')
  }
  return (
    (await fetchAntigravityQuota().catch(() => null)) ?? unavailable('Antigravity is not signed in')
  )
}

export async function fetchAntigravityQuota(): Promise<ProviderRateLimits | null> {
  const signIn = await readSignIn()
  if (signIn === null) {
    return null
  }
  if (signIn === 'unreadable') {
    return unavailable('Antigravity sign-in could not be read')
  }
  if (isExpired(signIn)) {
    return unavailable('Antigravity sign-in expired — open Antigravity to refresh it')
  }
  const { accessToken } = signIn
  const response = await net.fetch(MODELS_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
      'User-Agent': 'antigravity'
    },
    body: '{}',
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  if (!response.ok) {
    await response.body?.cancel()
    return unavailable(`Antigravity quota request failed (${response.status})`, 'error')
  }
  const models = ModelsSchema.safeParse(await response.json())
  if (!models.success) {
    return unavailable('Antigravity quota response was not understood', 'error')
  }
  const quotas: Quota[] = Object.entries(models.data.models).flatMap(([model, entry]) =>
    entry.quotaInfo?.resetTime && entry.quotaInfo.remainingFraction !== undefined
      ? [
          {
            model,
            remaining: entry.quotaInfo.remainingFraction,
            resetsAt: Date.parse(entry.quotaInfo.resetTime) || null
          }
        ]
      : []
  )
  const gemini = quotas.filter((quota) => quota.model.startsWith('gemini'))
  return {
    provider: 'antigravity',
    session: windowOf(gemini, 300),
    weekly: windowOf(
      quotas.filter((quota) => !quota.model.startsWith('gemini')),
      10080
    ),
    updatedAt: Date.now(),
    error: null,
    status: 'ok'
  }
}
