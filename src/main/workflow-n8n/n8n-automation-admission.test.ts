import { describe, expect, it, vi } from 'vitest'
import { N8nNativeAgentTasks } from './n8n-native-agent-task'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'

const binding: NativeSessionBinding = {
  agent: 'grok',
  sessionId: 'original-session',
  managedAgentId: 'existing',
  cwd: '/workspace'
}
const request = {
  executionId: '17',
  engineConnectionId: 'n8n-tag:original',
  nodeId: 'agent',
  requestId: 'first',
  managedAgentId: 'existing',
  text: 'Original task',
  automationOrigin: { intentId: 'run', workflowId: 'flow', versionId: 'version' }
}
function fixture() {
  let accepted: NativeChatQueueItem | null = null
  const verify = vi.fn(async () => {})
  const resolveBinding = vi.fn(async () => binding)
  const send = vi.fn(async (resolved: NativeSessionBinding, text: string, key: string) => {
    accepted = {
      hostKey: 'local',
      binding: resolved,
      id: 'native',
      text,
      idempotencyKey: key,
      status: 'queued',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
    return { ok: true as const, queueItemId: 'native' }
  })
  const tasks = new N8nNativeAgentTasks({
    connectionId: 'bridge',
    verifyAutomationOrigin: verify,
    findAccepted: async () => accepted,
    findAttempt: async () => accepted,
    resolveBinding,
    getQueue: async () => ({ hostKey: 'local', binding, items: accepted ? [accepted] : [] }),
    send
  })
  return { tasks, verify, resolveBinding, send }
}
describe('original queue automation admission', () => {
  it('refuses an unverifiable original version before binding or sending', async () => {
    const f = fixture()
    f.verify.mockRejectedValue(new Error('n8n_automation_execution_mismatch'))
    await expect(f.tasks.submit(request)).rejects.toThrow('n8n_automation_execution_mismatch')
    expect(f.resolveBinding).not.toHaveBeenCalled()
    expect(f.send).not.toHaveBeenCalled()
  })
  it('preserves the durable accepted task on replay even after publication changes', async () => {
    const f = fixture()
    const original = await f.tasks.submit(request)
    f.verify.mockRejectedValue(new Error('Changed current publication'))
    expect(await f.tasks.submit(request)).toEqual(original)
    expect(f.verify).toHaveBeenCalledTimes(1)
    expect(f.send).toHaveBeenCalledTimes(1)
  })
})
