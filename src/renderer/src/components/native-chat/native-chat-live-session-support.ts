import type { NativeChatMessage } from '../../../../shared/native-chat-types'

export const EMPTY_MESSAGES: readonly NativeChatMessage[] = []

export function sharesPrefix(
  whole: readonly NativeChatMessage[],
  prefix: readonly NativeChatMessage[],
  len: number
): boolean {
  for (let i = 0; i < len; i += 1) {
    if (whole[i] !== prefix[i]) {
      return false
    }
  }
  return true
}

let subscriptionCounter = 0
export function nextSubscriptionId(): string {
  subscriptionCounter += 1
  return `native-chat-${subscriptionCounter}-${Date.now()}`
}

const NOTFOUND_RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000]
export const NOTFOUND_RETRY_FIXED_DELAY_MS = 10_000
export const NOTFOUND_RETRY_WINDOW_MS = 60_000
export function notFoundRetryDelayMs(attempt: number): number {
  return NOTFOUND_RETRY_DELAYS_MS[attempt] ?? NOTFOUND_RETRY_FIXED_DELAY_MS
}
