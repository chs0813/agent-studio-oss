// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  content: vi.fn(),
  actions: new Map<string, () => Promise<void>>()
}))
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    content: mocks.content,
    element: (id: string) => document.getElementById(id),
    option: (value: string, textContent: string) =>
      Object.assign(document.createElement('option'), { value, textContent }),
    bindAction: (id: string, _status: string, handler: () => Promise<void>) =>
      mocks.actions.set(id, handler)
  })
)
afterEach(() => {
  document.body.replaceChildren()
  mocks.content.mockReset()
  mocks.actions.clear()
  vi.resetModules()
})
const assetId = '1'.repeat(32)
async function load() {
  document.body.innerHTML = readFileSync(
    resolve('resources/plugins/launch/agent-studio.easel/frontend/conversation-panel.html'),
    'utf8'
  )
  const panel =
    await import('../../../../../resources/plugins/launch/agent-studio.easel/frontend/conversation-panel.js')
  mocks.content.mockResolvedValue({
    items: [
      { id: assetId, name: 'Retained original history', path: 'outputs/source.json', kind: 'text' }
    ],
    total: 1,
    nextOffset: null
  })
  await panel.refreshConversation()
}
it('prepares ordinary reviewed conversation input without selecting an old session or executing a turn', async () => {
  await load()
  mocks.content.mockClear()
  const input = document.getElementById('conversation-question')
  if (!(input instanceof HTMLTextAreaElement)) {
    throw new Error('Question input required')
  }
  input.value = 'A normal question'
  mocks.content.mockResolvedValue({ kind: 'conversation_task', prompt: input.value })
  await mocks.actions.get('conversation-prepare')?.()
  expect(mocks.content).toHaveBeenCalledExactlyOnceWith('chat.prepare', {
    assetId: null,
    storageKey: null,
    sessionId: null,
    text: 'A normal question'
  })
})
it('selects an explicit original session and clears that selection when the source archive changes', async () => {
  await load()
  const archive = document.getElementById('conversation-archive')
  const session = document.getElementById('conversation-session')
  const input = document.getElementById('conversation-question')
  if (
    !(archive instanceof HTMLSelectElement) ||
    !(session instanceof HTMLSelectElement) ||
    !(input instanceof HTMLTextAreaElement)
  ) {
    throw new Error('Conversation controls required')
  }
  archive.value = assetId
  mocks.content.mockResolvedValue({
    kind: 'conversation_sessions',
    assetId,
    sessions: [
      {
        id: 'old-session',
        storageKey: 'easel_sessions',
        title: 'Original topic',
        messageCount: 2,
        created: 1700000000000,
        archived: true
      },
      {
        id: 'old-session',
        storageKey: 'postcraft_sessions',
        title: 'Original topic',
        messageCount: 2,
        created: 1700000000000,
        archived: true
      }
    ]
  })
  await mocks.actions.get('conversation-load')?.()
  expect(session.options[1].text).toContain('easel_sessions')
  expect(session.options[2].text).toContain('postcraft_sessions')
  session.value = JSON.stringify(['postcraft_sessions', 'old-session'])
  input.value = 'Continue the topic'
  mocks.content.mockClear()
  mocks.content.mockResolvedValue({ kind: 'conversation_task', prompt: 'Reference' })
  await mocks.actions.get('conversation-prepare')?.()
  expect(mocks.content).toHaveBeenCalledExactlyOnceWith('chat.prepare', {
    assetId,
    storageKey: 'postcraft_sessions',
    sessionId: 'old-session',
    text: 'Continue the topic'
  })
  archive.value = ''
  archive.dispatchEvent(new Event('change'))
  expect(session.value).toBe('')
  expect(session.options.length).toBe(1)
})
it('discards a pending session-list response when another archive was selected', async () => {
  await load()
  const archive = document.getElementById('conversation-archive')
  if (!(archive instanceof HTMLSelectElement)) {
    throw new Error('Archive control required')
  }
  archive.value = assetId
  let finish: (value: unknown) => void = () => {}
  mocks.content.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const waiting = mocks.actions.get('conversation-load')?.()
  archive.value = ''
  archive.dispatchEvent(new Event('change'))
  finish({
    kind: 'conversation_sessions',
    assetId,
    sessions: [
      {
        id: 'stale',
        storageKey: 'easel_sessions',
        title: 'Stale topic',
        messageCount: 1,
        created: 1,
        archived: false
      }
    ]
  })
  await waiting
  expect(document.getElementById('conversation-session')?.textContent).not.toContain('Stale topic')
})
