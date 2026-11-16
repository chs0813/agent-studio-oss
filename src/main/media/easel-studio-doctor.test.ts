import { expect, it } from 'vitest'
import { studioDoctorHostChecks, type EaselStudioDoctorSnapshot } from './easel-studio-doctor'

const ready: EaselStudioDoctorSnapshot = {
  graphReady: true,
  hookListener: true,
  nativeHost: { enabled: false, listening: false },
  queue: null,
  engine: { configured: false, connected: null },
  cliPresence: { codex: 'found' },
  agentStates: { codex: ['idle'] }
}
it('skips unused systems and disabled services while keeping an idle selected system usable', () => {
  const value = studioDoctorHostChecks(ready, ['codex'])
  expect(value.status).toBe('passed')
  expect(value.checks.find((check) => check.id === 'system.openclaw')?.status).toBe('skipped')
  expect(value.checks.find((check) => check.id === 'studio.n8n-callback')?.status).toBe('skipped')
  expect(value.checks.find((check) => check.id === 'studio.native-queue')?.status).toBe('on_demand')
  expect(value.agentStates).toEqual([
    { system: 'codex', states: ['idle'], source: 'hook_server_cache' }
  ])
})
it.each([
  { hookListener: false },
  { graphReady: false },
  { nativeHost: { enabled: true, listening: false } },
  { queue: { open: false, pending: null } },
  { cliPresence: { codex: 'missing' as const } },
  { engine: { configured: true, connected: false } }
])('reports a required or enabled dependency failure: %j', (change) => {
  expect(studioDoctorHostChecks({ ...ready, ...change }, ['codex']).status).toBe('failed')
})
it('keeps unreachable services and unknown CLI presence unverifiable, not exited', () => {
  const value = studioDoctorHostChecks(
    { ...ready, engine: { configured: true, connected: null }, cliPresence: { codex: 'unknown' } },
    ['codex']
  )
  expect(value.status).toBe('unverifiable')
  expect(value.checks.find((check) => check.id === 'studio.n8n-engine')?.detail).toContain(
    'does not prove its process exited'
  )
})
it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'] as const)(
  'keeps the same read-only, idle-system contract for %s',
  (system) => {
    const value = studioDoctorHostChecks({ ...ready, cliPresence: { [system]: 'found' } }, [system])
    expect(value.checks.find((check) => check.id === `system.${system}`)?.status).toBe('passed')
    expect(value.agentStates).toEqual([
      { system, states: system === 'codex' ? ['idle'] : [], source: 'hook_server_cache' }
    ])
  }
)
it.each([
  { state: 'ready' as const, status: 'passed' },
  { state: 'override' as const, status: 'passed' },
  { state: 'installing' as const, status: 'unverifiable' },
  { state: 'missing' as const, status: 'failed' },
  { state: 'failed' as const, status: 'failed' }
])('reports the managed factory Python environment as $status when $state', ({ state, status }) => {
  const value = studioDoctorHostChecks({ ...ready, factoryPython: { state, detail: state } }, [
    'codex'
  ])
  expect(value.checks.find((check) => check.id === 'factory.python')).toEqual({
    id: 'factory.python',
    status,
    detail: state
  })
})
it('omits the factory Python check when the host does not report one', () => {
  expect(
    studioDoctorHostChecks(ready, ['codex']).checks.some((check) => check.id === 'factory.python')
  ).toBe(false)
})
