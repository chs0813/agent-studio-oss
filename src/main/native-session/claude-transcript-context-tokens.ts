import { stat } from 'node:fs/promises'
import { z } from 'zod'
import { resolveSessionFilePath } from '../native-chat/session-file-resolver'
import { readTranscriptTail } from './transcript-tail'

const assistantUsage = z.object({
  type: z.literal('assistant'),
  message: z.object({
    usage: z.object({
      input_tokens: z.number().default(0),
      cache_read_input_tokens: z.number().default(0),
      cache_creation_input_tokens: z.number().default(0)
    })
  })
})

const compactBoundary = z.object({
  type: z.literal('system'),
  subtype: z.literal('compact_boundary'),
  compactMetadata: z.object({ postTokens: z.number().optional() }).optional()
})

/** The output line a /compact leaves when the session is too short to summarize. */
const NOTHING_TO_COMPACT = 'Not enough messages to compact'

/**
 * Tokens in the context now. Usually the last model call's reads and writes, but a compaction
 * runs no model call: the last call then still shows the size from before it, which would make
 * a session that was just compacted look big again.
 */
export function lastContextTokens(lines: readonly string[]): number | null {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]
    if (line?.includes(NOTHING_TO_COMPACT)) {
      return 0
    }
    if (line?.includes('"compact_boundary"')) {
      try {
        const boundary = compactBoundary.safeParse(JSON.parse(line))
        if (boundary.success) {
          return boundary.data.compactMetadata?.postTokens ?? 0
        }
      } catch {
        // Not a JSON line: keep looking.
      }
      continue
    }
    if (!line?.includes('"usage"')) {
      continue
    }
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      continue
    }
    const parsed = assistantUsage.safeParse(value)
    if (parsed.success) {
      const usage = parsed.data.message.usage
      return usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens
    }
  }
  return null
}

/** Context size now and when the session record was last written, by any Studio path or terminal. */
export type ClaudeSessionSize = { tokens: number; lastWriteAt: number }

export async function readClaudeSessionSize(
  sessionId: string,
  transcriptPath?: string | null
): Promise<ClaudeSessionSize | null> {
  try {
    const path = await resolveSessionFilePath(
      'claude',
      sessionId,
      transcriptPath ? { transcriptPath } : {}
    )
    if (!path) {
      return null
    }
    const { mtimeMs } = await stat(path)
    const { lines } = await readTranscriptTail(path, (found) => lastContextTokens(found) !== null)
    const tokens = lastContextTokens(lines)
    return tokens === null ? null : { tokens, lastWriteAt: mtimeMs }
  } catch {
    return null
  }
}
