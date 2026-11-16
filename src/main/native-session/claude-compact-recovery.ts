import { z } from 'zod'
import type {
  NativeSessionBinding,
  NativeSessionCommandReceiptRequest,
  NativeSessionDurableTurnReceipt
} from '../../shared/native-session-adapter-types'
import { resolveSessionFilePath } from '../native-chat/session-file-resolver'
import { isClaudeCompactCommand, isClaudeCompactOutput } from './claude-compact-command'
import { readTranscriptTail } from './transcript-tail'

const entrySchema = z.object({
  type: z.string(),
  sessionId: z.string(),
  timestamp: z.string(),
  uuid: z.string().optional(),
  parentUuid: z.string().nullish(),
  subtype: z.string().optional(),
  message: z.object({ content: z.string() }).optional()
})

/** Compact rewrites file order; timestamp bounds and the command's parent link carry proof. */
export async function verifyClaudeCompactCommand(
  binding: NativeSessionBinding,
  request: NativeSessionCommandReceiptRequest
): Promise<NativeSessionDurableTurnReceipt | null> {
  if (binding.agent !== 'claude' || !isClaudeCompactCommand(request.text)) {
    return null
  }
  const start = Date.parse(request.startedAt)
  const end = Date.parse(request.completedAt)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return null
  }
  const path = await resolveSessionFilePath(
    'claude',
    binding.sessionId,
    binding.transcriptPath ? { transcriptPath: binding.transcriptPath } : {}
  )
  if (!path) {
    return null
  }
  try {
    // Long sessions exceed the tail limit; the command, boundary and output are written within
    // the turn's time bounds near the end, so the tail covers them.
    const { lines } = await readTranscriptTail(path, () => false)
    const entries = lines.flatMap((line) => {
      try {
        const parsed = entrySchema.safeParse(JSON.parse(line))
        if (!parsed.success || parsed.data.sessionId !== binding.sessionId) {
          return []
        }
        const at = Date.parse(parsed.data.timestamp)
        return at >= start && at <= end ? [{ ...parsed.data, at }] : []
      } catch {
        return []
      }
    })
    const args = request.text.trim().slice('/compact'.length).trim()
    const commands = entries.filter((entry) => {
      const content = entry.message?.content ?? ''
      return (
        entry.type === 'user' &&
        entry.uuid &&
        /<command-name>\/compact<\/command-name>/u.test(content) &&
        (/<command-args>([\s\S]*?)<\/command-args>/u.exec(content)?.[1] ?? '').trim() === args
      )
    })
    if (commands.length !== 1) {
      return null
    }
    const command = commands[0]
    const outputs = entries.filter(
      (entry) =>
        entry.type === 'user' &&
        entry.uuid &&
        entry.parentUuid === command.uuid &&
        entry.at >= command.at &&
        isClaudeCompactOutput(entry.message?.content)
    )
    const output = outputs.length === 1 ? outputs[0] : undefined
    return output &&
      entries.some(
        (entry) =>
          entry.type === 'system' &&
          entry.subtype === 'compact_boundary' &&
          entry.at >= command.at &&
          entry.at <= output.at
      )
      ? { reply: 'Compacted', messageId: output.uuid }
      : null
  } catch {
    return null
  }
}
