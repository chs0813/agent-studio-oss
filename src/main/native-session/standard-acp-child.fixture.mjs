// A minimal standard ACP agent (shaped like `hermes acp`) for adapter tests. Every request
// is appended to the JSON-lines file named by STANDARD_ACP_LOG.
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

let sessionId = null
let heldPromptId = null
let mode = 'default'
const log = (frame) => appendFileSync(process.env.STANDARD_ACP_LOG, `${JSON.stringify(frame)}\n`)
const write = (frame) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...frame })}\n`)
const update = (sessionUpdate, extra) =>
  write({ method: 'session/update', params: { sessionId, update: { sessionUpdate, ...extra } } })
const modes = () => ({
  currentModeId: mode,
  availableModes: [
    { id: 'default', name: 'Default', description: 'Ask before edits.' },
    { id: 'accept_edits', name: 'Accept Edits', description: 'Auto-allow workspace edits.' }
  ]
})

createInterface({ input: process.stdin }).on('line', (line) => {
  const frame = JSON.parse(line)
  if (frame.method) {
    log({ method: frame.method, params: frame.params })
  }
  switch (frame.method) {
    case 'initialize':
      write({
        id: frame.id,
        result: { protocolVersion: 1, agentCapabilities: { loadSession: true } }
      })
      break
    case 'session/new':
      sessionId = 'local-new-1'
      write({ id: frame.id, result: { sessionId, modes: modes() } })
      break
    case 'session/load':
      sessionId = frame.params.sessionId
      update('user_message_chunk', { content: { type: 'text', text: 'earlier question' } })
      update('agent_message_chunk', { content: { type: 'text', text: 'earlier answer' } })
      write({
        id: frame.id,
        result: {
          modes: modes(),
          models: {
            currentModelId: 'gateway-auto',
            availableModels: [{ modelId: 'gateway-auto', name: 'Gateway Auto' }]
          }
        }
      })
      break
    case 'session/set_model':
      write({ id: frame.id, result: {} })
      break
    case 'session/set_mode':
      mode = frame.params.modeId
      write({ id: frame.id, result: {} })
      break
    case 'fixture/finish_prompt':
      if (heldPromptId) {
        update('agent_message_chunk', { content: { type: 'text', text: 'late exact answer' } })
        write({ id: heldPromptId, result: { stopReason: 'end_turn' } })
        heldPromptId = null
      }
      break
    case 'session/prompt':
      if (
        sessionId === 'target-session' &&
        frame.params.prompt?.[0]?.text?.includes('fixture-long-prompt')
      ) {
        heldPromptId = frame.id
        break
      }
      if (frame.params.prompt?.[0]?.text?.includes('lost-model')) {
        // Shaped like Antigravity after its model list refresh dropped the session's model.
        write({
          id: frame.id,
          error: {
            code: -32603,
            message: 'failed to construct executor: unknown model key M525: model not found'
          }
        })
        break
      }
      if (frame.params.prompt?.[0]?.text?.includes('signed-out')) {
        // Shaped like Antigravity when its sign-in expires mid-turn: the error is the last
        // assistant text and the turn still ends with "end_turn".
        update('agent_message_chunk', { content: { type: 'text', text: 'Checking files.' } })
        update('tool_call', { toolCallId: 'read-1', title: 'Read file', status: 'completed' })
        update('agent_message_chunk', {
          content: {
            type: 'text',
            text: '⚠ UNAUTHENTICATED (code 401): Request had invalid authentication credentials.'
          }
        })
        write({ id: frame.id, result: { stopReason: 'end_turn' } })
        break
      }
      if (frame.params.prompt?.[0]?.text?.includes('shadow')) {
        // Shaped like Antigravity: ask under one id, run under another, fail the first.
        update('tool_call', { toolCallId: 'ask-1', title: 'Run create_file?', status: 'pending' })
        update('tool_call', {
          toolCallId: 'run-1',
          title: 'Running edit_file',
          status: 'in_progress'
        })
        update('tool_call_update', { toolCallId: 'run-1', status: 'completed' })
        update('tool_call_update', { toolCallId: 'ask-1', status: 'failed' })
      }
      if (frame.params.prompt?.[0]?.text?.includes('background')) {
        // Shaped like Antigravity: a long command keeps running after the turn ends.
        update('tool_call', { toolCallId: 'bg-1', title: 'Run web check', status: 'in_progress' })
      }
      update('agent_message_chunk', { content: { type: 'text', text: 'OK' } })
      write({ id: frame.id, result: { stopReason: 'end_turn' } })
      break
    default:
      if (frame.id !== undefined && frame.method) {
        write({ id: frame.id, error: { code: -32601, message: 'Method not found' } })
      }
  }
})
