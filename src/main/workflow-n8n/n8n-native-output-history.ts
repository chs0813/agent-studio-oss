import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { readNativeChatTranscriptCached } from '../native-chat/transcript-read-cache'
import type { NativeChatMessage } from '../../shared/native-chat-types'

/**
 * Hermes gateway uses its lazy transport receipt review; no prompt is submitted or continued.
 * Hermes over ACP owns exact session turns (`hermes-acp:` ids) with no receipt store, so its
 * final is read from the session history like the native queue final reader does.
 */
export async function readN8nNativeOutputHistory(
  binding: NativeSessionBinding,
  adapters: ReadonlyMap<string, NativeSessionAdapter>,
  turn?: { turnId: string; text: string; finalMessageId?: string }
) {
  const adapter = adapters.get(binding.agent)
  if (!adapter) {
    throw new Error('n8n_native_output_adapter_unavailable')
  }
  if (binding.agent === 'hermes' && turn && !adapter.exactSessionTurn) {
    const proof = turn.finalMessageId
      ? await adapter.verifyDurableTurn?.(binding, turn.turnId, turn.text, turn.finalMessageId)
      : await adapter.verifyDurableTurn?.(binding, turn.turnId, turn.text)
    if (!proof?.messageId) {
      throw new Error('n8n_native_output_message_unverifiable')
    }
    const messages: NativeChatMessage[] = [
      {
        id: proof.messageId,
        role: 'assistant',
        blocks: [{ type: 'text', text: proof.reply }],
        source: 'hook',
        timestamp: null,
        turnId: turn.turnId,
        phase: 'final_answer'
      }
    ]
    return { messages, artifactRefs: [] }
  }
  if (adapter.readHistory) {
    const messages = await adapter.readHistory(binding, 300)
    if (!messages) {
      throw new Error('n8n_native_output_history_unavailable')
    }
    return { messages, artifactRefs: [] }
  }
  if (binding.agent === 'hermes' || binding.agent === 'openclaw') {
    throw new Error('n8n_native_output_history_unavailable')
  }
  const transcript = await readNativeChatTranscriptCached(
    binding.agent,
    binding.sessionId,
    binding.transcriptPath ?? undefined
  )
  if ('error' in transcript) {
    throw new Error('n8n_native_output_history_unavailable')
  }
  return { messages: transcript.messages, artifactRefs: [] }
}
