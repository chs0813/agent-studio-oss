import { resolve } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { easelContentResultSchema } from '../../shared/media/easel-content-results'
import { executeEaselStudioDoctor } from './easel-studio-doctor-operation'
import type { EaselStudioDoctorSnapshot } from './easel-studio-doctor'

const mocks = vi.hoisted(() => ({ execute: vi.fn() }))
vi.mock('./easel-module-execution', () => ({ executeEaselModule: mocks.execute }))
const snapshot: EaselStudioDoctorSnapshot = {
  graphReady: true,
  hookListener: true,
  nativeHost: { enabled: false, listening: false },
  engine: { configured: false, connected: null },
  queue: null,
  cliPresence: { codex: 'found' },
  agentStates: { codex: ['waiting'] }
}
const base = {
  workspace: { name: 'workspace' },
  module: 'easel.content',
  sourceHashes: { 'persona.py': 'a'.repeat(64), 'templates.py': 'b'.repeat(64) },
  value: {
    kind: 'environment_doctor',
    scope: 'selected_studio_dependencies',
    status: 'passed',
    checks: [{ id: 'media.python', status: 'passed', detail: 'Python available' }],
    agentStates: [],
    taskExecutionVerified: false
  }
}
const options = {
  bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
  resolveContext: async () => context
}
const context = { path: '/workspace', executionHostId: 'local' as const }
beforeEach(() => {
  mocks.execute.mockReset().mockResolvedValue(structuredClone(base))
})

it('combines actual host facts with the selected media owner and preserves failed prerequisites', async () => {
  const readStudioDoctor = vi.fn().mockResolvedValue({ ...snapshot, hookListener: false })
  const media = { operation: 'environment.check' as const, capabilities: ['video.run' as const] }
  const result = easelContentResultSchema.parse(
    await executeEaselStudioDoctor({ ...options, readStudioDoctor }, context, {
      operation: 'environment.doctor',
      systems: ['codex'],
      media
    })
  )
  expect(mocks.execute).toHaveBeenCalledWith(expect.anything(), context, 'content_bridge.py', {
    operation: 'environment.doctor',
    media
  })
  expect(readStudioDoctor).toHaveBeenCalledWith(context, ['codex'])
  expect(result.value).toMatchObject({
    kind: 'environment_doctor',
    status: 'failed',
    agentStates: [{ system: 'codex', states: ['waiting'], source: 'hook_server_cache' }]
  })
})
it('does not replace a remote execution host with local probes or infer process exit', async () => {
  const readStudioDoctor = vi.fn()
  const result = await executeEaselStudioDoctor(
    { ...options, readStudioDoctor },
    { ...context, executionHostId: 'ssh:host' },
    { operation: 'environment.doctor', systems: ['codex'] }
  )
  expect(easelContentResultSchema.parse(result).value).toMatchObject({
    kind: 'environment_doctor',
    status: 'unverifiable'
  })
  expect(mocks.execute).not.toHaveBeenCalled()
  expect(readStudioDoctor).not.toHaveBeenCalled()
})
it('retains missing host facts and Python failure as unverifiable rather than a green doctor', async () => {
  mocks.execute.mockRejectedValue(new Error('private raw subprocess output must stay private'))
  const result = await executeEaselStudioDoctor(options, context, {
    operation: 'environment.doctor'
  })
  expect(easelContentResultSchema.parse(result).value).toMatchObject({
    kind: 'environment_doctor',
    status: 'unverifiable'
  })
  expect(JSON.stringify(result)).not.toContain('private raw')
})
