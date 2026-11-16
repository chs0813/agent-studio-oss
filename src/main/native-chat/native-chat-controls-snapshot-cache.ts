import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionControlsSnapshot } from '../../shared/native-session-controls'
import { readOnlyNativeSessionControls } from '../../shared/native-session-controls'

const MAX_ENTRIES = 200
const WRITE_DELAY_MS = 1000

type ControlsLoader = (
  binding: NativeSessionBinding
) => Promise<NativeSessionControlsSnapshot | null>

function cacheKey(binding: NativeSessionBinding): string {
  return [binding.agent, binding.agentInstanceId ?? '', binding.sessionId].join('\0')
}

/** Approvals and the provider's model report are live evidence; a remembered
 *  snapshot may only describe which options exist and their last values. */
function rememberedView(snapshot: NativeSessionControlsSnapshot): NativeSessionControlsSnapshot {
  return { options: snapshot.options, commands: snapshot.commands, approvals: [] }
}

function sameControls(a: NativeSessionControlsSnapshot, b: NativeSessionControlsSnapshot): boolean {
  return JSON.stringify(rememberedView(a)) === JSON.stringify(rememberedView(b))
}

/**
 * Serves the last known controls for a session while the provider is asked again.
 *
 * Why: the first controls read in an app run has to start the provider (list
 * Claude models, start the Codex app-server, open Grok ACP or the Hermes gateway),
 * which kept every chat's pickers blank for one to two seconds. The fresh read
 * still runs on every request and replaces the remembered one through the
 * controls-changed event when it differs.
 */
export class NativeChatControlsSnapshotCache {
  private entries: Map<string, NativeSessionControlsSnapshot> | null = null
  private readonly inFlight = new Map<string, Promise<NativeSessionControlsSnapshot | null>>()
  private writeTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly filePath: () => string,
    private readonly notifyChanged: (binding: NativeSessionBinding) => void
  ) {}

  async read(
    binding: NativeSessionBinding,
    load: ControlsLoader,
    busy = false
  ): Promise<NativeSessionControlsSnapshot | null> {
    const key = cacheKey(binding)
    const remembered = this.load().get(key)
    const fresh = this.refresh(key, binding, load, busy)
    if (remembered) {
      void fresh.then(
        (snapshot) => {
          const cached = this.load().get(key)
          if (!snapshot || (cached && !sameControls(cached, remembered))) {
            this.notifyChanged(binding)
          }
        },
        () => {
          // Why: forget the stale view so the renderer's re-read surfaces the error.
          this.load().delete(key)
          this.scheduleWrite()
          this.notifyChanged(binding)
        }
      )
    }
    if (busy) {
      return fresh.then((snapshot) => (snapshot ? readOnlyNativeSessionControls(snapshot) : null))
    }
    return remembered ? rememberedView(remembered) : fresh
  }

  /** Records a snapshot produced outside `read`, e.g. after the user sets an option. */
  remember(binding: NativeSessionBinding, snapshot: NativeSessionControlsSnapshot | null): void {
    if (snapshot) {
      this.store(cacheKey(binding), snapshot)
    }
  }

  private refresh(
    key: string,
    binding: NativeSessionBinding,
    load: ControlsLoader,
    busy: boolean
  ): Promise<NativeSessionControlsSnapshot | null> {
    const pending = this.inFlight.get(key)
    if (pending) {
      return pending
    }
    const next = load(binding)
      .then(
        (snapshot) => {
          if (snapshot && !busy) {
            this.store(key, snapshot)
          }
          return snapshot
        },
        (error: unknown) => {
          if (!(error instanceof Error) || error.message !== 'native_session_busy') {
            throw error
          }
          const remembered = this.load().get(key)
          if (!remembered) {
            return null
          }
          return readOnlyNativeSessionControls(rememberedView(remembered))
        }
      )
      .finally(() => {
        this.inFlight.delete(key)
      })
    this.inFlight.set(key, next)
    return next
  }

  private store(key: string, snapshot: NativeSessionControlsSnapshot): void {
    const entries = this.load()
    entries.delete(key)
    entries.set(key, rememberedView(snapshot))
    while (entries.size > MAX_ENTRIES) {
      const oldest = entries.keys().next().value
      if (oldest === undefined) {
        break
      }
      entries.delete(oldest)
    }
    this.scheduleWrite()
  }

  private load(): Map<string, NativeSessionControlsSnapshot> {
    if (this.entries) {
      return this.entries
    }
    this.entries = new Map()
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.filePath(), 'utf8'))
      if (Array.isArray(parsed)) {
        for (const row of parsed) {
          if (Array.isArray(row) && typeof row[0] === 'string' && isSnapshot(row[1])) {
            this.entries.set(row[0], row[1])
          }
        }
      }
    } catch {
      // A missing or corrupt cache only costs the first read its head start.
    }
    return this.entries
  }

  private scheduleWrite(): void {
    if (this.writeTimer) {
      return
    }
    this.writeTimer = setTimeout(() => {
      this.writeTimer = null
      this.flush()
    }, WRITE_DELAY_MS)
    this.writeTimer.unref?.()
  }

  flush(): void {
    if (!this.entries) {
      return
    }
    try {
      const path = this.filePath()
      mkdirSync(dirname(path), { recursive: true })
      const temp = `${path}.tmp`
      writeFileSync(temp, JSON.stringify([...this.entries]))
      renameSync(temp, path)
    } catch {
      // Best effort: the cache is an accelerator, never a source of truth.
    }
  }
}

function isSnapshot(value: unknown): value is NativeSessionControlsSnapshot {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const record: Record<string, unknown> = { ...value }
  return Array.isArray(record.options) && Array.isArray(record.commands)
}
