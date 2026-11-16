import { createHash } from 'node:crypto'
import type { NativeQuotaIdentity } from '../../shared/native-session-adapter-types'

/** Scope by credentials actually used at launch, not a mutable UI account selection. */
export function nativeQuotaIdentity(
  provider: string,
  credential: string | null | undefined
): NativeQuotaIdentity | null {
  if (!credential?.trim()) {
    return null
  }
  return {
    provider,
    credentialRef: createHash('sha256')
      .update(JSON.stringify([provider, credential]))
      .digest('hex')
  }
}

export function sameNativeQuotaIdentity(
  left: NativeQuotaIdentity | null,
  right: NativeQuotaIdentity | null
): boolean {
  return (
    left !== null &&
    right !== null &&
    left.provider === right.provider &&
    left.credentialRef === right.credentialRef
  )
}
