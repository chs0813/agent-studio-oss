import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'

export async function startCodexThread(
  request: (method: string, params: Record<string, unknown>) => Promise<unknown>,
  binding: NativeSessionBinding,
  tools?: NativeSessionToolSet,
  sandboxMode?: 'read-only',
  config?: Record<string, unknown>
): Promise<{ threadId: string; response: unknown }> {
  const response = await request('thread/start', {
    ...(config ? { config } : {}),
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
