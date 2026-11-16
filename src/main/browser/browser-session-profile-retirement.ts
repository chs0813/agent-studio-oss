import { session, type Session } from 'electron'
import { retireProxySessionApplication } from '../network/proxy-settings'
import {
  clearBrowserSessionPartitionPolicies,
  forgetBrowserSessionPartitionConfiguration
} from './browser-session-partition-policies'
import { invalidateBrowserSessionProxyApplication } from './browser-session-proxy'
import { cancelBrowserWebAuthnAccountRequestsForSession } from './browser-webauthn-account-picker'
import { clearBrowserSessionUserAgentMode } from './browser-session-user-agent-mode'

export async function retireFailedBrowserSessionProfile(
  partition: string,
  sess: Session
): Promise<boolean> {
  const retirement = retireProxySessionApplication(sess)
  try {
    clearBrowserSessionUserAgentMode(sess)
    clearBrowserSessionPartitionPolicies(partition, sess)
  } catch {
    // Best-effort policy cleanup must not skip retirement.
  }
  try {
    await retirement
    return true
  } catch {
    console.warn('[proxy] Failed to release proxy from browser partition', partition)
    return false
  }
}

export async function retireDeletedBrowserSessionProfile(partition: string): Promise<boolean> {
  let proxyReleased = false
  // Why: clear the partition's storage so deleting a profile doesn't leave orphaned cookies/cache behind.
  try {
    const sess = session.fromPartition(partition)
    clearBrowserSessionUserAgentMode(sess)
    forgetBrowserSessionPartitionConfiguration(partition)
    invalidateBrowserSessionProxyApplication(sess)
    const release = retireProxySessionApplication(sess)
    // Why: persistent partitions can retain service workers after every WebContents dies, so a retired session's deny policies must remain permanent.
    cancelBrowserWebAuthnAccountRequestsForSession(sess)
    try {
      await release
      proxyReleased = true
    } catch {
      console.warn('[proxy] Failed to release proxy from browser partition', partition)
    }
    await sess.clearStorageData()
    await sess.clearCache()
  } catch {
    // Why: cleanup is best-effort — the profile is already out of the registry, so will-attach-webview blocks it regardless.
  }
  return proxyReleased
}
