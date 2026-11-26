import { nativeChatHistoryLimit } from '../../shared/native-chat-history-limit'
import type { AgentType } from '../../shared/native-chat-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { antigravityAcpHome } from '../antigravity-acp/antigravity-acp-install'
import { readAntigravityCliHistory } from './antigravity-cli-sessions'
import { readNativeChatTranscriptCached } from '../native-chat/transcript-read-cache'
import { readNativeChatTranscriptTail } from '../native-chat/transcript-tail-reader'
import { compactArchiveBeforeOffset } from '../../shared/native-chat-compact-boundary'
import { resolveNativeChatTranscriptAgent } from '../../shared/native-chat-agent-support'
import type { ReadTranscriptResult } from '../native-chat/transcript-reader'
import type { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { applyAgentRoundMarks } from '../native-chat/native-chat-agent-round-marks'

export type NativeChatReadSessionArgs = Pick<
  NativeSessionBinding,
  'cwd' | 'managedAgentId' | 'sourceSessionId' | 'agentInstanceId'
> & {
  agent: AgentType
  sessionId: string
  limit?: number
  transcriptPath?: string
  /** Read the archive that ends at this byte offset instead of the live tail. */
  beforeOffset?: number
}

export async function readNativeChatSession(
  args: NativeChatReadSessionArgs,
  adapters: ReadonlyMap<string, NativeSessionAdapter>,
  queue?: Pick<NativeChatMessageQueue, 'list'>
): Promise<ReadTranscriptResult> {
  const result = await readUnmarkedSession(args, adapters, queue)
  // Why: no provider history keeps where an agent woke and began a new round on its own; every
  // system's history passes here, so the boundaries Studio recorded live are restored once.
  return 'messages' in result
    ? { ...result, messages: applyAgentRoundMarks(args.agent, args.sessionId, result.messages) }
    : result
}

async function readUnmarkedSession(
  args: NativeChatReadSessionArgs,
  adapters: ReadonlyMap<string, NativeSessionAdapter>,
  queue?: Pick<NativeChatMessageQueue, 'list'>
): Promise<ReadTranscriptResult> {
  const limit = nativeChatHistoryLimit(args.limit)
  if (args.agent === 'antigravity') {
    // A conversation made in Antigravity's own app or CLI is not in the ACP server's store.
    const cliHistory = await readAntigravityCliHistory(args.sessionId, {
      acpHome: antigravityAcpHome()
    })
    if (cliHistory) {
      return { messages: cliHistory.slice(-limit) }
    }
  }
  if (adapters.get(args.agent)?.historySource === 'adapter') {
    try {
      const adapter = adapters.get(args.agent)
      if (!adapter || (!adapter.resume && args.agent !== 'grok')) {
        return { error: `${args.agent} native session adapter is unavailable` }
      }
      let binding: NativeSessionBinding = {
        agent: args.agent,
        sessionId: args.sessionId,
        transcriptPath: args.transcriptPath,
        ...(args.cwd ? { cwd: args.cwd } : {}),
        ...(args.managedAgentId ? { managedAgentId: args.managedAgentId } : {}),
        ...(args.sourceSessionId ? { sourceSessionId: args.sourceSessionId } : {}),
        ...(args.agentInstanceId ? { agentInstanceId: args.agentInstanceId } : {})
      }
      if (args.agent === 'workbuddy' && queue) {
        const stored = queue.list({ hostKey: 'local', binding }).items.at(-1)?.binding
        if (stored) {
          for (const key of [
            'agent',
            'sessionId',
            'cwd',
            'managedAgentId',
            'sourceSessionId',
            'agentInstanceId'
          ] as const) {
            if (binding[key] != null && binding[key] !== stored[key]) {
              throw new Error('native_session_binding_conflict')
            }
          }
          // History must reopen the persisted child, including lineage omitted by older clients.
          binding = { ...stored, ...binding }
        }
      }
      if (adapter.readHistory) {
        try {
          const history = await adapter.readHistory(binding, limit)
          if (history && (args.agent !== 'openclaw' || history.length > 0)) {
            return { messages: history.slice(-limit) }
          }
        } catch (error) {
          // Hermes HTTP history is authoritative; a rejected read must not start execution recovery.
          if (args.agent === 'hermes') {
            throw error
          }
          // A locked or migrating provider store can fall back to ACP replay.
        }
      }
      // Grok falls back to its native file; history reads must not open a new process.
      if (args.agent !== 'grok' && adapter.resume) {
        const resumed = await adapter.resume(binding)
        return { messages: resumed.messages.slice(-limit) }
      }
    } catch (error) {
      if (args.agent !== 'grok') {
        return { error: error instanceof Error ? error.message : String(error) }
      }
    }
  }
  // Why: a long Claude session is tens to hundreds of MB, and every cold open (each Studio restart
  // empties the parse cache) used to decode all of it to keep the last `limit` messages. The tail
  // read decodes only that window; "load earlier" asks for a larger limit and reads again.
  if (resolveNativeChatTranscriptAgent(args.agent) === 'claude') {
    const tail = await readNativeChatTranscriptTail({
      agent: args.agent,
      sessionId: args.sessionId,
      transcriptPath: args.transcriptPath,
      limit,
      ...(args.beforeOffset !== undefined ? { beforeOffset: args.beforeOffset } : {})
    })
    if (!('messages' in tail)) {
      return tail
    }
    const archiveOffset = compactArchiveBeforeOffset(tail.messages, tail.hasMore, tail.beforeOffset)
    return {
      messages: tail.messages,
      ...(tail.lifecycle ? { lifecycle: tail.lifecycle } : {}),
      ...(args.beforeOffset !== undefined || archiveOffset !== null
        ? { hasMore: tail.hasMore, beforeOffset: tail.beforeOffset }
        : {})
    }
  }
  const result = await readNativeChatTranscriptCached(
    args.agent,
    args.sessionId,
    args.transcriptPath
  )
  if ('error' in result) {
    return result
  }
  return {
    messages: result.messages.slice(-limit),
    ...(result.lifecycle ? { lifecycle: result.lifecycle } : {})
  }
}
