import { afterEach, describe, expect, it, vi } from 'vitest'
import { N8nNativeAgentTasks } from './n8n-native-agent-task'
import { startN8nAgentTaskHttp } from './n8n-agent-task-http'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()?.()
  }
})

async function server() {
  const resolveBinding = vi.fn(async () => {
    throw new Error('native_test_unavailable')
  })
  const tasks = new N8nNativeAgentTasks({
    connectionId: 'test-connection',
    findAccepted: async () => null,
    findAttempt: async () => null,
    resolveBinding,
    getQueue: async () => {
      throw new Error('unexpected_queue_access')
    },
    send: async () => {
      throw new Error('unexpected_send')
    }
  })
  const endpoint = await startN8nAgentTaskHttp(tasks)
  cleanups.push(endpoint.close)
  return { ...endpoint, resolveBinding, tasks }
}

describe('n8n native Agent loopback boundary', () => {
  it('re-reads the same task on every failed-node retry without submitting another task', async () => {
    const endpoint = await server()
    const item: NativeChatQueueItem = {
      id: 'original-item',
      hostKey: 'local',
      binding: {
        agent: 'codex',
        sessionId: 'original-session',
        managedAgentId: 'original-agent',
        cwd: '/workspace'
      },
      idempotencyKey: 'original-request',
      text: 'Original task',
      status: 'failed',
      createdAt: '',
      updatedAt: ''
    }
    const status = vi.spyOn(endpoint.tasks, 'status').mockImplementation(async () => item)
    const submit = vi.spyOn(endpoint.tasks, 'submit')
    const identity = {
      executionId: '37',
      nodeId: 'scaffold',
      requestId: 'first',
      managedAgentId: 'original-agent'
    }
    const read = (route: string) =>
      fetch(endpoint.url + route, {
        method: 'POST',
        headers: { authorization: `Bearer ${endpoint.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(identity)
      })
    for (const state of ['failed', 'cancelled', 'interrupted'] as const) {
      item.status = state
      expect((await read('/tasks/poll')).status).toBe(409)
      expect((await read('/tasks/status')).status).toBe(200)
    }
    for (const state of [
      'queued',
      'dispatching',
      'submitted',
      'working',
      'unknown',
      'completed'
    ] as const) {
      item.status = state
      const response = await read('/tasks/poll')
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ item: { id: item.id, status: state } })
    }
    expect(status).toHaveBeenLastCalledWith(identity)
    expect(submit).not.toHaveBeenCalled()
    expect(endpoint.resolveBinding).not.toHaveBeenCalled()
  })
  it('reports the actual listener handle without starting a task or touching the queue', async () => {
    const endpoint = await server()
    expect(endpoint.isListening()).toBe(true)
    expect(endpoint.resolveBinding).not.toHaveBeenCalled()
    await cleanups.pop()?.()
    expect(endpoint.isListening()).toBe(false)
  })

  it('requires the private token before touching the native Agent registry', async () => {
    const endpoint = await server()
    expect(endpoint.url).toMatch(/^http:\/\/127\.0\.0\.1:/)
    const response = await fetch(`${endpoint.url}/tasks`, { method: 'POST', body: '{}' })
    expect(response.status).toBe(401)
    expect(endpoint.resolveBinding).not.toHaveBeenCalled()
  })

  it('rejects invalid JSON, oversized payloads and native setting overrides', async () => {
    const endpoint = await server()
    const headers = {
      authorization: `Bearer ${endpoint.token}`,
      'content-type': 'application/json'
    }
    for (const [body, expected] of [
      ['{', 400],
      ['x'.repeat(1024 * 1024 + 1), 413],
      [
        JSON.stringify({
          executionId: 'e',
          nodeId: 'n',
          requestId: 'r',
          managedAgentId: 'a',
          text: 'task',
          cwd: '/other'
        }),
        400
      ]
    ] as const) {
      const response = await fetch(`${endpoint.url}/tasks`, { method: 'POST', headers, body })
      expect(response.status).toBe(expected)
    }
    expect(endpoint.resolveBinding).not.toHaveBeenCalled()
  })

  it('keeps the polling identity boundary strict', async () => {
    const endpoint = await server()
    const response = await fetch(`${endpoint.url}/tasks/poll`, {
      method: 'POST',
      headers: { authorization: `Bearer ${endpoint.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        executionId: '37',
        nodeId: 'scaffold',
        requestId: 'first',
        managedAgentId: 'original-agent',
        cwd: '/override'
      })
    })
    expect(response.status).toBe(400)
    expect(endpoint.resolveBinding).not.toHaveBeenCalled()
  })
})
