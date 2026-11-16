import { RoomV2NativeRecovery } from '../room-v2/room-v2-native-recovery'
import { expect, it, vi } from 'vitest'
import { roomToolFixture } from '../room-v2/room-v2-agent-tool.fixture'
import { renewAgentRoomConversations } from './studio-agent-workspace-room-renewal'
import { fixture, NOW } from '../room-v2/room-v2-native-delivery.fixture'
import { RoomV2NativeConversations } from '../room-v2/room-v2-native-conversations'
import { RoomV2NativeDelivery } from '../room-v2/room-v2-native-delivery'
import { renewRoomMemberConversation } from '../room-v2/room-v2-member-renewal'

const settle = () => new Promise((resolve) => setTimeout(resolve, 150))

it('renews the Rooms where the agent has a conversation, so the next one opens in the new workspace', async () => {
  const f = await roomToolFixture()
  f.peer.complete(f.session('a'), '收到')
  await settle()
  expect(f.runtime.repository.getConversationBinding('room-a', 'a')).not.toBeNull()
  expect(renewAgentRoomConversations(f.runtime, 'a')).toEqual({ renewed: ['room-a'], busy: [] })
  expect(f.runtime.repository.getConversationBinding('room-a', 'a')).toBeNull()
  expect(f.runtime.repository.getConversationCreation('room-a', 'a')).toBeNull()
})

it('skips agents without a conversation and reports a busy member instead of failing', async () => {
  const f = await roomToolFixture()
  expect(renewAgentRoomConversations(f.runtime, 'nobody')).toEqual({ renewed: [], busy: [] })
  expect(renewAgentRoomConversations(f.runtime, 'a')).toEqual({ renewed: [], busy: ['room-a'] })
})

it.each(['bound', 'creation-only'] as const)(
  'delivers the next message in the new directory after renewing a %s conversation',
  async (state) => {
    const f = fixture()
    let cwd: string = f.resolveContext().cwd
    const conversations = new RoomV2NativeConversations(f.repository, {
      adapters: new Map([['hermes', f.adapter]]),
      resolveContext: () => ({ ...f.resolveContext(), cwd }),
      now: () => new Date(NOW)
    })
    const service = new RoomV2NativeDelivery({
      settleExitedBusyWake: new RoomV2NativeRecovery(f.repository, f.kernel, conversations)
        .settleExitedBusyWake,
      repository: f.repository,
      kernel: f.kernel,
      coordinator: f.coordinator,
      conversations,
      now: () => new Date(NOW)
    })
    try {
      const create = vi.mocked(f.adapter.createSession!)
      create.mockResolvedValue({ runtimeSessionId: 'moved-room', providerSessionId: 'moved-room' })
      if (state === 'bound') {
        create.mockResolvedValueOnce({
          runtimeSessionId: 'old-room',
          providerSessionId: 'old-room'
        })
        await conversations.open('room-a', 'agent-a')
      } else {
        create.mockRejectedValueOnce(new Error('provider creation interrupted'))
        await expect(conversations.open('room-a', 'agent-a')).rejects.toThrow()
        expect(f.repository.getConversationBinding('room-a', 'agent-a')).toBeNull()
      }
      expect(f.repository.getConversationCreation('room-a', 'agent-a')).not.toBeNull()
      cwd = '/tmp/room-test-moved'
      await expect(conversations.open('room-a', 'agent-a')).rejects.toThrow(
        'room_creation_context_conflict'
      )
      expect(
        renewAgentRoomConversations(
          {
            repository: f.repository,
            renewMemberConversation: (roomId, agentId) =>
              renewRoomMemberConversation(f.repository, {
                roomId,
                agentId,
                delivering: false,
                now: new Date(NOW)
              })
          },
          'agent-a'
        )
      ).toEqual({ renewed: ['room-a'], busy: [] })
      vi.mocked(f.adapter.send).mockImplementation(async (binding) => {
        f.emit({ ...f.frame('working'), binding })
        f.emit({ ...f.frame('completed'), binding })
        return { turnId: 'turn-a' }
      })
      const receipt = await service.deliver(f.event)
      expect(receipt.state).toBe('completed')
      expect(f.adapter.send).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: 'moved-room', cwd }),
        expect.any(String),
        undefined
      )
      expect(f.repository.getConversationCreation('room-a', 'agent-a')?.context.cwd).toBe(cwd)
      expect(create).toHaveBeenCalledTimes(2)
    } finally {
      service.close()
    }
  }
)
