import {
  hasUnsafeProviderSessionIdChars,
  normalizeAgentProviderSession
} from '../../shared/agent-session-resume'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../shared/constants'
import {
  isRoomNativeProvider,
  type RoomNativeProvider,
  type RoomV2CreationContext
} from '../../shared/room-v2-conversation-types'
import {
  canonicalDirectory,
  resolveClaudeOwner,
  resolveCodexOwner,
  resolvePendingCodexOwner,
  resolveGrokOwner,
  resolveHermesOwner,
  resolveOpenClawOwner
} from './room-v2-native-owner'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionOwner } from '../native-session/native-session-owner'
import { recordRoomContextDiagnostic } from './room-v2-native-diagnostics'
import { resolveWorkBuddyOwner } from './room-v2-workbuddy-owner'
import { resolveOpenCodeOwner } from './room-v2-opencode-owner'
import { resolveAntigravityOwner } from './room-v2-antigravity-owner'
import type { BoundRoomNativeContext } from './room-v2-native-context'
import { hasNativeOwnerReference, nativeOwnerReference } from './room-v2-native-provider-owners'

type Dependencies = {
  listAgents: () => ManagedAgentInstance[]
  isLocalWorkspace: (workspaceId: string) => boolean
  /** Read from the same adapter used for execution; never from history-source overrides. */
  resolveNativeOwner: (binding: NativeSessionBinding) => NativeSessionOwner | null
}

/** Main-process only. Registry selectors are checked against native metadata on every use. */
export class RoomV2RegistryContextResolver {
  constructor(private readonly deps: Dependencies) {}

  resolve(agentId: string, bound?: BoundRoomNativeContext): RoomV2CreationContext | null {
    try {
      const matches = this.deps.listAgents().filter((agent) => agent.id === agentId)
      if (matches.length !== 1) {
        return null
      }
      const agent = matches[0]
      if (!isRoomNativeProvider(agent.system) || !this.deps.isLocalWorkspace(agent.workspaceId)) {
        return null
      }
      const isGlobalFloating = agent.workspaceId === FLOATING_TERMINAL_WORKTREE_ID
      if (
        (!isGlobalFloating && !agent.workspacePath) ||
        (agent.workspacePath && hasUnsafeProviderSessionIdChars(agent.workspacePath))
      ) {
        return null
      }
      const session = normalizeAgentProviderSession(agent.providerSession)
      if (!session || session.transcriptPath !== agent.providerSession?.transcriptPath) {
        return null
      }
      const cwd = agent.workspacePath ? canonicalDirectory(agent.workspacePath) : null
      const native = this.deps.resolveNativeOwner({
        agent: agent.system,
        sessionId: session.id,
        transcriptPath: session.transcriptPath
      })
      if (!native || native.provider !== agent.system) {
        return null
      }
      const home = native.home
      const owner =
        agent.system === 'codex' && agent.providerSessionLifecycle === 'pending_first_turn'
          ? resolvePendingCodexOwner(home)
          : resolveProviderOwner(agent.system, home, session)
      if (owner.profile !== native.profile) {
        return null
      }
      const ownerRef = nativeOwnerReference(agent.system, owner)
      const context: RoomV2CreationContext = {
        provider: agent.system,
        cwd,
        agentInstanceId: owner.profile,
        // The native session owns its model; Studio never pins one for a Room thread.
        model: null,
        ...(agent.system === 'workbuddy' ? { sourceSessionId: session.id } : {}),
        ownerRef
      }
      // Private Claude/Grok transcripts change; the independently owned Room thread does not.
      if (
        bound?.context.ownerRef &&
        (agent.system === 'claude' || agent.system === 'grok') &&
        context.ownerRef !== bound.context.ownerRef &&
        JSON.stringify({ ...context, ownerRef: bound.context.ownerRef }) ===
          JSON.stringify(bound.context)
      ) {
        if (!hasNativeOwnerReference(agent.system, owner.root, bound.context.ownerRef)) {
          return null
        }
        const child = { agent: agent.system, sessionId: bound.sessionId, managedAgentId: agentId }
        const childNative = this.deps.resolveNativeOwner(child)
        if (
          !childNative ||
          childNative.provider !== native.provider ||
          canonicalDirectory(childNative.home) !== owner.root ||
          childNative.profile !== owner.profile
        ) {
          return null
        }
        const childOwner = resolveProviderOwner(agent.system, childNative.home, {
          key: 'session_id',
          id: bound.sessionId
        })
        if (childOwner.root !== owner.root || childOwner.profile !== owner.profile) {
          return null
        }
        return { ...context, ownerRef: bound.context.ownerRef }
      }
      return context
    } catch (error) {
      // Missing, locked, incompatible or foreign native metadata is not authorization.
      // Do not leak filesystem paths, private transcript data or raw database errors.
      recordRoomContextDiagnostic(agentId, error)
      return null
    }
  }
}

function resolveProviderOwner(
  provider: RoomNativeProvider,
  home: string,
  session: Parameters<typeof resolveClaudeOwner>[1]
) {
  switch (provider) {
    case 'claude':
      return resolveClaudeOwner(home, session)
    case 'codex':
      return resolveCodexOwner(home, session)
    case 'grok':
      return resolveGrokOwner(home, session)
    case 'hermes':
      return resolveHermesOwner(home, session)
    case 'openclaw':
      return resolveOpenClawOwner(home, session)
    case 'workbuddy':
      return resolveWorkBuddyOwner(home, session)
    case 'antigravity':
      return resolveAntigravityOwner(home, session)
    case 'opencode':
      return resolveOpenCodeOwner(home, session)
  }
}
