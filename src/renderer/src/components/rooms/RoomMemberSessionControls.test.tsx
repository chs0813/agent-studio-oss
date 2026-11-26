// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RoomMemberSessionControls } from './RoomMemberSessionControls'

vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('../native-chat/NativeChatSessionOptionPickers', () => ({
  NativeChatSessionOptionPickers: () => <span>model-picker</span>
}))
vi.mock('../native-chat/NativeChatPermissionPicker', () => ({
  withoutNativeChatPermissionOptions: (options: unknown[]) => options,
  NativeChatPermissionPicker: () => <span>permission-picker</span>
}))
afterEach(() => cleanup())

function mount(binding: unknown) {
  const getControls = vi.fn(async () => ({ options: [] }))
  const memberSession = vi.fn(async () => binding)
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { memberSession }, nativeChat: { getControls } }
  })
  render(<RoomMemberSessionControls roomId="room" agentId="hermes" isWorking={false} />)
  return { memberSession, getControls }
}

describe('a member’s model and permissions in a Room', () => {
  it('reads the member’s own Room session and shows that it applies to this Room only', async () => {
    const binding = { agent: 'hermes', sessionId: 'room-session', managedAgentId: 'hermes' }
    const { memberSession, getControls } = mount(binding)
    expect(await screen.findByText('只影响本群；私聊和其他群不变。')).toBeTruthy()
    expect(memberSession).toHaveBeenCalledWith('room', 'hermes')
    expect(getControls).toHaveBeenCalledWith(binding)
    expect(screen.getByText('model-picker')).toBeTruthy()
  })

  it('explains why there is nothing to set before the member has spoken here', async () => {
    mount(null)
    expect(await screen.findByText(/第一次发言后/)).toBeTruthy()
  })
})
