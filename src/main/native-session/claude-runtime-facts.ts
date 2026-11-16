import type {
  NativeSessionModelExecutionEvidence,
  NativeSessionRuntimeFacts
} from '../../shared/native-session-runtime-facts'
import { asRecord } from '../ai-vault/session-scanner-values'
import { providerSessionId, type CliFrame } from './native-cli-session-support'

function boundedText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const text = value.trim()
  return text && text.length <= max ? text : null
}

/** A main assistant message with provider usage is evidence; an init selection or child Agent is not. */
function claudeModelExecutionEvidence(
  value: unknown,
  observedAt: string
): NativeSessionModelExecutionEvidence | null {
  const frame = asRecord(value)
  if (frame?.type !== 'assistant' || frame.parent_tool_use_id != null) {
    return null
  }
  const message = asRecord(frame.message)
  const usage = asRecord(message?.usage)
  const model = boundedText(message?.model, 200)
  const messageId = boundedText(message?.id, 512)
  if (!model || !messageId || message?.role !== 'assistant' || !usage) {
    return null
  }
  const measured = [
    usage.input_tokens,
    usage.output_tokens,
    usage.cache_read_input_tokens,
    usage.cache_creation_input_tokens
  ].some((tokens) => typeof tokens === 'number' && Number.isFinite(tokens) && tokens > 0)
  return measured ? { id: model, source: 'assistant-message', messageId, observedAt } : null
}

export function readClaudeRuntimeFacts(
  frame: CliFrame,
  previous?: NativeSessionRuntimeFacts
): NativeSessionRuntimeFacts | null {
  const sessionId = providerSessionId(frame)
  if (!sessionId) {
    return null
  }
  if (frame.type === 'system' && frame.subtype === 'init') {
    const cwd = boundedText(frame.cwd, 4096)
    return {
      sessionId,
      source: 'system/init',
      observedAt: new Date().toISOString(),
      model: typeof frame.model === 'string' ? frame.model.trim() || null : null,
      modelProvider: null,
      ...(cwd ? { cwd } : {}),
      approvalPolicy:
        typeof frame.permissionMode === 'string' ? frame.permissionMode.trim() || null : null,
      sandbox: null
    }
  }
  if (frame.type !== 'assistant' || previous?.sessionId !== sessionId) {
    return null
  }
  const model = claudeModelExecutionEvidence(frame, new Date().toISOString())
  return model ? { ...previous, lastExecutionModel: model } : null
}

/** The original active owner calls this; an init report never erases the last measured execution. */
export function recordClaudeRuntimeFacts(
  factsBySession: Map<string, NativeSessionRuntimeFacts>,
  sessionId: string,
  facts: NativeSessionRuntimeFacts
): void {
  if (facts.sessionId !== sessionId) {
    return
  }
  const previous = factsBySession.get(sessionId)
  const lastExecutionModel = facts.lastExecutionModel ?? previous?.lastExecutionModel
  factsBySession.set(sessionId, { ...facts, ...(lastExecutionModel ? { lastExecutionModel } : {}) })
}
