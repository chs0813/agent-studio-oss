import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

const BindingSchema = z.object({
  agent: z.literal('claude'),
  sessionId: z.string().min(1),
  managedAgentId: z.string().nullish(),
  agentInstanceId: z.string().nullish(),
  model: z.string().nullish(),
  effort: z.string().nullish(),
  cwd: z.string().nullish(),
  transcriptPath: z.string().nullish()
})
const FileSchema = z.object({ sessions: z.array(BindingSchema) })

/**
 * Claude sessions waiting for an idle compaction, kept across a Studio restart (2026-11-13).
 * The wait is an in-memory timer, so installing or restarting Studio dropped every pending one
 * while the provider's prompt cache stayed warm; the next Studio process re-arms them from here.
 */
export class ClaudeIdleCompactionStore {
  constructor(private readonly file: () => string | undefined) {}

  load(): NativeSessionBinding[] {
    const path = this.file()
    if (!path) {
      return []
    }
    try {
      const parsed = FileSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')))
      return parsed.success ? parsed.data.sessions : []
    } catch {
      return []
    }
  }

  save(bindings: Iterable<NativeSessionBinding>): void {
    const path = this.file()
    if (!path) {
      return
    }
    // Only the fields the schema keeps: a binding carries nothing secret, but stays small.
    const sessions = [...bindings].flatMap((binding) => {
      const parsed = BindingSchema.safeParse(binding)
      return parsed.success ? [parsed.data] : []
    })
    try {
      mkdirSync(dirname(path), { recursive: true })
      const temp = `${path}.${process.pid}.tmp`
      writeFileSync(temp, `${JSON.stringify({ sessions })}\n`, { mode: 0o600 })
      renameSync(temp, path)
    } catch {
      // Losing this file only means a restart drops the pending waits, as before.
    }
  }
}
