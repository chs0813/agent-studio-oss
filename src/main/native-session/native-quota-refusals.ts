import type { NativeQuotaIdentity } from '../../shared/native-session-adapter-types'

/** How long a provider refusal counts as the signed-in account's current state. */
const REFUSAL_WINDOW_MS = 10 * 60 * 1000

/** quota: the account ran out of usage. login: its sign-in expired and could not be renewed. */
export type NativeProviderRefusalKind = 'quota' | 'login'
export type NativeProviderRefusal = {
  identity: NativeQuotaIdentity
  kind: NativeProviderRefusalKind
}

const refusals: (NativeProviderRefusal & { at: number })[] = []

/** Records a turn the provider refused for the signed-in account; subscription rotation reads it. */
export function noteNativeQuotaRefusal(
  identity: NativeQuotaIdentity,
  kind: NativeProviderRefusalKind = 'quota',
  at = Date.now()
): void {
  refusals.push({ identity, kind, at })
  if (refusals.length > 50) {
    refusals.splice(0, refusals.length - 50)
  }
}

export function recentNativeQuotaRefusals(now = Date.now()): NativeProviderRefusal[] {
  return refusals
    .filter((entry) => now - entry.at < REFUSAL_WINDOW_MS)
    .map(({ identity, kind }) => ({ identity, kind }))
}
