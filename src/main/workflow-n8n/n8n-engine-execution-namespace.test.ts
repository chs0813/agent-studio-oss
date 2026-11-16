import { expect, it } from 'vitest'
import {
  N8nAgentTaskIdentitySchema,
  N8nNativeAgentTasks,
  n8nAgentTaskRequestKey
} from './n8n-native-agent-task'

const identity = {
  executionId: 'execution',
  nodeId: 'agent-node',
  requestId: 'task',
  managedAgentId: 'test-agent'
}
const unavailable = async (): Promise<never> => {
  throw new Error('not used by key tests')
}
const tasks = new N8nNativeAgentTasks({
  connectionId: 'test-connection',
  findAccepted: unavailable,
  findAttempt: unavailable,
  resolveBinding: unavailable,
  getQueue: unavailable,
  send: unavailable
})

it('keeps legacy persisted task keys readable without rewriting native queue facts', () => {
  expect(n8nAgentTaskRequestKey(identity, 'test-connection')).toBe(
    'n8n:09fe816444d02345930e3fc84de73471c7aca7ac280bee2e09c17a2623f2eb5a'
  )
})

it('accepts an explicit engine namespace while retaining legacy identity shape', () => {
  expect(N8nAgentTaskIdentitySchema.parse({ ...identity, engineConnectionId: 'engine-a' })).toEqual(
    { ...identity, engineConnectionId: 'engine-a' }
  )
  expect(N8nAgentTaskIdentitySchema.parse(identity)).toEqual(identity)
})

it('separates colliding engine execution IDs under the same native bridge owner', () => {
  const a = { ...identity, engineConnectionId: 'engine-a' }
  const b = { ...identity, engineConnectionId: 'engine-b' }
  expect(n8nAgentTaskRequestKey(a, 'test-connection')).not.toBe(
    n8nAgentTaskRequestKey(b, 'test-connection')
  )
  expect(n8nAgentTaskRequestKey(a, 'test-connection')).not.toBe(
    n8nAgentTaskRequestKey(identity, 'test-connection')
  )
  expect(tasks.executionKey('execution', 'engine-a')).not.toBe(
    tasks.executionKey('execution', 'engine-b')
  )
  expect(tasks.executionKey('execution', 'engine-a')).not.toBe(tasks.executionKey('execution'))
})
