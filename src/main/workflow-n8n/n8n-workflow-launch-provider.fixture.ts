import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { ArtifactRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import { codexNotificationEvent } from '../native-session/codex-app-server-protocol'
import { workflowLaunchSource } from './n8n-workflow-launch.fixture'

export type WorkflowLaunchAcceptanceProvider = {
  binding: NativeSessionBinding
  agent: ManagedAgentInstance
  adapter: NativeSessionAdapter
  readOutput(): Promise<{
    messages: readonly NativeChatMessage[]
    artifactRefs: readonly ArtifactRef[]
  }>
  source: ReturnType<typeof workflowLaunchSource>
  timeoutMs: number | null
  sends(): number
  verify(): Promise<{
    artifactSha256: string
    additionalArtifactSha256?: readonly string[]
    evidence: unknown
  }>
  live: boolean
  close(): Promise<void>
}

/** Only a lifecycle fixture. Its four-byte file is not a valid image. */
export function createWorkflowLaunchFixtureProvider(
  directory: string,
  createReply?: (prompt: string) => Promise<string>
): WorkflowLaunchAcceptanceProvider {
  const binding = {
    agent: 'codex',
    managedAgentId: 'existing',
    sessionId: 'original',
    cwd: directory
  }
  const bytes = Buffer.from([137, 80, 78, 71])
  const artifactSha256 = `sha256:${createHash('sha256').update(bytes).digest('hex')}`
  let text = `[image](${join(directory, 'image.png')})`
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  let sends = 0
  const turnId = () => (sends <= 1 ? 'original-turn' : `original-turn-${sends}`)
  const replyId = () => (sends <= 1 ? 'original-reply' : `original-reply-${sends}`)
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer,
    resume: async () => ({ runtimeSessionId: 'fixture', messages: [] }),
    send: async (_binding, prompt) => {
      sends++
      if (createReply) {
        text = await createReply(prompt)
      } else {
        await writeFile(join(directory, 'image.png'), bytes)
      }
      const event = codexNotificationEvent(
        {
          method: 'item/completed',
          params: {
            turnId: turnId(),
            item: { type: 'agentMessage', id: replyId(), phase: 'final_answer', text }
          }
        },
        binding,
        turnId(),
        new Map()
      )
      if (!event || (!createReply && !event.artifactRefs?.length)) {
        throw new Error('fixture_artifact_missing')
      }
      listeners.forEach((listener) => listener(event))
      listeners.forEach((listener) =>
        listener({
          binding,
          lifecycle: {
            turnId: turnId(),
            state: 'completed',
            timestamp: Date.now()
          }
        })
      )
      return { turnId: turnId() }
    },
    abort: async () => {},
    close: async () => {},
    onEvent: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
  const now = new Date().toISOString()
  return {
    binding,
    adapter,
    live: false,
    // The durable receipt Wait is 65 seconds; allow one interval and engine I/O.
    timeoutMs: 90_000,
    agent: {
      id: 'existing',
      system: 'codex',
      displayName: 'Fixture only',
      workspaceId: 'workspace',
      workspacePath: directory,
      createdAt: now,
      lastOpenedAt: now,
      tabId: null,
      providerSession: { key: 'session_id', id: 'original' }
    },
    source: workflowLaunchSource(),
    sends: () => sends,
    readOutput: async () => ({
      messages: [
        {
          id: replyId(),
          role: 'assistant',
          timestamp: 1,
          source: 'transcript',
          turnId: turnId(),
          phase: 'final_answer',
          blocks: [{ type: 'text', text }]
        }
      ],
      artifactRefs: []
    }),
    verify: async () => ({
      artifactSha256,
      evidence: { validImage: false, fixtureBytes: bytes.length }
    }),
    close: async () => {}
  }
}
