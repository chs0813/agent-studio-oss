// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import type { SessionOptionDescriptor } from '../../../../shared/native-chat-session-options'
import {
  nativeChatSessionOptionLabel,
  nativeChatOptionsPillTitle,
  nativeChatOptionsPillLabel
} from './native-chat-session-option-labels'
import { isNativeChatPermissionOption } from './NativeChatPermissionPicker'

function option(id: string): SessionOptionDescriptor {
  return {
    id,
    label: id,
    category: 'mode',
    valueSource: 'reported',
    transport: 'agent-session',
    settable: true,
    kind: {
      type: 'select',
      currentValue: 'default',
      choices: [{ value: 'default', label: 'Native default' }]
    }
  }
}

describe('native ACP settings in the unified composer', () => {
  it('uses the shared effort label for the original thought field', () => {
    const thought: SessionOptionDescriptor = {
      ...option('thought_level'),
      category: 'thought_level',
      label: 'Native effort'
    }
    expect(nativeChatOptionsPillTitle([thought])).toBe(
      nativeChatOptionsPillTitle([{ ...thought, id: 'effort' }])
    )
    expect(
      nativeChatOptionsPillLabel([
        { ...thought, kind: { type: 'select', currentValue: undefined, choices: [] } }
      ])
    ).toBe(nativeChatSessionOptionLabel(thought))
    expect(nativeChatSessionOptionLabel(thought)).toBe(
      nativeChatSessionOptionLabel({ ...thought, id: 'effort' })
    )
  })

  it('shows native execution mode and sandbox choices in the permission region', () => {
    expect(isNativeChatPermissionOption(option('mode'))).toBe(true)
    expect(isNativeChatPermissionOption(option('sandbox'))).toBe(true)
    expect(isNativeChatPermissionOption(option('fast'))).toBe(false)
    expect(isNativeChatPermissionOption(option('multitask'))).toBe(false)
  })
})
