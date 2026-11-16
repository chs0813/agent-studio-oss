import { createInterface } from 'node:readline'

let sessionId = 'original-workbuddy'
let promptId = null
let delegateTools = []
let delegatePromptId = null
let permissionId = 0
let permissionPromptId = null
let ignoreCancel = false
const launchValue = (name) => {
  const index = process.argv.indexOf(name)
  return index === -1 ? undefined : process.argv[index + 1]
}
const values = {
  model: launchValue('--model') ?? 'fast-model',
  thought_level: 'enabled',
  mode: launchValue('--permission-mode') ?? 'default',
  multitask: false
}

function write(frame) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...frame })}\n`)
}

function result(id, value) {
  write({ id, result: value })
}

function update(sessionUpdate, extra = {}, owner = sessionId) {
  write({
    method: 'session/update',
    params: { sessionId: owner, update: { sessionUpdate, ...extra } }
  })
}

function settings() {
  return {
    configOptions: [
      ...[
        [
          'model',
          [
            'fast-model',
            'primary-model',
            ...(launchValue('--catalog') === 'fresh' ? ['fresh-model'] : []),
            ...(process.env.WORKBUDDY_FIXTURE_GATEWAY === '1'
              ? ['custom-local:agent-gateway-auto']
              : [])
          ]
        ],
        ['thought_level', ['enabled', 'low']],
        ['mode', ['default', 'plan']]
      ].map(([id, choices]) => ({
        id,
        name: id,
        type: 'select',
        category: id === 'mode' ? 'mode' : id,
        currentValue: values[id],
        options: choices.map((value) => ({ value, name: value }))
      })),
      { id: 'multitask', name: 'Multitask', type: 'boolean', currentValue: values.multitask }
    ]
  }
}

function handle(frame) {
  if (frame.method === 'initialize') {
    result(frame.id, {
      protocolVersion: 1,
      agentCapabilities: {
        loadSession: true,
        delegateToolsSupport: !process.argv.includes('--no-delegates')
      }
    })
  } else if (frame.method === 'session/new') {
    sessionId = 'created-workbuddy'
    result(frame.id, { sessionId, ...settings() })
  } else if (frame.method === 'session/load') {
    sessionId = frame.params.sessionId
    update('user_message', { content: { type: 'text', text: 'Earlier user question' } })
    update('agent_message', { content: { type: 'text', text: 'Earlier native answer' } })
    result(frame.id, settings())
  } else if (frame.method === '_codebuddy.ai/delegateToolsChanged') {
    delegateTools = frame.params.tools
    result(frame.id, {})
  } else if (frame.method === 'session/set_config_option') {
    values[frame.params.configId] = frame.params.value
    result(frame.id, settings())
  } else if (frame.method === 'session/prompt') {
    const text = frame.params.prompt[0]?.text
    const command =
      sessionId === 'target-session' && text?.includes('fixture-long-prompt')
        ? 'hold'
        : text?.split('\n')[0]
    promptId = frame.id
    ignoreCancel = command === 'hold-ignore-cancel'
    update('agent_message_chunk', { content: { type: 'text', text: 'Working' } })
    if (command?.startsWith('refuse')) {
      const message =
        'Authentication required. Please use /login command to sign in to your account'
      result(frame.id, {
        stopReason: 'refusal',
        ...(command === 'refuse-empty'
          ? {}
          : {
              _meta: {
                'codebuddy.ai/errorMessage':
                  command === 'refuse-json' ? JSON.stringify({ code: -32000, message }) : message
              }
            })
      })
      promptId = null
      return
    }
    if (command === 'ROLE ECHO') {
      update('agent_message_chunk', { content: { type: 'text', text } })
      result(frame.id, { stopReason: 'end_turn' })
      promptId = null
      return
    }
    if (text === 'delegate' || text === 'delegate-hold') {
      delegatePromptId = frame.id
      write({
        id: 'delegate-call',
        method: '_codebuddy.ai/delegateTool',
        params: {
          sessionId: '',
          toolCallId: 'native-delegate-1',
          toolId: delegateTools[0]?.id,
          input: { message: text }
        }
      })
      return
    }
    if (command === 'exit') {
      process.exit(7)
    }
    if (command === 'hold' || ignoreCancel) {
      return
    }
    if (command === 'permission') {
      permissionId += 1
      permissionPromptId = frame.id
      write({
        id: `permission-${permissionId}`,
        method: 'session/request_permission',
        params: {
          sessionId,
          toolCall: { title: 'Original native tool' },
          options: [{ optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' }]
        }
      })
      return
    }
    if (command === 'failure') {
      write({ id: frame.id, error: { code: -32000, message: 'Original provider failure' } })
      return
    }
    if (command === 'malformed') {
      result(frame.id, {})
      return
    }
    update('agent_message_chunk', { content: { type: 'text', text: ' unrelated' } }, 'other-thread')
    update('usage_update', { used: 900, size: 1000 }, 'other-thread')
    update('usage_update', { used: 200, size: 1000 })
    update('agent_message_chunk', { content: { type: 'text', text: ' finished' } })
    result(frame.id, { stopReason: 'end_turn' })
    promptId = null
    if (command === 'finish-and-exit') {
      process.stdout.write('', () => process.exit(0))
    }
  } else if (frame.method === 'fixture/finish_prompt') {
    if (promptId) {
      update('agent_message_chunk', { content: { type: 'text', text: ' late exact answer' } })
      result(promptId, { stopReason: 'end_turn' })
      promptId = null
    }
  } else if (frame.method === 'session/cancel') {
    if (ignoreCancel) {
      return
    }
    if (promptId) {
      result(promptId, { stopReason: 'cancelled' })
    }
    update('agent_message_chunk', { content: { type: 'text', text: 'Late cancelled text' } })
    promptId = null
  } else if (frame.id === 'delegate-call' && delegatePromptId) {
    update('agent_message_chunk', {
      content: { type: 'text', text: JSON.stringify(frame.result ?? frame.error) }
    })
    if (frame.result?.output !== 'hold') {
      result(delegatePromptId, { stopReason: 'end_turn' })
      delegatePromptId = null
      promptId = null
    }
  } else if (frame.id === `permission-${permissionId}` && permissionPromptId) {
    result(permissionPromptId, {
      stopReason: frame.result?.outcome?.outcome === 'selected' ? 'end_turn' : 'cancelled'
    })
    permissionPromptId = null
    promptId = null
  }
}

createInterface({ input: process.stdin }).on('line', (line) => handle(JSON.parse(line)))
