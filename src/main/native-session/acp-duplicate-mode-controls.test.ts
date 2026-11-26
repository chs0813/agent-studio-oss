import { describe, expect, it, vi } from 'vitest'
import { AcpAutoApproveMode } from './acp-auto-approve-mode'
import { AcpSessionControls } from './acp-session-controls'

const modes = [
  { id: 'default', name: 'Default' },
  { id: 'accept-edits', name: 'Accept edits' },
  { id: 'auto', name: 'Auto' }
]

// What `agy acp` 1.5 answers session/new with: its modes as ACP modes and again as a config option.
const agySession = {
  modes: { currentModeId: 'auto', availableModes: modes },
  configOptions: [
    {
      id: 'mode',
      name: 'Mode',
      category: 'mode',
      type: 'select',
      currentValue: 'auto',
      options: modes.map((mode) => ({ value: mode.id, name: mode.name }))
    }
  ]
}

function controls() {
  const request = vi.fn(async (_method: string, _params: Record<string, unknown>) => ({}))
  const turbo = new AcpAutoApproveMode(
    { id: 'turbo', label: 'Turbo', description: 'Run all', nativeMode: 'accept-edits' },
    (modeId) => request('session/set_mode', { modeId })
  )
  const subject = new AcpSessionControls(
    { agent: 'antigravity', sessionId: 's' },
    {
      request,
      sessionId: () => 's',
      busy: () => false,
      exposeModes: true,
      normalizeOptions: (options) => turbo.normalize(options),
      setOverride: (id, value) => turbo.select(id, value),
      changed: vi.fn()
    }
  )
  subject.remember(agySession)
  return { subject, request }
}

describe('a server that reports its modes twice', () => {
  it('keeps one mode picker, the one that offers Turbo', async () => {
    const { subject, request } = controls()
    const pickers = subject.read().options.filter((option) => option.category === 'mode')
    expect(pickers.map((option) => option.id)).toEqual(['acpMode'])
    const [mode] = pickers
    expect(mode?.kind.type === 'select' && mode.kind.choices.map((choice) => choice.value)).toEqual(
      ['default', 'accept-edits', 'auto', 'turbo']
    )
    const after = await subject.set('acpMode', 'turbo')
    expect(request).toHaveBeenCalledWith('session/set_mode', { modeId: 'accept-edits' })
    const selected = after.options.find((option) => option.id === 'acpMode')
    expect(selected?.kind.type === 'select' && selected.kind.currentValue).toBe('turbo')
  })
})
