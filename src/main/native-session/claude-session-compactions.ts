import { runProcess } from '../../shared/child-process/run-process'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { lastClaudeAccountSwitchAt } from '../claude-accounts/claude-account-switch-log'
import { STUDIO_CLAUDE_AUTO_COMPACT_WINDOW } from './claude-auto-compact-window'
import { isClaudeCompactCommand } from './claude-compact-command'
import type { ClaudeIdleCompactionStore } from './claude-idle-compaction-store'
import { readClaudeSessionSize, type ClaudeSessionSize } from './claude-transcript-context-tokens'
import {
  nativeCliEnvironment,
  prepareClaudeNativeTurn,
  resolveNativeCliCommand,
  type ClaudeEnvironmentResolvers
} from './native-cli-session-launch'

/** Claude's prompt cache lives about an hour; after this a session is read again at full price. */
export const CLAUDE_PROMPT_CACHE_LIFETIME_MS = 55 * 60_000
/** Share of the session's own auto-compact window at which Studio compacts it (user decision 2026-11-09). */
export const CLAUDE_STUDIO_COMPACT_SHARE = 0.6
/**
 * Idle time after which a large session is compacted in the background while its cache is still
 * warm: the summary call then reads the context at the cache price, about a tenth of a cold read
 * (user decision 2026-11-13). Leaves the compaction time to finish before the cache expires.
 */
export const CLAUDE_IDLE_COMPACT_AFTER_MS = 50 * 60_000
const IDLE_RESTORE_DELAY_MS = 15_000
/** A Room turn waits for this compaction and gives up after five minutes, so stay well below that. */
const COMPACT_TIMEOUT_MS = 3 * 60_000

/** Tokens at which Studio compacts a session: a share of the window its CLI compacts at. */
export function claudeStudioCompactThreshold(env: NodeJS.ProcessEnv): number {
  const window = Number(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW)
  const base = Number.isFinite(window) && window > 0 ? window : STUDIO_CLAUDE_AUTO_COMPACT_WINDOW
  return Math.round(base * CLAUDE_STUDIO_COMPACT_SHARE)
}

/** Runs `/compact` on the session in its own CLI process: the record gets the summary, no chat turn. */
export async function runClaudeCompactCommand(
  binding: NativeSessionBinding,
  resolvers: ClaudeEnvironmentResolvers
): Promise<boolean> {
  if (binding.agent !== 'claude' || !binding.cwd) {
    return false
  }
  const prepared = await prepareClaudeNativeTurn({
    binding,
    text: '/compact',
    initialTurn: false,
    hasLaunchOverride: false,
    ...resolvers
  })
  if (!prepared) {
    return false
  }
  const result = await runProcess({
    program: resolveNativeCliCommand('claude'),
    args: prepared.args,
    cwd: binding.cwd,
    env: prepared.env,
    timeoutMs: COMPACT_TIMEOUT_MS,
    maxOutputBytes: 64 * 1024
  })
  return result.code === 0
}

export type ClaudeSessionCompactionDependencies = {
  resolvers: () => ClaudeEnvironmentResolvers
  size?: (binding: NativeSessionBinding) => Promise<ClaudeSessionSize | null>
  run?: (binding: NativeSessionBinding, resolvers: ClaudeEnvironmentResolvers) => Promise<boolean>
  /** The model the session last ran on, so the summary call reads the same prompt cache. */
  prepare?: (binding: NativeSessionBinding) => Promise<NativeSessionBinding>
  now?: () => number
  /** When Studio last moved Claude to another account, whose prompt cache a session does not share. */
  accountSwitchedAt?: () => number | null
  /** Keeps pending idle compactions across a Studio restart. */
  store?: Pick<ClaudeIdleCompactionStore, 'load' | 'save'>
}

/**
 * Every Studio-launched Claude turn (private chat, Room, direct message, workflow task) passes
 * through one adapter, so compaction lives here: a turn waits for a running compaction, a large
 * session left idle is compacted in the background before its cache expires, and a turn on a large
 * session whose cache has already expired (Studio was closed, the Mac slept, Studio moved Claude
 * to another account) compacts first. A
 * compacted session stays well below the threshold, so one that is never used again is compacted
 * once at most.
 */
export class ClaudeSessionCompactions {
  private readonly running = new Map<string, Promise<boolean>>()
  private readonly idleTimers = new Map<
    string,
    { timer: NodeJS.Timeout; binding: NativeSessionBinding }
  >()

  constructor(private readonly deps: ClaudeSessionCompactionDependencies) {}

  /** After a turn: compacts the session once it has been idle long enough, unless a turn holds it then. */
  scheduleIdle(
    binding: NativeSessionBinding,
    busy: () => boolean,
    delayMs = CLAUDE_IDLE_COMPACT_AFTER_MS
  ): void {
    this.clearIdle(binding.sessionId)
    const timer = setTimeout(() => {
      this.idleTimers.delete(binding.sessionId)
      void this.compactIdle(binding, busy).finally(() => this.persistIdle())
    }, delayMs)
    timer.unref?.()
    this.idleTimers.set(binding.sessionId, { timer, binding })
    this.persistIdle()
  }

  cancelIdle(sessionId: string): void {
    this.clearIdle(sessionId)
    this.persistIdle()
  }

  /**
   * At startup: re-arms the waits the previous Studio process left pending, after a short delay so
   * startup stays light. Each check waits out the rest of the idle time itself; one whose cache has
   * expired is dropped.
   */
  restoreIdle(busy: (sessionId: string) => boolean, delayMs = IDLE_RESTORE_DELAY_MS): true {
    const timer = setTimeout(() => {
      for (const binding of this.deps.store?.load() ?? []) {
        if (!this.idleTimers.has(binding.sessionId)) {
          this.scheduleIdle(binding, () => busy(binding.sessionId), 0)
        }
      }
    }, delayMs)
    timer.unref?.()
    return true
  }

  private clearIdle(sessionId: string): void {
    clearTimeout(this.idleTimers.get(sessionId)?.timer)
    this.idleTimers.delete(sessionId)
  }

  private persistIdle(): void {
    this.deps.store?.save([...this.idleTimers.values()].map(({ binding }) => binding))
  }

  private async compactIdle(binding: NativeSessionBinding, busy: () => boolean): Promise<void> {
    try {
      const size = await this.size(binding)
      const idle = (this.deps.now?.() ?? Date.now()) - (size?.lastWriteAt ?? 0)
      // A switch has already lost the cache: the next turn compacts first if the session is used again.
      if (!size || size.tokens < this.threshold(binding) || this.switchedSince(size)) {
        return
      }
      if (idle < CLAUDE_IDLE_COMPACT_AFTER_MS) {
        // Written since the timer was set (another process or a compaction): wait out the rest.
        this.scheduleIdle(binding, busy, CLAUDE_IDLE_COMPACT_AFTER_MS - idle)
      } else if (idle < CLAUDE_PROMPT_CACHE_LIFETIME_MS && !busy()) {
        // Same tick as the busy check: a turn starting later sees this compaction and waits for it.
        await this.compact(binding)
      }
    } catch {
      // The next turn still compacts before it runs if this one could not.
    }
  }

  isRunning(sessionId: string): boolean {
    return this.running.has(sessionId)
  }

  /** The running compaction a turn must wait for; undefined keeps a turn's start synchronous. */
  pending(sessionId: string): Promise<boolean> | undefined {
    return this.running.get(sessionId)
  }

  threshold(binding: NativeSessionBinding): number {
    return claudeStudioCompactThreshold(
      nativeCliEnvironment('claude', binding, this.deps.resolvers())
    )
  }

  size(binding: NativeSessionBinding): Promise<ClaudeSessionSize | null> {
    return (this.deps.size ?? ((b) => readClaudeSessionSize(b.sessionId, b.transcriptPath)))(
      binding
    )
  }

  /** Before a turn: compacts a large session whose prompt cache has expired. Never blocks the turn on failure. */
  async beforeTurn(
    binding: NativeSessionBinding,
    text: string,
    onCompact?: () => void
  ): Promise<void> {
    if (binding.agent !== 'claude' || isClaudeCompactCommand(text)) {
      return
    }
    try {
      const size = await this.size(binding)
      const now = this.deps.now?.() ?? Date.now()
      if (
        size &&
        (now - size.lastWriteAt >= CLAUDE_PROMPT_CACHE_LIFETIME_MS || this.switchedSince(size)) &&
        size.tokens >= this.threshold(binding)
      ) {
        onCompact?.()
        await this.compact(binding)
      }
    } catch {
      // A failed compaction leaves the session as it was; the turn still runs.
    }
  }

  /** The session was last written on an account Studio has since left, so its cache is cold. */
  private switchedSince(size: ClaudeSessionSize): boolean {
    const switchedAt = (this.deps.accountSwitchedAt ?? lastClaudeAccountSwitchAt)()
    return switchedAt !== null && switchedAt > size.lastWriteAt
  }

  /** Compacts now; the caller has checked that no turn holds the session. */
  compact(binding: NativeSessionBinding): Promise<boolean> {
    const existing = this.running.get(binding.sessionId)
    if (existing) {
      return existing
    }
    const prepare = this.deps.prepare ?? ((b: NativeSessionBinding) => Promise.resolve(b))
    const run = prepare(binding)
      .then((prepared) =>
        (this.deps.run ?? runClaudeCompactCommand)(prepared, this.deps.resolvers())
      )
      .catch(() => false)
      .finally(() => this.running.delete(binding.sessionId))
    this.running.set(binding.sessionId, run)
    return run
  }
}
