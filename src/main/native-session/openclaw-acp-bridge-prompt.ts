import { AcpRequestError } from './acp-json-rpc-connection'
import { randomUUID } from 'node:crypto'
import { acpPromptRefusalReason } from './acp-prompt-refusal'
import type {
  NativeSessionBinding,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import type { OpenClawAcpEventState } from './openclaw-acp-event-state'
import { compileAcpPromptBlocks } from './native-session-attachment-codec'

type OpenClawAcpPromptStopReason =
  | 'end_turn'
  | 'max_tokens'
  | 'max_turn_requests'
  | 'refusal'
  | 'cancelled'

export type OpenClawAcpPromptResult = {
  turnId: string
  providerTurnId: string | null
  aborted: boolean
}

type PromptHost = {
  binding: NativeSessionBinding
  eventState: OpenClawAcpEventState
  resume: () => Promise<unknown>
  request: (method: string, params: Record<string, unknown>) => Promise<unknown>
  liveSessionId: () => string
  isQuarantined: () => boolean
  quarantine: () => void
  isPromptInFlight: () => boolean
  setPromptInFlight: (value: boolean) => void
}

function promptStopReason(result: unknown): OpenClawAcpPromptStopReason | null {
  if (!result || typeof result !== 'object') {
    return null
  }
  const value = (result as { stopReason?: unknown }).stopReason
  return value === 'end_turn' ||
    value === 'max_tokens' ||
    value === 'max_turn_requests' ||
    value === 'refusal' ||
    value === 'cancelled'
    ? value
    : null
}

function isSuccessfulPromptStopReason(
  reason: OpenClawAcpPromptStopReason | null
): reason is Exclude<OpenClawAcpPromptStopReason, 'cancelled'> {
  return reason !== null && reason !== 'cancelled'
}

export async function runOpenClawAcpPrompt(
  host: PromptHost,
  text: string,
  options?: NativeSessionSendOptions
): Promise<OpenClawAcpPromptResult> {
  if (host.isQuarantined()) {
    throw new Error('openclaw_session_quarantined')
  }
  if (host.isPromptInFlight() || host.eventState.getStudioPrompt()) {
    throw new Error('OpenClaw session is already processing a turn')
  }
  host.setPromptInFlight(true)
  let active: ReturnType<OpenClawAcpEventState['startPrompt']> | null = null
  let promptSubmitted = false
  try {
    await host.resume()
    if (host.isQuarantined()) {
      throw new Error('openclaw_session_quarantined')
    }
    if (host.eventState.getStudioPrompt()) {
      throw new Error('OpenClaw session is already processing a turn')
    }
    options?.beforeSend()
    const turnId = `openclaw-turn:${host.binding.sessionId}:${randomUUID()}`
    active = host.eventState.startPrompt(host.binding, turnId, text)
    promptSubmitted = true
    const result = await host.request('session/prompt', {
      sessionId: host.liveSessionId(),
      prompt: await compileAcpPromptBlocks(text, options?.attachments)
    })
    const stopReason = promptStopReason(result)
    if (stopReason === 'cancelled') {
      active.aborted = true
      host.eventState.finishPrompt(active, 'openclaw_turn_interrupted')
      return promptResult(host.eventState, active, true)
    }
    const refusal = acpPromptRefusalReason(result)
    if (refusal && !active.aborted) {
      host.eventState.finishPrompt(active, refusal, true)
      throw new AcpRequestError(refusal)
    }
    if (!isSuccessfulPromptStopReason(stopReason)) {
      host.quarantine()
      host.eventState.finishPrompt(active, 'openclaw_turn_unconfirmed')
      throw new Error('openclaw_turn_unconfirmed')
    }
    if (!active.aborted) {
      host.eventState.finishPrompt(active)
    }
    return promptResult(host.eventState, active, active.aborted)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (active?.aborted) {
      // `session/cancel` has already published the interrupted lifecycle.
      return promptResult(host.eventState, active, true)
    }
    if (promptSubmitted) {
      // A rejected or timed-out prompt may still execute in the Gateway. No
      // later prompt may absorb delayed updates from this run-id-less session.
      host.quarantine()
    }
    if (active && host.eventState.getActivePrompt() === active) {
      host.eventState.finishPrompt(active, message)
    }
    throw error
  } finally {
    host.setPromptInFlight(false)
  }
}

function promptResult(
  eventState: OpenClawAcpEventState,
  active: ReturnType<OpenClawAcpEventState['startPrompt']>,
  aborted: boolean
): OpenClawAcpPromptResult {
  return {
    turnId: active.turnId,
    providerTurnId: eventState.getProviderTurnId(active),
    aborted
  }
}
