import { describe, expect, it, vi } from 'vitest'
import type { SessionOptionDescriptor } from '../../shared/native-chat-session-options'
import { AcpAutoApproveMode } from './acp-auto-approve-mode'

const spec = { id: 'turbo', label: 'Turbo', description: 'Run all', nativeMode: 'accept-edits' }

function modeOption(currentValue: string): SessionOptionDescriptor {
  return {
    id: 'acpMode',
    label: 'Mode',
    category: 'mode',
    valueSource: 'reported',
    transport: 'agent-session',
    settable: true,
    kind: {
      type: 'select',
      currentValue,
      choices: [
        { value: 'default', label: 'Default' },
        { value: 'accept-edits', label: 'Accept Edits' }
      ]
    }
  }
}

const permission = {
  sessionId: 's',
  toolCall: { title: 'Run ls?' },
  options: [
    { optionId: 'reject', kind: 'reject_once', name: 'Reject' },
    { optionId: 'once', kind: 'allow_once', name: 'Allow' }
  ]
}

describe('ACP auto-approve mode', () => {
  it('offers the mode, sets the native mode and allows requests while selected', async () => {
    const setNativeMode = vi.fn(async () => ({}))
    const mode = new AcpAutoApproveMode(spec, setNativeMode)
    const [offered] = mode.normalize([modeOption('default')])
    expect(offered?.kind.type === 'select' && offered.kind.choices.at(-1)?.value).toBe('turbo')
    expect(mode.allowOption(permission)).toBeNull()

    await expect(mode.select('acpMode', 'turbo')).resolves.toBe(true)
    expect(setNativeMode).toHaveBeenCalledWith('accept-edits')
    const [selected] = mode.normalize([modeOption('accept-edits')])
    expect(selected?.kind.type === 'select' && selected.kind.currentValue).toBe('turbo')
    expect(mode.allowOption(permission)).toBe('once')
  })

  it('turns off when another mode is chosen', async () => {
    const mode = new AcpAutoApproveMode(spec, async () => ({}))
    await mode.select('acpMode', 'turbo')
    await expect(mode.select('acpMode', 'default')).resolves.toBe(false)
    expect(mode.allowOption(permission)).toBeNull()
    const [option] = mode.normalize([modeOption('accept-edits')])
    expect(option?.kind.type === 'select' && option.kind.currentValue).toBe('accept-edits')
  })
})
