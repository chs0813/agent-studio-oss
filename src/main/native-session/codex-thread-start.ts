import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { codexThreadBrowserEnvConfig } from './codex-thread-browser-env'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'

export async function startCodexThread(
  request: (method: string, params: Record<string, unknown>) => Promise<unknown>,
  binding: NativeSessionBinding,
  tools?: NativeSessionToolSet,
  sandboxMode?: 'read-only',
  config?: Record<string, unknown>
): Promise<{ threadId: string; response: unknown }> {
  const response = await request('thread/start', {
    config: { ...config, ...codexThreadBrowserEnvConfig({ workspaceId: binding.workspaceId }) },
    ...(sandboxMode ? { sandbox: sandboxMode, approvalPolicy: 'on-request' } : {}),
    ...(tools
      ? { dynamicTools: tools.definitions.map((tool) => ({ type: 'function', ...tool })) }
      : {}),
    ...(binding.cwd ? { cwd: binding.cwd } : {}),
    ...(binding.model ? { model: binding.model } : {})
  })
  const thread =
    typeof response === 'object' && response !== null && 'thread' in response
      ? response.thread
      : null
  if (
    typeof thread !== 'object' ||
    thread === null ||
    !('id' in thread) ||
    typeof thread.id !== 'string' ||
    !thread.id
  ) {
    throw new Error('Codex app-server thread/start returned no thread id')
  }
  return { threadId: thread.id, response }
}

export function codexThreadResumeParams(binding: NativeSessionBinding, sandbox?: 'read-only') {
  return {
    threadId: binding.sessionId,
    config: codexThreadBrowserEnvConfig(binding),
    // Long histories can exceed V8's string limit.
    excludeTurns: true,
    ...(sandbox ? { sandbox, approvalPolicy: 'on-request' } : {}),
    ...(binding.cwd ? { cwd: binding.cwd } : {}),
    ...(binding.model ? { model: binding.model } : {})
  }
}
