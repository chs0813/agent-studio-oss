import { expect, it } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { openClawSnapshotLaunch, readOpenClawContextSnapshot } from './openclaw-context-snapshot'

it.skipIf(process.env.ORCA_REAL_OPENCLAW_CONTEXT_TEST !== '1')(
  'reads fresh context occupancy for the exact existing local session without sending a prompt',
  async () => {
    const listed = await runProcess({
      ...openClawSnapshotLaunch('main'),
      timeoutMs: 20_000,
      maxOutputBytes: 128 * 1024
    })
    expect(listed.code).toBe(0)
    expect(listed.stdout.length).toBeGreaterThan(0)
    const parsed: unknown = JSON.parse(listed.stdout)
    if (!parsed || typeof parsed !== 'object' || !('sessions' in parsed)) {
      throw new Error('openclaw_context_test_missing_sessions')
    }
    const rows = parsed.sessions
    if (!Array.isArray(rows) || typeof rows[0]?.key !== 'string') {
      throw new Error('openclaw_context_test_missing_session')
    }
    const context = await readOpenClawContextSnapshot({
      agent: 'openclaw',
      sessionId: rows[0].key
    })
    expect(context).toMatchObject({
      measurement: 'current_context',
      source: 'openclaw_sessions_cli',
      providerExact: false
    })
    expect(context?.contextWindowTokens).toBeGreaterThan(0)
  },
  30_000
)
