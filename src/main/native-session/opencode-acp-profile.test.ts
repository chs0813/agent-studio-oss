import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AcpAutoApproveMode } from './acp-auto-approve-mode'
import { opencodeAcpProfile } from './opencode-acp-profile'
import { sealStructuredSessionChild } from './structured-session-child-env'

afterEach(() => vi.unstubAllEnvs())

describe('OpenCode ACP profile', () => {
  const binding = {
    agent: 'opencode',
    sessionId: 'ses_test',
    workspaceId: 'worktree-test'
  } as const

  it('uses the CLI with an explicit command and the standard Studio identity', () => {
    vi.stubEnv('ORCA_PANE_KEY', 'old-pane')
    vi.stubEnv('XDG_DATA_HOME', '/agent-data')
    const profile = opencodeAcpProfile('/opt/opencode')
    const launch = profile.launch(binding)

    expect(launch).toMatchObject({ program: '/opt/opencode', args: ['acp'] })
    expect(sealStructuredSessionChild(launch.env ?? process.env, binding)).toMatchObject({
      ORCA_STRUCTURED_SESSION: '1',
      ORCA_AGENT_SESSION_ID: 'ses_test',
      ORCA_AGENT_WORKSPACE_ID: 'worktree-test'
    })
    expect(sealStructuredSessionChild(launch.env ?? process.env, binding)).not.toHaveProperty(
      'ORCA_PANE_KEY'
    )
    expect(profile.owner?.(binding)).toEqual({
      provider: 'opencode',
      home: join('/agent-data', 'opencode'),
      profile: null
    })
    expect(profile.transcriptPath?.(binding.sessionId)).toBe(
      `${join('/agent-data', 'opencode', 'opencode.db')}#ses_test`
    )
    expect(profile.attachmentInput?.image).toBe('provider_content')
  })
})

it('accepts the Studio launch command override', () => {
  vi.stubEnv('ORCA_OPENCODE_ACP_COMMAND', ' /custom/opencode ')
  expect(opencodeAcpProfile().launch({ agent: 'opencode', sessionId: '' }).program).toBe(
    '/custom/opencode'
  )
})

it('only auto-answers permissions after selecting Full access through the ACP mode option', async () => {
  const spec = opencodeAcpProfile().autoApproveMode
  if (!spec) {
    throw new Error('missing OpenCode permission mode')
  }
  const setMode = vi.fn(async () => undefined)
  const mode = new AcpAutoApproveMode(spec, setMode)
  const request = { options: [{ optionId: 'once', kind: 'allow_once' }] }
  expect(mode.allowOption(request)).toBeNull()
  await expect(mode.select('mode', spec.id)).resolves.toBe(true)
  expect(setMode).toHaveBeenCalledWith('build')
  expect(mode.allowOption(request)).toBe('once')
  await expect(mode.select('mode', 'plan')).resolves.toBe(false)
  expect(mode.allowOption(request)).toBeNull()
})
