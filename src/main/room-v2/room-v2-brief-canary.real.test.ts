import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { NativeCliSessionAdapter } from '../native-session/native-cli-session'
import { readNativeSessionOwner } from '../native-session/native-session-owner'
import { generateRoomBriefNative } from './room-v2-brief-native-generation'

describe.runIf(process.env.R22_BRIEF_CANARY === '1')('Room brief native Haiku canary', () => {
  it('measures a tool-free, MCP-free Haiku turn on synthetic public data', async () => {
    const adapter = new NativeCliSessionAdapter('claude', { roomBrief: true })
    const owner = readNativeSessionOwner(adapter, {
      agent: 'claude',
      sessionId: '',
      managedAgentId: 'isolated-brief-canary'
    })
    await adapter.close()
    expect(owner).not.toBeNull()
    if (!owner) {
      throw new Error('room_brief_native_owner_missing')
    }
    const result = await generateRoomBriefNative(
      'isolated-brief-canary',
      'Decisions: retain the legacy session. Open: ticket-1, owner manager. Return a one-sentence brief.',
      () => {},
      owner
    )
    writeFileSync(
      process.env.R22_BRIEF_EVIDENCE_PATH ?? join(tmpdir(), 'r22-b-native-evidence.json'),
      JSON.stringify({
        model: result.model,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        toolCount: result.toolCount,
        mcpCount: result.mcpCount
      })
    )
    console.log(
      'R22_BRIEF_EVIDENCE',
      JSON.stringify({
        model: result.model,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        toolCount: result.toolCount,
        mcpCount: result.mcpCount
      })
    )
    expect(result.model).toMatch(/^claude-haiku-/)
    expect(result.inputTokens).toBeGreaterThan(0)
    expect(result.summary.trim()).not.toBe('')
  }, 90_000)
})
