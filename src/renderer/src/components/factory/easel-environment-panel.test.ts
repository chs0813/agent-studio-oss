// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  content: vi.fn(),
  call: vi.fn(),
  runAction: vi.fn(async (_id: string, _status: string, handler: () => Promise<void>) => handler()),
  actions: new Map<string, () => Promise<void>>()
}))
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    content: mocks.content,
    call: mocks.call,
    element: (id: string) => document.getElementById(id),
    option: (value: string, textContent: string) =>
      Object.assign(document.createElement('option'), { value, textContent }),
    bindAction: (id: string, _status: string, handler: () => Promise<void>) =>
      mocks.actions.set(id, handler),
    runAction: mocks.runAction
  })
)

afterEach(() => {
  document.body.replaceChildren()
  mocks.content.mockReset()
  mocks.call.mockReset()
  mocks.actions.clear()
  mocks.runAction.mockClear()
  vi.resetModules()
})

async function loadPanel() {
  const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
  document.body.innerHTML = readFileSync(join(root, 'service-panel.html'), 'utf8')
  return import(join(root, 'service-panel.js'))
}

it.each(['verified', 'failed'])(
  'checks WeChat API credentials without including field values and shows %s',
  async (status) => {
    const panel = await loadPanel()
    mocks.call.mockResolvedValue({
      ok: true,
      value: {
        groups: [
          {
            skill: 'skill-wechat-publisher',
            label: 'WeChat',
            configured: true,
            settings: [],
            providers: [
              {
                name: 'WeChat API',
                keys: [
                  {
                    env: 'WECHAT_APP_SECRET',
                    label: 'AppSecret',
                    secret: true,
                    required: true,
                    configured: true,
                    choices: []
                  }
                ]
              }
            ]
          }
        ]
      }
    })
    await panel.refreshServices()
    select('service-group', 'skill-wechat-publisher')
    document.getElementById('service-group')?.dispatchEvent(new Event('change'))
    mocks.content.mockResolvedValue({
      status,
      message:
        status === 'verified'
          ? 'API credentials verified'
          : 'Check credentials, IP allowlist and network',
      checkedAt: '2026-10-14T00:00:00Z'
    })
    document.getElementById('wechat-account-check')?.click()
    await vi.waitFor(() =>
      expect(document.getElementById('wechat-account-result')?.textContent).toContain('2026-10-14')
    )
    expect(mocks.content).toHaveBeenCalledExactlyOnceWith('accounts.wechat.check')
    expect(document.getElementById('wechat-account-result')?.getAttribute('role')).toBe(
      status === 'failed' ? 'alert' : 'status'
    )
    expect(document.querySelector<HTMLInputElement>('#service-WECHAT_APP_SECRET')?.value).toBe('')
  }
)

it('uses the same media request in doctor and shows unavailable host facts without a green result', async () => {
  await loadPanel()
  select('doctor-systems', 'codex,grok')
  const media = document.querySelector<HTMLInputElement>('#doctor-media')
  if (!media) {
    throw new Error('Missing doctor media selection')
  }
  media.checked = true
  select('environment-capability', 'video.run,motion.render|remotion')
  mocks.content.mockResolvedValue({
    kind: 'environment_doctor',
    status: 'unverifiable',
    checks: [
      { id: 'studio.n8n-engine', status: 'unverifiable', detail: 'Owner connection unavailable' }
    ],
    agentStates: [],
    taskExecutionVerified: false
  })
  await mocks.actions.get('doctor-check')?.()
  expect(mocks.content).toHaveBeenCalledExactlyOnceWith('environment.doctor', {
    systems: ['codex', 'grok'],
    media: {
      operation: 'environment.check',
      capabilities: ['video.run', 'motion.render'],
      renderer: 'remotion'
    }
  })
  expect(document.getElementById('doctor-status')?.getAttribute('role')).toBe('alert')
  expect(document.getElementById('doctor-result')?.textContent).toContain(
    'Owner connection unavailable'
  )
})

it('does not request media probes when they are not selected in doctor', async () => {
  await loadPanel()
  select('doctor-systems', 'codex')
  mocks.content.mockResolvedValue({
    kind: 'environment_doctor',
    status: 'passed',
    checks: [],
    agentStates: [],
    taskExecutionVerified: false
  })
  await mocks.actions.get('doctor-check')?.()
  expect(mocks.content).toHaveBeenCalledExactlyOnceWith('environment.doctor', {
    systems: ['codex']
  })
  expect(document.getElementById('doctor-status')?.textContent).toContain('未执行 Agent 业务')
})

function select(id: string, value: string) {
  const field = document.getElementById(id)
  if (!(field instanceof HTMLSelectElement || field instanceof HTMLInputElement)) {
    throw new Error(`Missing field ${id}`)
  }
  field.value = value
}

describe('Easel selected media checks', () => {
  it.each([
    { renderer: 'remotion', asr: false },
    { renderer: 'remotion', asr: true },
    { renderer: 'hyperframes', asr: false },
    { renderer: 'hyperframes', asr: true }
  ])(
    'checks a video workflow with its selected renderer and transcription supply: %s',
    async ({ renderer, asr }) => {
      await loadPanel()
      const capabilities = ['video.run', 'motion.render', ...(asr ? ['asr.run'] : [])]
      select('environment-capability', `${capabilities.join(',')}|${renderer}`)
      select('environment-model', 'small')
      mocks.content.mockResolvedValue({
        pythonExecutable: '/host/python3',
        checks: [
          {
            name: asr ? 'asr.model' : 'motion.runtime',
            status: asr ? 'failed' : 'passed',
            detail: asr ? 'small: local model missing' : 'Installed renderer'
          }
        ]
      })
      await mocks.actions.get('environment-check')?.()
      expect(mocks.content).toHaveBeenCalledExactlyOnceWith('environment.check', {
        capabilities,
        renderer,
        ...(asr ? { model: 'small' } : {})
      })
      expect(document.getElementById('environment-status')?.getAttribute('role')).toBe(
        asr ? 'alert' : 'status'
      )
      if (!asr) {
        expect(document.getElementById('environment-result')?.textContent).toContain(
          '未选用，已跳过'
        )
      }
      expect(mocks.call).not.toHaveBeenCalled()
    }
  )

  it('opens the service group requested by the skill library', async () => {
    const view = await loadPanel()
    const selection = document.querySelector<HTMLSelectElement>('#service-group')
    if (!selection) {
      throw new Error('Missing service group')
    }
    selection.dataset.requestedSkill = 'ai-video-gen'
    mocks.call.mockResolvedValue({
      ok: true,
      value: {
        groups: ['ai-image-gen', 'ai-video-gen'].map((skill) => ({
          skill,
          label: skill,
          configured: false,
          settings: [],
          providers: []
        }))
      }
    })
    await view.refreshServices()
    expect(selection.value).toBe('ai-video-gen')
    expect(selection.dataset.requestedSkill).toBeUndefined()
    expect(document.querySelector('#service-readiness')?.textContent).toContain('缺少必填项')
  })

  it('retains the requested group when the configuration owner cannot be read', async () => {
    const view = await loadPanel()
    const selection = document.querySelector<HTMLSelectElement>('#service-group')
    if (!selection) {
      throw new Error('Missing service group')
    }
    selection.dataset.requestedSkill = 'ai-video-gen'
    mocks.call.mockResolvedValue({ ok: false, error: 'Unavailable' })
    await expect(view.refreshServices()).rejects.toThrow('Unavailable')
    expect(selection.dataset.requestedSkill).toBe('ai-video-gen')
  })

  it('reports missing ASR supply through the shared read operation without claiming success', async () => {
    await loadPanel()
    select('environment-capability', 'asr.run')
    select('environment-model', 'small')
    mocks.content.mockResolvedValue({
      pythonExecutable: '/host/python3',
      checks: [{ name: 'asr.model', status: 'failed', detail: 'small: local model missing' }]
    })
    await mocks.actions.get('environment-check')?.()
    expect(mocks.content).toHaveBeenCalledExactlyOnceWith('environment.check', {
      capabilities: ['asr.run'],
      model: 'small'
    })
    expect(document.getElementById('environment-result')?.textContent).toContain(
      'small: local model missing'
    )
    expect(document.getElementById('environment-status')?.getAttribute('role')).toBe('alert')
    expect(document.getElementById('environment-status')?.textContent).toContain(
      'prerequisite checks failed'
    )
    expect(mocks.call).not.toHaveBeenCalled()
  })

  it('checks the selected renderer and omits unrelated ASR configuration', async () => {
    await loadPanel()
    select('environment-capability', 'motion.render|remotion')
    select('environment-model', 'not-used')
    mocks.content.mockResolvedValue({
      pythonExecutable: '/host/python3',
      checks: [{ name: 'motion.runtime', status: 'passed', detail: 'No render performed' }]
    })
    await mocks.actions.get('environment-check')?.()
    expect(mocks.content).toHaveBeenCalledExactlyOnceWith('environment.check', {
      capabilities: ['motion.render'],
      renderer: 'remotion'
    })
    expect(document.getElementById('environment-status')?.textContent).toContain(
      'Selected prerequisites passed'
    )
    expect(mocks.call).not.toHaveBeenCalled()
  })
})
