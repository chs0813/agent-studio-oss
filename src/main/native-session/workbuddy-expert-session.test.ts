import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkBuddyExpertSession } from './workbuddy-expert-session'

const homes: string[] = []
afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })))
})
async function fixture(request: typeof fetch) {
  const home = await mkdtemp(join(tmpdir(), 'studio-expert-'))
  homes.push(home)
  const pluginDir = join(home, 'experts', 'plugins', 'native-plugin')
  await mkdir(join(pluginDir, '.codebuddy-plugin'), { recursive: true })
  await mkdir(join(pluginDir, 'agents'))
  await writeFile(join(pluginDir, '.codebuddy-plugin/plugin.json'), '{}')
  await writeFile(join(pluginDir, 'agents/original-agent.md'), 'original fixture')
  const session = new WorkBuddyExpertSession(
    {
      pluginDir,
      agentName: 'original-agent',
      marketplace: 'experts',
      pluginId: 'native-plugin@experts'
    },
    request
  )
  return { session, pluginDir }
}

it('authenticates the owned worker and enables the original plugin without persisting model or Agent settings', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ token: 'native-worker-token' }))
    .mockResolvedValueOnce(Response.json({ data: {} }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  const { session, pluginDir } = await fixture(request)
  const port = await session.prepare()
  await session.activate()
  expect(port).toBeGreaterThan(0)
  expect(request.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
    '/api/v1/auth/login',
    '/api/v1/plugins/marketplaces',
    '/api/v1/plugins/switch'
  ])
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({ password: session.password })
  expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toEqual({
    source: join(pluginDir, '../..'),
    name: 'experts'
  })
  expect(request.mock.calls[2][1]?.headers).toMatchObject({
    authorization: 'Bearer native-worker-token',
    'x-codebuddy-request': '1'
  })
  expect(JSON.parse(String(request.mock.calls[2][1]?.body))).toEqual({
    persist: false,
    enable: 'native-plugin@experts',
    sourcePluginId: 'native-plugin@experts',
    agentName: 'original-agent'
  })
})

it('stops before plugin mutation when native worker authentication fails', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 }))
  const { session } = await fixture(request)
  await session.prepare()
  await expect(session.activate()).rejects.toThrow('workbuddy_expert_activation_failed:401')
  expect(request).toHaveBeenCalledTimes(1)
})

it('rejects an unavailable original Agent instead of sending as the default Agent', async () => {
  const request = vi.fn<typeof fetch>()
  const { session, pluginDir } = await fixture(request)
  await rm(join(pluginDir, 'agents/original-agent.md'))
  await expect(session.prepare()).rejects.toThrow()
  expect(request).not.toHaveBeenCalled()
})
