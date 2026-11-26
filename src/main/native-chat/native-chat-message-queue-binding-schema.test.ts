import { describe, expect, it } from 'vitest'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { bindingSchema } from './native-chat-message-queue-schema'

describe('native chat queue binding schema', () => {
  it('accepts every field a send admission can put on the binding', () => {
    const binding: Required<NativeSessionBinding> = {
      agent: 'codex',
      sessionId: 'thread-1',
      sourceSessionId: 'thread-0',
      managedAgentId: 'agent-1',
      agentInstanceId: null,
      model: 'gpt-5',
      effort: 'high',
      workspaceId: 'repo-1::/tmp/repo',
      cwd: '/tmp/repo',
      transcriptPath: null
    }
    expect(bindingSchema.safeParse(binding).success).toBe(true)
  })

  it('still rejects keys the binding type does not declare', () => {
    const result = bindingSchema.safeParse({ agent: 'codex', sessionId: 's', extra: 1 })
    expect(result.success).toBe(false)
  })
})
