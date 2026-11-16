import type {
  NativeQuotaIdentity,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { setQuotaRecoveryNudge } from './quota-recovery-nudge'
import type { NativeQuotaRecoveryPreview } from '../../shared/native-chat-message-queue'
import { sameNativeQuotaIdentity } from '../native-session/native-quota-identity'
import {
  resolveStudioRuntimeParameters,
  type StudioRuntimeParameters
} from '../../shared/studio-runtime-parameters'

export type StudioQuotaRecoveryCandidate = {
  binding: NativeSessionBinding
  identity: NativeQuotaIdentity
  resetAt?: string
  /** The account this session would use now; another account need not wait for `resetAt`. */
  currentIdentity?: () => Promise<NativeQuotaIdentity | null>
  /** Private queues drain through their owner; Room retries delegate to the existing delivery owner. */
  resume?: () => Promise<boolean>
}

const MAX_BACKOFF_MS = 30 * 60_000
/** Sends arrive in bursts; one look per account covers all of them. */
const FORCED_PROBE_MS = 20_000

/** Waits for the exhausted account's reset only while that account is still the one in use. */
async function waitsForReset(
  group: readonly StudioQuotaRecoveryCandidate[],
  now: number
): Promise<boolean> {
  if (!group.some((item) => item.resetAt && Date.parse(item.resetAt) > now)) {
    return false
  }
  const first = group[0]!
  const current = (await first.currentIdentity?.().catch(() => null)) ?? null
  return !current || sameNativeQuotaIdentity(current, first.identity)
}

type Dependencies = {
  subscribeTick?: (listener: () => void, interval: () => number) => () => void
  settings: () => StudioRuntimeParameters | undefined
  listCandidates: () => StudioQuotaRecoveryCandidate[]
  preview: (binding: NativeSessionBinding) => Promise<NativeQuotaRecoveryPreview>
  recover: (
    binding: NativeSessionBinding,
    itemIds: readonly string[],
    identity: NativeQuotaIdentity,
    canRecover: () => boolean
  ) => Promise<boolean>
  held: (identity: NativeQuotaIdentity) => boolean
  onRecovered: (provider: string, count: number) => void
  onFailure?: (provider: string) => void
  now?: () => Date
}

/** Probes once per account; execution, sequencing and idempotency remain with the original owners. */
export class StudioQuotaRecoveryMonitor {
  private unsubscribe: (() => void) | undefined
  private active: Promise<void> | null = null
  private closed = false
  private started = false
  /** An account whose probe keeps failing is retried less and less often, not every tick. */
  private readonly backoff = new Map<string, { failures: number; retryAt: number }>()
  private readonly lastProbe = new Map<string, number>()

  constructor(private readonly deps: Dependencies) {}

  start(): void {
    if (this.started || this.closed) {
      return
    }
    this.started = true
    setQuotaRecoveryNudge(this.sendNudge)
    const probe = () => {
      void this.tick().catch(() => this.deps.onFailure?.('unknown'))
    }
    this.unsubscribe = this.deps.subscribeTick?.(
      probe,
      () => resolveStudioRuntimeParameters(this.deps.settings()).quotaProbeSeconds * 1000
    )
  }

  /** A message was just sent: look now instead of waiting for the next tick or the reset time. */
  nudge(): Promise<void> {
    return this.tick(true)
  }

  tick(forced = false): Promise<void> {
    if (this.closed) {
      return Promise.resolve()
    }
    if (this.active) {
      return this.active
    }
    this.active = this.run(forced).finally(() => {
      this.active = null
    })
    return this.active
  }

  private readonly sendNudge = () => void this.nudge().catch(() => undefined)

  close(): Promise<void> {
    setQuotaRecoveryNudge(null)
    this.closed = true
    this.unsubscribe?.()
    return this.active?.catch(() => undefined) ?? Promise.resolve()
  }

  private async run(forced: boolean): Promise<void> {
    const parameters = resolveStudioRuntimeParameters(this.deps.settings())
    const groups = new Map<string, StudioQuotaRecoveryCandidate[]>()
    for (const candidate of this.deps.listCandidates()) {
      const key = JSON.stringify([candidate.identity.provider, candidate.identity.credentialRef])
      const group = groups.get(key) ?? []
      group.push(candidate)
      groups.set(key, group)
    }
    for (const [key, group] of groups) {
      const first = group[0]!
      const enabled = () => !this.closed
      const now = (this.deps.now?.() ?? new Date()).getTime()
      if (!enabled()) {
        continue
      }
      // A reset time is an estimate and the usage check is one cheap request, so a message that
      // was just sent looks now; ordinary ticks wait for the time.
      const sinceProbe = now - (this.lastProbe.get(key) ?? 0)
      if ((await waitsForReset(group, now)) && !(forced && sinceProbe >= FORCED_PROBE_MS)) {
        continue
      }
      if (!forced && (this.backoff.get(key)?.retryAt ?? 0) > now) {
        continue
      }
      this.lastProbe.set(key, now)
      try {
        const preview = await this.deps.preview(first.binding)
        if (
          !enabled() ||
          !(await this.deps.recover(
            first.binding,
            preview.items.map((item) => item.id),
            first.identity,
            enabled
          ))
        ) {
          continue
        }
        if (!enabled()) {
          continue
        }
        let count = preview.items.length
        for (const candidate of group) {
          if (!enabled() || this.deps.held(first.identity)) {
            break
          }
          if (candidate.resume) {
            if (!(await candidate.resume())) {
              continue
            }
            count++
          }
        }
        this.backoff.delete(key)
        if (count) {
          this.deps.onRecovered(first.identity.provider, count)
        }
      } catch {
        const failures = (this.backoff.get(key)?.failures ?? 0) + 1
        const wait = Math.min(parameters.quotaProbeSeconds * 1000 * 2 ** failures, MAX_BACKOFF_MS)
        this.backoff.set(key, { failures, retryAt: now + wait })
        this.deps.onFailure?.(first.identity.provider)
      }
    }
  }
}
