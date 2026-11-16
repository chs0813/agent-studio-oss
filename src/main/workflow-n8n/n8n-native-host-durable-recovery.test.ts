import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { N8nNativeHost } from './n8n-native-host'
import { call, cleanups, connectionId, fixture, identity, request } from './n8n-native-host.fixture'

afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()?.()
  }
})

it('recovers an admitted original turn through the registered HTTP status route without resending', async () => {
  const f = fixture()
  cleanups.unshift(() => rmSync(f.directory, { recursive: true, force: true }))
  const settings = await f.host.apply({ connectionId, enabled: true, port: 0 })
  expect((await call(f.host, '/tasks', request)).status).toBe(200)
  await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(1))
  await f.host.stop()
  f.queue.close()
  const adapter = f.adapters.get('grok')
  if (!adapter) {
    throw new Error('Fixture adapter missing')
  }
  const verify = vi.fn(async () => ({ reply: 'Original completed output' }))
  adapter.verifyDurableTurn = verify
  const queue = new NativeChatMessageQueue({
    databasePath: join(f.directory, 'queue.sqlite'),
    adapters: f.adapters
  })
  cleanups.push(() => queue.close())
  const recovered = new N8nNativeHost({
    queue,
    adapters: f.adapters,
    store: f.store,
    getSecrets: () => f.secrets,
    userDataPath: f.directory
  })
  cleanups.push(() => recovered.stop())
  await recovered.apply(settings)
  const response = await call(recovered, '/tasks/status', identity)
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({
    item: { status: 'completed', turnId: 'turn', binding: { sessionId: 'original-session' } }
  })
  expect(verify).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ agent: 'grok', sessionId: 'original-session', cwd: f.directory }),
    'turn',
    request.text
  )
  expect((await call(recovered, '/tasks', request)).status).toBe(200)
  expect((await call(recovered, '/tasks/status', identity)).status).toBe(200)
  expect(verify).toHaveBeenCalledTimes(1)
  expect(f.send).toHaveBeenCalledTimes(1)
})
