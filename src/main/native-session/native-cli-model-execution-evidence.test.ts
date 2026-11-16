import { ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { PassThrough } from 'node:stream'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { NativeCliSessionAdapter } from './native-cli-session'
import { projectManagedAgentAccess } from '../ipc/managed-agent-access-projection'

function childProcess() {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const stdio: ChildProcessWithoutNullStreams['stdio'] = [stdin, stdout, stderr, null, null]
  return Object.assign(new ChildProcess(), {
    stdin,
    stdout,
    stderr,
    stdio,
    kill: vi.fn(() => true)
  })
}
const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0)) {
    await close()
  }
})
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'studio-model-execution-evidence-'))
  const children: ReturnType<typeof childProcess>[] = []
  const spawnProcess = vi.fn(() => {
    const child = childProcess()
    children.push(child)
    return child
  })
  const adapter = new NativeCliSessionAdapter('claude', {
    command: 'fixture-claude',
    permissionModesFile: () => join(root, 'modes.json'),
    pendingCreatesDirectory: () => join(root, 'pending'),
    spawnProcess
  })
  cleanup.push(async () => {
    for (const child of children) {
      child.emit('exit', 0, null)
      child.emit('close', 0, null)
    }
    await adapter.close()
    rmSync(root, { recursive: true, force: true })
  })
  const binding: NativeSessionBinding = {
    agent: 'claude',
    sessionId: 'model-evidence-fixture',
    cwd: root
  }
  const begin = async (value = binding) => {
    await adapter.send(value, 'fixture turn')
    const child = children.at(-1)
    if (!child) {
      throw new Error('fixture child missing')
    }
    return child
  }
  return { adapter, binding, begin, spawnProcess }
}
const init = (sessionId: string, model = 'configured-alias') => ({
  type: 'system',
  subtype: 'init',
  session_id: sessionId,
  model,
  permissionMode: 'default'
})
const assistant = (sessionId: string) => ({
  type: 'assistant',
  session_id: sessionId,
  parent_tool_use_id: null,
  message: {
    id: 'native-message-fixture',
    role: 'assistant',
    model: 'provider-reported-model',
    usage: { input_tokens: 2, output_tokens: 3 },
    content: [{ type: 'text', text: 'fixture reply' }]
  }
})
const frame = (child: ReturnType<typeof childProcess>, value: unknown) =>
  child.stdout.write(`${JSON.stringify(value)}\n`)

it('records a verified assistant model separately from the native session configuration', async () => {
  const f = fixture()
  const child = await f.begin()
  frame(child, init(f.binding.sessionId))
  expect(f.adapter.getRuntimeFacts(f.binding.sessionId)).not.toHaveProperty('lastExecutionModel')
  frame(child, assistant(f.binding.sessionId))
  expect(f.adapter.getRuntimeFacts(f.binding.sessionId)).toMatchObject({
    sessionId: f.binding.sessionId,
    source: 'system/init',
    model: 'configured-alias',
    lastExecutionModel: {
      id: 'provider-reported-model',
      messageId: 'native-message-fixture',
      source: 'assistant-message',
      observedAt: expect.any(String)
    }
  })
})

it.each([
  ['subagent', { parent_tool_use_id: 'parent-tool' }],
  ['foreign session', { session_id: 'different-session' }],
  ['non-assistant frame', { type: 'user' }],
  ['missing usage', { message: { ...assistant('').message, usage: undefined } }],
  [
    'zero usage',
    { message: { ...assistant('').message, usage: { input_tokens: 0, output_tokens: 0 } } }
  ],
  ['missing model', { message: { ...assistant('').message, model: '' } }],
  ['missing message id', { message: { ...assistant('').message, id: '' } }],
  ['non-assistant message', { message: { ...assistant('').message, role: 'user' } }]
] as const)('does not mistake %s for verified main-session model usage', async (_name, change) => {
  const f = fixture()
  const child = await f.begin()
  frame(child, init(f.binding.sessionId))
  frame(child, { ...assistant(f.binding.sessionId), ...change })
  expect(f.adapter.getRuntimeFacts(f.binding.sessionId)).not.toHaveProperty('lastExecutionModel')
})

it('does not publish execution model evidence without the original matched init report', async () => {
  const f = fixture()
  const child = await f.begin()
  frame(child, assistant(f.binding.sessionId))
  expect(f.adapter.getRuntimeFacts(f.binding.sessionId)).toBeNull()
})

it('retains the last verified execution across a new configuration report and ignores the old owner', async () => {
  const f = fixture()
  const first = await f.begin()
  frame(first, init(f.binding.sessionId))
  frame(first, assistant(f.binding.sessionId))
  first.emit('exit', 0, null)
  first.emit('close', 0, null)
  const second = await f.begin()
  frame(second, init(f.binding.sessionId, 'new-configured-model'))
  frame(first, {
    ...assistant(f.binding.sessionId),
    message: { ...assistant('').message, model: 'late-old-model' }
  })
  expect(f.adapter.getRuntimeFacts(f.binding.sessionId)).toMatchObject({
    model: 'new-configured-model',
    lastExecutionModel: { id: 'provider-reported-model' }
  })
})

it('projects original execution evidence without another process or mutable state exposure', async () => {
  const f = fixture()
  const child = await f.begin()
  frame(child, init(f.binding.sessionId))
  frame(child, assistant(f.binding.sessionId))
  const projection = projectManagedAgentAccess(
    [
      {
        id: 'model-evidence-agent',
        system: 'claude',
        displayName: 'Model evidence fixture',
        workspaceId: 'global-floating-terminal',
        workspacePath: f.binding.cwd ?? null,
        providerSession: { key: 'session_id', id: f.binding.sessionId },
        createdAt: '',
        lastOpenedAt: null,
        tabId: null
      }
    ],
    { adapters: new Map([['claude', f.adapter]]) }
  )
  const model = projection.agents[0]?.runtimeFacts?.lastExecutionModel
  expect(model?.id).toBe('provider-reported-model')
  if (!model) {
    throw new Error('Fixture execution model was not projected')
  }
  model.id = 'changed-by-reader'
  expect(f.adapter.getRuntimeFacts(f.binding.sessionId)).toMatchObject({
    lastExecutionModel: { id: 'provider-reported-model' }
  })
  expect(f.spawnProcess).toHaveBeenCalledOnce()
})

it('does not carry execution evidence into another native session', async () => {
  const f = fixture()
  const first = await f.begin()
  frame(first, init(f.binding.sessionId))
  frame(first, assistant(f.binding.sessionId))
  const secondBinding = { ...f.binding, sessionId: 'different-session' }
  const second = await f.begin(secondBinding)
  frame(second, init(secondBinding.sessionId))
  expect(f.adapter.getRuntimeFacts(secondBinding.sessionId)).not.toHaveProperty(
    'lastExecutionModel'
  )
})
