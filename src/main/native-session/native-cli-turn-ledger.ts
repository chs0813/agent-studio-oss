import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

type Entry = {
  cwd: string | null
  agentInstanceId: string | null
  /** Child processes of this session that were started and have not been seen closing. */
  open: { pid: number; turnIds: string[] }[]
  updatedAt: number
}

const KEEP_SESSIONS = 500

/**
 * Claude turn processes, kept across a Studio restart (2026-11-09 backlog review).
 *
 * In-process evidence of a turn's exit is lost when Studio stops, so every Room turn that was
 * running at shutdown used to come back as `unverifiable` and needed the user to approve
 * "放弃无法核实的原回合". This ledger lets the next Studio process prove the narrow case where
 * that is safe: every child process the previous run started for the session is gone.
 * A live, reused or unknown pid stays `unverifiable`, and so does Windows, where the recorded pid
 * can be a launcher shim rather than the Claude process itself.
 */
export class NativeCliTurnLedger {
  constructor(
    private readonly file: () => string | undefined,
    private readonly isRunning: (pid: number) => boolean = processIsRunning,
    private readonly platform: NodeJS.Platform = process.platform
  ) {}

  started(binding: NativeSessionBinding, pid: number | undefined, turnId: string): void {
    this.update((entries) => {
      const entry = entries[binding.sessionId] ?? {
        cwd: binding.cwd ?? null,
        agentInstanceId: binding.agentInstanceId ?? null,
        open: [],
        updatedAt: 0
      }
      entry.cwd = binding.cwd ?? null
      entry.agentInstanceId = binding.agentInstanceId ?? null
      entry.open = [
        ...entry.open,
        // A child without a pid cannot be checked later; -1 keeps the session unverifiable.
        { pid: pid ?? -1, turnIds: [turnId] }
      ]
      entry.updatedAt = Date.now()
      entries[binding.sessionId] = entry
    })
  }

  closed(sessionId: string, pid: number | undefined): void {
    this.update((entries) => {
      const entry = entries[sessionId]
      if (entry) {
        entry.open = entry.open.filter((child) => child.pid !== (pid ?? -1))
        entry.updatedAt = Date.now()
      }
    })
  }

  /** Only for a session this process has not run: `exited` when no recorded child survives. */
  previousRunState(binding: NativeSessionBinding): 'exited' | 'unverifiable' {
    if (this.platform === 'win32') {
      return 'unverifiable'
    }
    const entry = this.read()[binding.sessionId]
    if (
      !entry ||
      entry.cwd !== (binding.cwd ?? null) ||
      entry.agentInstanceId !== (binding.agentInstanceId ?? null)
    ) {
      return 'unverifiable'
    }
    return entry.open.every((child) => child.pid > 0 && !this.isRunning(child.pid))
      ? 'exited'
      : 'unverifiable'
  }

  private read(): Record<string, Entry> {
    const path = this.file()
    if (!path) {
      return {}
    }
    try {
      const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? Object.fromEntries(
            Object.entries(parsed).filter((pair): pair is [string, Entry] => isEntry(pair[1]))
          )
        : {}
    } catch {
      return {}
    }
  }

  private update(change: (entries: Record<string, Entry>) => void): void {
    const path = this.file()
    if (!path) {
      return
    }
    try {
      const entries = this.read()
      change(entries)
      const kept = Object.entries(entries)
        .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
        .slice(0, KEEP_SESSIONS)
      mkdirSync(dirname(path), { recursive: true })
      const temp = `${path}.${process.pid}.tmp`
      writeFileSync(temp, JSON.stringify(Object.fromEntries(kept)))
      renameSync(temp, path)
    } catch {
      // Losing a record only leaves a later recovery unverifiable, which is the old behavior.
    }
  }
}

function isEntry(value: unknown): value is Entry {
  return (
    !!value &&
    typeof value === 'object' &&
    'open' in value &&
    Array.isArray(value.open) &&
    value.open.every(
      (child: unknown) =>
        !!child && typeof child === 'object' && 'pid' in child && typeof child.pid === 'number'
    ) &&
    'updatedAt' in value &&
    typeof value.updatedAt === 'number'
  )
}

function processIsRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: the pid exists but belongs to someone else, so it may still be running.
    return !(error instanceof Error && 'code' in error && error.code === 'ESRCH')
  }
}
