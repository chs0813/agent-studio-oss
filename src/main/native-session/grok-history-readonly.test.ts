import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { GrokAcpSessionAdapter } from './grok-acp'
import { FakeGrokChild } from './grok-acp-protocol.fixture'
import { readNativeChatSession } from '../ipc/native-chat-read-session'

const binding = { agent: 'grok', sessionId: 'history-session', cwd: '/private/tmp' } as const
const adapters: GrokAcpSessionAdapter[] = []
const directories: string[] = []

afterEach(async () => {
  await Promise.all(adapters.splice(0).map((adapter) => adapter.close()))
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'r21-history-readonly-'))
  directories.push(directory)
  const transcriptPath = join(directory, 'chat_history.jsonl')
  const history = [
    { type: 'user', synthetic_reason: 'system_reminder', content: 'This session was resumed.' },
    { type: 'user', content: [{ type: 'text', text: '<user_query>Saved question</user_query>' }] },
    { type: 'assistant', content: 'Saved completed answer' }
  ]
  await writeFile(transcriptPath, `${history.map((row) => JSON.stringify(row)).join('\n')}\n`)
  const spawn = vi.fn(() => new FakeGrokChild({ holdPrompt: true }))
  const adapter = new GrokAcpSessionAdapter({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the existing byte-protocol peer implements the process methods used by ACP.
    spawnProcess: () => spawn() as never,
    resolveSessionModel: () => 'grok-4.7'
  })
  adapters.push(adapter)
  const read = (sessionId: string = binding.sessionId) =>
    readNativeChatSession({ ...binding, sessionId, transcriptPath }, new Map([['grok', adapter]]))
  return { adapter, spawn, read }
}

function texts(result: Awaited<ReturnType<typeof readNativeChatSession>>): string[] {
  expect('messages' in result).toBe(true)
  return 'messages' in result
    ? result.messages.flatMap((message) =>
        message.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : []))
      )
    : []
}

it('browses old Grok histories without creating any bridge or process', async () => {
  const { adapter, spawn, read } = await fixture()
  for (let index = 0; index < 20; index++) {
    const sessionId = `history-${index}`
    expect(texts(await read(sessionId))).toEqual(['Saved question', 'Saved completed answer'])
    expect(await adapter.inspectExecutionState({ ...binding, sessionId })).toBe('unverifiable')
  }
  expect(spawn).not.toHaveBeenCalled()
  expect(Reflect.get(adapter, 'bridges')).toEqual(new Map())
})

it('reads the actual JSONL file when ACP history reading fails, without retrying resume', async () => {
  const { adapter, spawn, read } = await fixture()
  vi.spyOn(adapter, 'readHistory').mockRejectedValue(new Error('grok authentication expired'))
  const resume = vi.spyOn(adapter, 'resume')
  expect(texts(await read())).toEqual(['Saved question', 'Saved completed answer'])
  expect(resume).not.toHaveBeenCalled()
  expect(spawn).not.toHaveBeenCalled()
})

it('falls back to the file after the previous ACP process exits instead of resurrecting it', async () => {
  const { adapter, spawn, read } = await fixture()
  await adapter.resume(binding)
  spawn.mock.results[0]!.value.kill()
  await vi.waitFor(async () => expect(await adapter.readHistory(binding, 300)).toBeNull())
  expect(texts(await read())).toEqual(['Saved question', 'Saved completed answer'])
  expect(spawn).toHaveBeenCalledTimes(1)
})

it('reads an active connection without reopening or closing the executing process', async () => {
  const { adapter, spawn, read } = await fixture()
  const done = adapter.sendWithReceipt({ ...binding, model: 'grok-4.7' }, 'Live question')
  void done.catch(() => {})
  await vi.waitFor(() => expect(spawn.mock.results[0]?.value.promptId).toBeTypeOf('string'))
  const child = spawn.mock.results[0]!.value
  child.stdout.emit(
    'data',
    Buffer.from(
      `${JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'Live answer' }
          }
        }
      })}\n`
    )
  )
  const loads = child.writes.filter((frame) => frame.method === 'session/load').length
  expect(texts(await read())).toEqual(['Live question', 'Live answer'])
  expect(await adapter.readHistory({ ...binding, cwd: '/different-owner' }, 10)).toBeNull()
  expect(spawn).toHaveBeenCalledTimes(1)
  expect(child.killed).toBe(false)
  expect(child.writes.filter((frame) => frame.method === 'session/load')).toHaveLength(loads)
  child.stdout.emit(
    'data',
    Buffer.from(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: child.promptId,
        result: { stopReason: 'end_turn' }
      })}\n`
    )
  )
  await done
})
