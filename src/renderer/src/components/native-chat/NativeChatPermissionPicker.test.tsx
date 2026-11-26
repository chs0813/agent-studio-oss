// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  NativeChatPermissionPicker,
  nativeChatPermissionOptions,
  withoutNativeChatPermissionOptions
} from './NativeChatPermissionPicker'
import type { SessionOptionDescriptor } from '../../../../shared/native-chat-session-options'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)

const cases = [
  [
    'Claude',
    'permissionMode',
    ['manual', 'auto', 'acceptEdits', 'dontAsk', 'plan', 'bypassPermissions']
  ],
  [
    'Grok',
    'permissionMode',
    ['default', 'auto', 'acceptEdits', 'dontAsk', 'plan', 'bypassPermissions']
  ],
  ['Codex', 'approvalPolicy', ['untrusted', 'on-request', 'never', 'granular']],
  ['Hermes', 'permissionMode', ['manual', 'smart', 'off']],
  ['OpenClaw', 'elevated_level', ['off', 'on', 'ask', 'full']],
  ['Antigravity', 'acpMode', ['default', 'accept-edits', 'turbo']]
] as const

describe('Studio permission selection', () => {
  for (const [provider, id, choices] of cases) {
    it(`lets the user select every ${provider} native policy directly`, async () => {
      const descriptor: SessionOptionDescriptor = {
        id,
        label: 'Permissions',
        category: 'mode',
        transport: 'agent-session',
        valueSource: 'unknown',
        settable: true,
        kind: { type: 'select', choices: choices.map((value) => ({ value, label: value })) }
      }
      const setOption = vi.fn(async () => ({ snapshot: [descriptor] }))
      const surface = {
        subscribe: () => () => {},
        getSnapshot: () => [descriptor],
        setOption,
        invokeAction: vi.fn(async () => ({ snapshot: [descriptor] }))
      }
      render(
        <NativeChatPermissionPicker surface={surface} snapshot={[descriptor]} isWorking={false} />
      )
      for (let index = 0; index < choices.length; index++) {
        fireEvent.pointerDown(screen.getByRole('button', { name: 'Permissions' }), {
          button: 0,
          ctrlKey: false
        })
        const rows = await screen.findAllByRole('menuitemradio')
        expect(rows).toHaveLength(choices.length)
        expect(screen.queryByText('Follow native settings')).toBeNull()
        fireEvent.click(rows[index])
        await waitFor(() => expect(setOption).toHaveBeenLastCalledWith(id, choices[index]))
        await waitFor(() => expect(screen.queryAllByRole('menuitemradio')).toHaveLength(0))
      }
    })
  }

  it('discloses Hermes profile scope and disables changes during an active turn', async () => {
    const option: SessionOptionDescriptor = {
      id: 'permissionMode',
      label: 'Permissions',
      description: 'Applies to all sessions in this Hermes profile.',
      category: 'mode',
      transport: 'agent-session',
      valueSource: 'reported',
      settable: true,
      kind: {
        type: 'select',
        currentValue: 'manual',
        choices: [{ value: 'smart', label: 'smart' }]
      }
    }
    const setOption = vi.fn(async () => ({ snapshot: [option] }))
    render(
      <NativeChatPermissionPicker
        surface={{
          subscribe: () => () => {},
          getSnapshot: () => [option],
          setOption,
          invokeAction: vi.fn(async () => ({ snapshot: [option] }))
        }}
        snapshot={[option]}
        isWorking
      />
    )
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Permissions' }), {
      button: 0,
      ctrlKey: false
    })
    expect(await screen.findByText('Applies to all sessions in this Hermes profile.')).toBeTruthy()
    const row = screen.getByRole('menuitemradio')
    expect(row.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(row)
    expect(setOption).not.toHaveBeenCalled()
  })

  it('uses an ACP mode list as the permission control only without a dedicated one', () => {
    const option = (id: string): SessionOptionDescriptor => ({
      id,
      label: id,
      category: 'mode',
      transport: 'agent-session',
      valueSource: 'reported',
      settable: true,
      kind: { type: 'select', currentValue: 'a', choices: [{ value: 'a', label: 'a' }] }
    })
    const agy = [option('model'), option('acpMode')]
    expect(nativeChatPermissionOptions(agy).map((o) => o.id)).toEqual(['acpMode'])
    expect(withoutNativeChatPermissionOptions(agy).map((o) => o.id)).toEqual(['model'])
    const grok = [option('acpMode'), option('permissionMode')]
    expect(nativeChatPermissionOptions(grok).map((o) => o.id)).toEqual(['permissionMode'])
    expect(withoutNativeChatPermissionOptions(grok).map((o) => o.id)).toEqual(['acpMode'])
  })
})
