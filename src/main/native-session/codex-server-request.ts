import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { CodexAppServerConnection as SharedCodexAppServerConnection } from '../codex/codex-app-server-connection'
import type { NativeSessionApprovals } from './native-session-approvals'
import type { JsonRpcFrame } from './codex-app-server-protocol'
import type { NativeSessionDynamicTools } from './native-session-dynamic-tools'
import { answerCodexUserInput } from './codex-request-user-input'

export const CODEX_GENERAL_APPROVAL_DECISION = 'decline' as const

export function codexApprovalChoices(params: JsonRpcFrame['params']) {
  const offered = params?.availableDecisions
  return [
    { id: 'accept', label: 'Allow once' },
    { id: 'acceptForSession', label: 'Allow for this session' },
    { id: 'decline', label: 'Deny' },
    { id: 'cancel', label: 'Cancel turn' }
  ].filter((option) => !Array.isArray(offered) || offered.includes(option.id))
}

export async function respondToCodexServerRequest(
  frame: JsonRpcFrame,
  tools: NativeSessionDynamicTools,
  respond: (response: {
    jsonrpc: '2.0'
    id?: number | string
    result?: unknown
    error?: { code: number; message: string }
  }) => void,
  requestApproval?: (frame: JsonRpcFrame) => Promise<string | null>
): Promise<void> {
  if (frame.method === 'item/tool/call') {
    const result = await tools.call(frame.params ?? {}).catch(() => ({
      success: false,
      text: 'native_tool_execution_failed'
    }))
    respond({
      jsonrpc: '2.0',
      id: frame.id,
      result: {
        success: result.success,
        contentItems: [{ type: 'inputText', text: result.text }]
      }
    })
    return
  }
  if (
    requestApproval &&
    (frame.method === 'item/commandExecution/requestApproval' ||
      frame.method === 'item/fileChange/requestApproval')
  ) {
    const decision = await requestApproval(frame)
    respond({
      jsonrpc: '2.0',
      id: frame.id,
      result: { decision: decision ?? CODEX_GENERAL_APPROVAL_DECISION }
    })
    return
  }
  // Unattached/background clients retain the existing refusal policy.
  respond({ jsonrpc: '2.0', id: frame.id, result: { decision: CODEX_GENERAL_APPROVAL_DECISION } })
}

export function handleCodexNativeServerRequest(
  frame: JsonRpcFrame,
  context: {
    connection: SharedCodexAppServerConnection | null
    isCurrentConnection: (connection: SharedCodexAppServerConnection | null) => boolean
    tools: NativeSessionDynamicTools
    interactiveSessions: ReadonlySet<string>
    bindings: ReadonlyMap<string, NativeSessionBinding>
    approvals: NativeSessionApprovals
  }
): void {
  if (frame.id === undefined) {
    return
  }
  const connection = context.connection
  const requestId = frame.id
  const interactiveBinding = (): NativeSessionBinding | null => {
    const threadId = frame.params?.threadId
    return typeof threadId === 'string' && context.interactiveSessions.has(threadId)
      ? (context.bindings.get(threadId) ?? null)
      : null
  }
  if (frame.method === 'item/tool/requestUserInput') {
    // A background session has nobody to ask; it gets no answers, as before.
    const binding = interactiveBinding()
    void (
      binding
        ? answerCodexUserInput(context.approvals, binding, frame.params)
        : Promise.resolve({ answers: {} })
    ).then(
      (result) => {
        if (connection && context.isCurrentConnection(connection)) {
          connection.respond(requestId, result)
        }
      },
      () => {
        if (connection && context.isCurrentConnection(connection)) {
          connection.respondWithError(requestId, -32603, 'native_server_request_failed')
        }
      }
    )
    return
  }
  void respondToCodexServerRequest(
    frame,
    context.tools,
    (response) => {
      if (connection && context.isCurrentConnection(connection) && response.id !== undefined) {
        if (response.error) {
          connection.respondWithError(response.id, response.error.code, response.error.message)
        } else {
          connection.respond(response.id, response.result)
        }
      }
    },
    async (request) => {
      const binding = interactiveBinding()
      if (!binding) {
        return null
      }
      const options = codexApprovalChoices(request.params)
      if (options.length === 0) {
        return null
      }
      return context.approvals.request(binding, {
        title:
          request.method === 'item/fileChange/requestApproval'
            ? 'Approve file changes'
            : 'Approve command',
        detail:
          typeof request.params?.command === 'string'
            ? request.params.command
            : typeof request.params?.reason === 'string'
              ? request.params.reason
              : undefined,
        options
      })
    }
  ).catch(() => {
    if (connection && context.isCurrentConnection(connection)) {
      connection.respondWithError(requestId, -32603, 'native_server_request_failed')
    }
  })
}
