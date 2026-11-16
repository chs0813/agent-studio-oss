import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { historyMessages } from './hermes-gateway-support'

const historyPage = z.object({ session_id: z.string(), messages: z.array(z.unknown()).max(500) })
const MAX_PAGE_BYTES = 8 * 1024 * 1024

export async function readHermesHistoryPage(
  endpoint: { port: number; token: string },
  binding: NativeSessionBinding,
  limit: number,
  profile?: string | null,
  request: typeof fetch = fetch
) {
  if (!Number.isInteger(limit) || limit < 0) {
    throw new Error('Invalid Hermes history limit')
  }
  if (limit === 0) {
    return []
  }
  const pageLimit = Math.min(limit, 500)
  const url = new URL(
    `/api/sessions/${encodeURIComponent(binding.sessionId)}/messages`,
    `http://127.0.0.1:${endpoint.port}`
  )
  url.searchParams.set('limit', String(pageLimit))
  url.searchParams.set('order', 'latest')
  if (profile) {
    url.searchParams.set('profile', profile)
  }
  const response = await request(url, {
    headers: { Authorization: `Bearer ${endpoint.token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(20_000)
  })
  if (!response.ok || !response.body) {
    throw new Error(`Hermes history request failed (${response.status})`)
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) {
        break
      }
      bytes += value.byteLength
      if (bytes > MAX_PAGE_BYTES) {
        throw new Error('Hermes history page exceeds size limit')
      }
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  let decoded: unknown
  try {
    decoded = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new Error('Hermes history response is not valid JSON')
  }
  const parsed = historyPage.safeParse(decoded)
  if (!parsed.success) {
    throw new Error('Hermes history response has an invalid shape')
  }
  const page = parsed.data
  if (page.session_id !== binding.sessionId) {
    throw new Error('Hermes history session identity mismatch')
  }
  return historyMessages(binding, page.messages).slice(-pageLimit)
}
