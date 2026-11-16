import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { N8nNativeHost } from './n8n-native-host'
import { n8nAgentTaskRequestKey } from './n8n-native-agent-task'
import { call, cleanups, connectionId, fixture, identity, request } from './n8n-native-host.fixture'

const { prepare } = vi.hoisted(() => ({ prepare: vi.fn(async () => 'rebound-session') }))
vi.mock('../native-session/managed-codex-session-lifecycle', () => ({
  managedCodexSessionLifecycle: { prepare }
}))
afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()?.()
  }
  prepare.mockReset().mockResolvedValue('rebound-session')
})
describe('registered native n8n host ownership', () => {
  it('submits a local Git Agent through the registered queue with the original session', async () => {
    const f = fixture()
    cleanups.unshift(() => rmSync(f.directory, { recursive: true, force: true }))
    f.updateAgent({ workspaceId: `repo::${f.directory}` })
    Object.assign(f.store, {
      getRepos: () => [
        { id: 'repo', path: f.directory, displayName: 'Project', badgeColor: '', addedAt: 0 }
      ]
    })
    const before = structuredClone(f.store.getManagedAgentInstances())
    expect(f.host.workflowAgents()).toContainEqual(
      expect.objectContaining({ id: 'stable-agent', available: true })
    )
    await f.host.apply({ connectionId, enabled: true, port: 0 })
    expect((await call(f.host, '/tasks', request)).status).toBe(200)
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(1))
    const item = f.queue.findManagedRequest(
      identity.managedAgentId,
      n8nAgentTaskRequestKey(identity, connectionId)
    )
    expect(item?.binding).toMatchObject({
      managedAgentId: 'stable-agent',
      sessionId: 'original-session',
      cwd: f.directory
    })
    expect(f.store.getManagedAgentInstances()).toEqual(before)
  })

  it('reads the admitted completed turn through HTTP and keeps outputs readable after restart', async () => {
    const f = fixture(undefined, true)
    cleanups.unshift(() => rmSync(f.directory, { recursive: true, force: true }))
    const settings = await f.host.apply({ connectionId, enabled: true, port: 0 })
    expect(f.host.status().capabilities.output).toBe(true)
    expect((await call(f.host, '/tasks', request)).status).toBe(200)
    await vi.waitFor(() =>
      expect(
        f.queue.findManagedRequest(
          identity.managedAgentId,
          n8nAgentTaskRequestKey(identity, connectionId)
        )?.turnId
      ).toBe('turn')
    )
    expect((await call(f.host, '/tasks/output', identity)).status).toBe(503)
    f.emitCompleted()
    const message: NativeChatMessage = {
      id: 'final',
      role: 'assistant',
      turnId: 'other-turn',
      source: 'transcript',
      timestamp: Date.now(),
      phase: 'final_answer',
      blocks: [{ type: 'text', text: 'Other output' }]
    }
    f.history.mockResolvedValue([message])
    expect((await call(f.host, '/tasks/output', identity)).status).toBe(503)
    writeFileSync(join(f.directory, 'draft.md'), 'Verified bytes')
    f.history.mockResolvedValue([
      {
        ...message,
        turnId: 'turn',
        blocks: [{ type: 'text', text: '{"artifactPath":"draft.md"}' }]
      }
    ])
    const outputRequest = {
      ...identity,
      output: {
        mode: 'structured',
        schema: { type: 'object', 'x-agent-studio-artifact-path-field': 'artifactPath' }
      }
    }
    const response = await call(f.host, '/tasks/output', outputRequest)
    expect(response.status).toBe(200)
    const first = await response.json()
    expect(first.output.artifactRefs).toHaveLength(1)
    expect(first.output.artifactRefs[0]).toMatchObject({
      byteLength: 14,
      sha256: expect.stringMatching(/^sha256:/)
    })
    expect(f.outputs?.dataPlane.readProviderResultMaterialization(first.output.resultRef)).toBe(
      '{"artifactPath":"draft.md"}'
    )
    await f.host.stop()
    f.updateAgent({
      providerSession: { key: 'conversation_id', id: 'new-session' },
      workspacePath: '/changed'
    })
    await f.host.apply(settings)
    expect(await (await call(f.host, '/tasks/output', outputRequest)).json()).toEqual(first)
    expect(f.history.mock.calls.at(-1)?.[0]).toMatchObject({
      sessionId: 'original-session',
      cwd: f.directory
    })
    expect(f.send).toHaveBeenCalledTimes(1)
    f.history.mockResolvedValue([
      {
        ...message,
        turnId: 'turn',
        blocks: [{ type: 'text', text: '{"artifactPath":"../outside.md"}' }]
      }
    ])
    expect((await call(f.host, '/tasks/output', outputRequest)).status).toBe(503)
  })

  it('keeps encrypted credentials and admitted binding across full native host recovery', async () => {
    const f = fixture()
    cleanups.unshift(() => rmSync(f.directory, { recursive: true, force: true }))
    const settings = await f.host.apply({ connectionId, enabled: true, port: 0 })
    const url = f.host.status().bridgeUrl
    const credential = f.host.credentialForN8n()
    expect(JSON.stringify(f.host.status())).not.toContain(credential.data.value)
    expect(
      readFileSync(join(f.directory, 'integrations/n8n', `${connectionId}.credential`), 'utf8')
    ).not.toContain(credential.data.value.slice(7))
    expect((await call(f.host, '/tasks', request)).status).toBe(200)
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(1))
    await f.host.stop()
    f.queue.close()
    f.updateAgent({
      providerSession: { key: 'conversation_id', id: 'new-session' },
      workspacePath: '/different'
    })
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
    expect(recovered.status().bridgeUrl).toBe(url)
    expect(recovered.credentialForN8n()).toEqual(credential)
    const response = await call(recovered, '/tasks/status', identity)
    expect(await response.json()).toMatchObject({
      item: {
        status: 'unknown',
        binding: { sessionId: 'original-session', cwd: f.directory }
      }
    })
    expect((await call(recovered, '/tasks', request)).status).toBe(200)
    expect(f.send).toHaveBeenCalledTimes(1)
  })

  it('uses the same managed Codex preflight rejection as the native UI', async () => {
    const f = fixture()
    cleanups.unshift(() => rmSync(f.directory, { recursive: true, force: true }))
    f.updateAgent({ system: 'codex', providerSessionLifecycle: 'pending_first_turn' })
    await f.host.apply({ connectionId, enabled: true, port: 0 })
    const response = await call(f.host, '/tasks', request)
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ error: 'managed_codex_session_rebound_retry' })
    expect(prepare).toHaveBeenCalledWith(request.managedAgentId, f.adapters.get('codex'))
    expect(f.send).not.toHaveBeenCalled()
  })

  it('retains a sealed credential on decryption failure and never silently rotates it', async () => {
    const f = fixture()
    cleanups.unshift(() => rmSync(f.directory, { recursive: true, force: true }))
    await f.host.apply({ connectionId, enabled: true, port: 0 })
    await f.host.stop()
    const path = join(f.directory, 'integrations/n8n', `${connectionId}.credential`)
    writeFileSync(path, JSON.stringify({ version: 1, encoding: 'sealed', value: 'broken' }))
    const prior = readFileSync(path)
    await expect(f.host.apply({ connectionId, enabled: true, port: 0 })).rejects.toThrow(
      'credential_unreadable'
    )
    expect(readFileSync(path)).toEqual(prior)
    expect(f.host.status().running).toBe(false)
  })
  it('refreshes a Codex prepared session before admitting exactly one native task', async () => {
    const f = fixture()
    cleanups.unshift(() => rmSync(f.directory, { recursive: true, force: true }))
    f.updateAgent({ system: 'codex', providerSessionLifecycle: 'pending_first_turn' })
    prepare.mockImplementation(async () => {
      f.updateAgent({ providerSession: { key: 'conversation_id', id: 'rebound-session' } })
      return 'rebound-session'
    })
    await f.host.apply({ connectionId, enabled: true, port: 0 })
    const response = await call(f.host, '/tasks', request)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      item: { binding: { sessionId: 'rebound-session' } }
    })
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(1))
  })

  it('seals an earlier plaintext fallback without changing the bridge token', async () => {
    const f = fixture()
    cleanups.unshift(() => rmSync(f.directory, { recursive: true, force: true }))
    const settings = await f.host.apply({ connectionId, enabled: true, port: 0 })
    const credential = f.host.credentialForN8n()
    await f.host.stop()
    const path = join(f.directory, 'integrations/n8n', `${connectionId}.credential`)
    writeFileSync(
      path,
      JSON.stringify({ version: 1, encoding: 'plain', value: credential.data.value.slice(7) })
    )
    await f.host.apply(settings)
    expect(f.host.credentialForN8n()).toEqual(credential)
    expect(JSON.parse(readFileSync(path, 'utf8')).encoding).toBe('sealed')
    expect(readFileSync(path, 'utf8')).not.toContain(credential.data.value.slice(7))
  })
})
