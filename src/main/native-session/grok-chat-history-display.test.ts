import { afterEach, expect, it, vi } from 'vitest'
import { NATIVE_CHAT_SOURCE_PRIORITY, type NativeChatMessage } from '../../shared/native-chat-types'
import { mergeNativeChatMessagesWith } from '../../shared/native-chat-merge'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { readNativeChatSession } from '../ipc/native-chat-read-session'
import { GrokAcpSessionAdapter } from './grok-acp'
import { FakeGrokChild } from './grok-acp-protocol.fixture'
import recorded from './fixtures/grok-r21-updates.json'

const question = 'Is the test task running?'
// A filesystem reader can lag the running ACP bridge; this is a reader double,
// not a reconstruction of the original, now compacted chat_history JSON.
const fileQuestion: NativeChatMessage = {
  id: 'file-question',
  role: 'user',
  blocks: [{ type: 'text', text: question }],
  timestamp: null,
  source: 'transcript'
}
vi.mock('../native-chat/transcript-read-cache', () => ({
  readNativeChatTranscriptCached: vi.fn(async () => ({ messages: [fileQuestion] }))
}))

const binding = {
  agent: 'grok',
  sessionId: 'fixture-grok-session',
  cwd: '/private/tmp',
  model: 'grok-4.7'
} as const
const adapters: GrokAcpSessionAdapter[] = []
function receive(child: FakeGrokChild, frame: unknown): void {
  child.stdout.emit('data', Buffer.from(`${JSON.stringify(frame)}\n`))
}
afterEach(async () => {
  await Promise.all(adapters.splice(0).map((adapter) => adapter.close()))
})

it('keeps filesystem history available when the native adapter is not enabled', async () => {
  expect(await readNativeChatSession(binding, new Map())).toEqual({ messages: [fileQuestion] })
})

async function runningTurn() {
  const child = new FakeGrokChild({ holdPrompt: true })
  const adapter = new GrokAcpSessionAdapter({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the existing byte-peer fixture implements the child process methods used by ACP.
    spawnProcess: () => child as never,
    resolveSessionModel: () => 'grok-4.7'
  })
  adapters.push(adapter)
  const events: NativeSessionEvent[] = []
  adapter.onEvent((event) => events.push(event))
  await adapter.resume(binding)
  const done = adapter.sendWithReceipt(binding, question)
  void done.catch(() => {})
  await vi.waitFor(() => expect(child.promptId).not.toBeNull())
  for (const event of recorded.events) {
    receive(child, { jsonrpc: '2.0', ...event })
  }
  const turnId = events.find((event) => event.lifecycle?.state === 'working')!.lifecycle!.turnId
  const read = () => readNativeChatSession(binding, new Map([['grok', adapter]]))
  return {
    events,
    turnId,
    read,
    async finish() {
      receive(child, { jsonrpc: '2.0', id: child.promptId, result: { stopReason: 'end_turn' } })
      await done
    }
  }
}

it('shows one sent question when live ACP and reopened history meet', async () => {
  const turn = await runningTurn()
  const history = await turn.read()
  expect('messages' in history).toBe(true)
  if (!('messages' in history)) {
    return
  }
  const messages = mergeNativeChatMessagesWith(
    history.messages,
    turn.events.flatMap((event) => (event.message ? [event.message] : [])),
    NATIVE_CHAT_SOURCE_PRIORITY
  )
  expect(messages.filter((message) => message.role === 'user')).toHaveLength(1)
  await turn.finish()
})

it('keeps the completed reply after leaving and rereading the resumed ACP session', async () => {
  const turn = await runningTurn()
  await turn.finish()
  const first = await turn.read()
  const reopened = await turn.read()
  expect(reopened).toEqual(first)
  expect('messages' in reopened).toBe(true)
  if (!('messages' in reopened)) {
    return
  }
  expect(
    reopened.messages.some(
      (message) =>
        message.role === 'assistant' &&
        message.blocks.some(
          (block) => block.type === 'text' && block.text.includes('The test task is running.')
        )
    )
  ).toBe(true)
})

it('replays the completed answer after a fresh session/load with a resumed-session reminder', async () => {
  const child = new FakeGrokChild()
  const write = child.stdin.write
  child.stdin.write = (value) => {
    const request = JSON.parse(value)
    if (request.method === 'session/load') {
      // Supplementary resume context: its original JSON row was compacted away.
      receive(child, {
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          update: {
            sessionUpdate: 'user_message_chunk',
            content: {
              type: 'text',
              text: '<system-reminder>This session was resumed.</system-reminder>'
            }
          }
        }
      })
      for (const event of recorded.events) {
        receive(child, { jsonrpc: '2.0', ...event })
      }
    }
    return write(value)
  }
  const adapter = new GrokAcpSessionAdapter({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the existing byte-peer fixture supplies the process contract.
    spawnProcess: () => child as never,
    resolveSessionModel: () => 'grok-4.7'
  })
  adapters.push(adapter)
  await adapter.resume(binding)
  const result = await readNativeChatSession(binding, new Map([['grok', adapter]]))
  expect('messages' in result).toBe(true)
  if (!('messages' in result)) {
    return
  }
  expect(
    result.messages.some(
      (message) =>
        message.role === 'user' &&
        message.blocks.some((block) => block.type === 'text' && block.text === question)
    )
  ).toBe(true)
  expect(
    result.messages.some(
      (message) =>
        message.role === 'assistant' &&
        message.blocks.some(
          (block) => block.type === 'text' && block.text.includes('The test task is running.')
        )
    )
  ).toBe(true)
})
