import { describe, expect, it, vi } from 'vitest'
import { roomToolFixture } from './room-v2-agent-tool.fixture'
import * as nativeCallers from './room-v2-native-tool-caller'

async function captureScope(f: Awaited<ReturnType<typeof roomToolFixture>>) {
  let scope: Awaited<ReturnType<typeof nativeCallers.resolveRoomNativeToolCaller>> | undefined
  const original = nativeCallers.resolveRoomNativeToolCaller
  const spy = vi
    .spyOn(nativeCallers, 'resolveRoomNativeToolCaller')
    .mockImplementation(async (...args) => {
      scope = await original(...args)
      return scope
    })
  try {
    const result = await f.peer.call(f.session('a'), 'room_get_context', {})
    expect(result.success).toBe(true)
    if (!scope) {
      throw new Error('fixture_scope_missing')
    }
    return scope
  } finally {
    spy.mockRestore()
  }
}

describe('Room native tool caller freshness', () => {
  it.each(['transport', 'runtimeId', 'sessionId', 'turnId'] as const)(
    'rejects a running receipt with substituted %s at ingress',
    async (field) => {
      const f = await roomToolFixture()
      const wake = f.kernel.listWakeRequests()[0]!
      const receipt = f.kernel.getWakeReceipt(wake.wakeId)!
      const read = f.kernel.getWakeReceipt.bind(f.kernel)
      const spy = vi.spyOn(f.kernel, 'getWakeReceipt').mockImplementation((id) =>
        id === wake.wakeId
          ? {
              ...receipt,
              executionRef: {
                ...receipt.executionRef!,
                [field]: field === 'transport' ? 'pty' : 'substituted'
              }
            }
          : read(id)
      )
      try {
        const result = await f.peer.call(f.session('a'), 'room_get_context', {})
        expect(result.success).toBe(false)
        expect(result.contentItems[0].text).toBe('room_agent_tool_turn_denied')
        expect(f.runtime.repository.countAgentRequests('room-a', 'grant-a')).toBe(0)
      } finally {
        spy.mockRestore()
      }
    }
  )

  it.each(['wakeId', 'targetAgentId', 'attempt', 'coalescedWakeId'] as const)(
    'rejects a running receipt with substituted %s ownership',
    async (field) => {
      const f = await roomToolFixture()
      const wake = f.kernel.listWakeRequests()[0]!
      const receipt = f.kernel.getWakeReceipt(wake.wakeId)!
      const read = f.kernel.getWakeReceipt.bind(f.kernel)
      const spy = vi
        .spyOn(f.kernel, 'getWakeReceipt')
        .mockImplementation((id) =>
          id === wake.wakeId
            ? { ...receipt, [field]: field === 'attempt' ? 2 : 'substituted' }
            : read(id)
        )
      try {
        expect((await f.peer.call(f.session('a'), 'room_get_context', {})).success).toBe(false)
      } finally {
        spy.mockRestore()
      }
    }
  )

  it.each(['capability', 'member', 'binding', 'claim', 'turn', 'runtime', 'session'] as const)(
    'revokes an issued scope after %s changes',
    async (change) => {
      const f = await roomToolFixture()
      const scope = await captureScope(f)
      expect(scope.isCurrent()).toBe(true)
      const binding = f.runtime.repository.getConversationBinding('room-a', 'a')!
      const wake = f.kernel.listWakeRequests()[0]!
      const receipt = f.kernel.getWakeReceipt(wake.wakeId)!
      let restore = () => {}
      if (change === 'capability') {
        f.runtime.repository.putConversationBinding({
          ...binding,
          capabilityEpoch: binding.capabilityEpoch + 1
        })
      } else if (change === 'binding') {
        f.runtime.repository.putConversationBinding({ ...binding, status: 'stale' })
      } else if (change === 'member') {
        const member = f.runtime.repository.listMembers('room-a').find((m) => m.agentId === 'a')!
        f.runtime.repository.putMember({
          ...member,
          status: 'left',
          leftAt: new Date().toISOString()
        })
      } else if (change === 'claim') {
        const read = f.runtime.repository.getConversationCreation.bind(f.runtime.repository)
        const spy = vi
          .spyOn(f.runtime.repository, 'getConversationCreation')
          .mockImplementation((room, agent) => {
            const current = read(room, agent)
            return current && agent === 'a' ? { ...current, claimId: 'substituted' } : current
          })
        restore = () => spy.mockRestore()
      } else {
        const field =
          change === 'turn' ? 'turnId' : change === 'runtime' ? 'runtimeId' : 'sessionId'
        const read = f.kernel.getWakeReceipt.bind(f.kernel)
        const spy = vi.spyOn(f.kernel, 'getWakeReceipt').mockImplementation((id) =>
          id === wake.wakeId
            ? {
                ...receipt,
                executionRef: { ...receipt.executionRef!, [field]: 'substituted' }
              }
            : read(id)
        )
        restore = () => spy.mockRestore()
      }
      try {
        expect(scope.isCurrent()).toBe(false)
      } finally {
        restore()
      }
    }
  )

  it('rechecks scope after the async resolver returns, even for context reads', async () => {
    const f = await roomToolFixture()
    const original = nativeCallers.resolveRoomNativeToolCaller
    const spy = vi
      .spyOn(nativeCallers, 'resolveRoomNativeToolCaller')
      .mockImplementation(async (...args) => {
        const scope = await original(...args)
        const binding = f.runtime.repository.getConversationBinding('room-a', 'a')!
        f.runtime.repository.putConversationBinding({
          ...binding,
          capabilityEpoch: binding.capabilityEpoch + 1
        })
        return scope
      })
    try {
      const result = await f.peer.call(f.session('a'), 'room_get_context', {})
      expect(result.success).toBe(false)
      expect(result.contentItems[0].text).toBe('room_agent_tool_turn_denied')
    } finally {
      spy.mockRestore()
    }
  })

  it('allows harmless watermark progress without invalidating the current turn', async () => {
    const f = await roomToolFixture()
    const scope = await captureScope(f)
    const binding = f.runtime.repository.getConversationBinding('room-a', 'a')!
    f.runtime.repository.putConversationBinding({
      ...binding,
      lastDeliveredSequence: binding.lastDeliveredSequence + 1
    })
    expect(scope.isCurrent()).toBe(true)
  })
})
