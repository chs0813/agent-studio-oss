import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import type { SessionOptionValue } from '../../shared/native-chat-session-options'

/** The session choices Studio puts back after an ACP process restart. */
export type AcpSessionSelection = { model?: string; effort?: string; mode?: string }

/** Session control ids, per system, and the lane each is kept under. */
const LANES = {
  model: 'model',
  thought_level: 'effort',
  effort: 'effort',
  acpMode: 'mode',
  permissionMode: 'mode'
} as const
const MAX_SESSIONS = 1000

const entrySchema = z.object({
  model: z.string().min(1).optional(),
  effort: z.string().min(1).optional(),
  mode: z.string().min(1).optional(),
  at: z.number()
})
const fileSchema = z.record(z.string(), entrySchema)
type Entries = z.infer<typeof fileSchema>

function isLane(id: string): id is keyof typeof LANES {
  return Object.hasOwn(LANES, id)
}

/**
 * Why: Antigravity's ACP server forgets a session's model and permission mode (Turbo included)
 * when its process restarts, and Studio (also for Grok's per-process permission and effort) held
 * them only in memory; after every Studio
 * restart the session came back on the server's defaults. The last model, thinking level and
 * mode set on each session are kept here and set again when the session is loaded.
 */
export class AcpSessionSelectionMemory {
  private entries: Entries | null = null

  /** The file path is resolved on first use, after Electron knows its userData folder. */
  constructor(private readonly path: () => string) {}

  read(agent: string, sessionId: string): AcpSessionSelection | undefined {
    const entry = this.load()[`${agent}\0${sessionId}`]
    if (!entry) {
      return undefined
    }
    const { at: _at, ...selection } = entry
    return selection
  }

  remember(agent: string, sessionId: string, id: string, value: SessionOptionValue): void {
    if (!sessionId || !isLane(id) || typeof value !== 'string' || !value.trim()) {
      return
    }
    const entries = this.load()
    const key = `${agent}\0${sessionId}`
    entries[key] = { ...entries[key], [LANES[id]]: value, at: Date.now() }
    const keys = Object.keys(entries)
    if (keys.length > MAX_SESSIONS) {
      keys
        .sort((a, b) => (entries[a]?.at ?? 0) - (entries[b]?.at ?? 0))
        .slice(0, keys.length - MAX_SESSIONS)
        .forEach((stale) => delete entries[stale])
    }
    try {
      const file = this.path()
      mkdirSync(dirname(file), { recursive: true })
      const temporary = `${file}.${process.pid}.tmp`
      writeFileSync(temporary, JSON.stringify(entries))
      renameSync(temporary, file)
    } catch (error) {
      console.warn('[acp] session selection was not saved', error)
    }
  }

  private load(): Entries {
    if (this.entries) {
      return this.entries
    }
    try {
      const parsed = fileSchema.safeParse(JSON.parse(readFileSync(this.path(), 'utf8')))
      this.entries = parsed.success ? parsed.data : {}
    } catch {
      this.entries = {}
    }
    return this.entries
  }
}
