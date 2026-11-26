import { studioClaudeCompactWindow } from '../native-session/claude-auto-compact-window'
import { resolveStudioClaudeAiConnectors } from '../native-session/studio-claude-ai-connector-resolver'
import { NativeSessionApprovalInbox } from '../native-session/native-session-approval-inbox'
import { app, webContents } from 'electron'
import { join } from 'node:path'
import { isNativeSessionAdapterEnabled } from '../../shared/disabled-native-session-adapters'
import type { GlobalSettings } from '../../shared/global-settings-types'
import type { NativeChatAppendedPayload } from './native-chat'
import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import { CodexAppServerAdapter } from '../native-session/codex-app-server'
import { resolveEaselNativeExportTools } from '../media/easel-native-export-tools'
import { managedCodexSessionLifecycle } from '../native-session/managed-codex-session-lifecycle'
import { GrokAcpSessionAdapter } from '../native-session/grok-acp'
import { createWorkBuddyDesktopAdapter } from '../native-session/workbuddy-desktop-adapter'
import { workBuddyAccount } from './workbuddy-account'
import { NativeSessionAdapterRegistry } from '../native-session/native-session-adapter-registry'
import { HermesProfileRouterAdapter } from '../native-session/hermes-profile-router'
import { StandardAcpAdapter } from '../native-session/standard-acp-adapter'
import { AcpSessionSelectionMemory } from '../native-session/acp-session-selection-memory'
import { configureAcpProcessLedger } from '../native-session/acp-process-ledger'
import { opencodeAcpProfile } from '../native-session/opencode-acp-profile'
import { antigravityAcpProfile } from '../native-session/antigravity-acp-profile'
import { onAntigravityAccountSwitched } from './antigravity-acp'
import { NativeCliSessionAdapter } from '../native-session/native-cli-session'
import { ManagedAgentModelSettings } from '../native-session/claude-agent-session-settings'
import { ClaudePermissionModeStore } from '../native-session/claude-permission-mode-store'
import { attachSavedAgentModelSource } from '../native-session/saved-agent-model-source'
import { NativeMcpSources } from '../studio-tools/native-mcp-sources'
import { resolveStudioMcpDistribution } from '../studio-tools/studio-mcp-distribution'
import { OpenClawAcpSessionAdapter } from '../native-session/openclaw-acp'
import {
  persistOpenClawCreatedBinding,
  type OpenClawCreatedSessionStore
} from '../native-session/openclaw-created-session-persist'
import {
  nativeSessionSubscriptionMatchesEvent,
  type NativeSessionSubscriptionIdentity
} from './native-session-subscription-match'
import { recordNativeSessionEvent } from '../native-session/native-session-diagnostics'
import { NativeChatActiveTurnRegistry } from '../native-chat/native-chat-active-turn-registry'
import {
  resolveManagedAgentRoleContext,
  resolveManagedAgentInstance,
  recordManagedAgentRoleContext
} from '../native-session/managed-agent-role-context'
import { linkAgentMemorySession } from '../native-session/agent-memory-session-links'
import {
  mergeNativeToolSets,
  resolveStudioSessionTools
} from '../native-session/studio-session-tool-binding'

export type NativeChatSessionSubscription = NativeSessionSubscriptionIdentity
export const nativeSessionSubscriptions = new Map<
  number,
  Map<string, NativeChatSessionSubscription>
>()
let openClawCreatedSessionStore: OpenClawCreatedSessionStore | null = null
let readNativeAdapterSettings:
  | (() => Pick<GlobalSettings, 'disabledNativeSessionAdapters'>)
  | null = null

export function bindNativeSessionAdapterSettings(
  readSettings: typeof readNativeAdapterSettings
): void {
  readNativeAdapterSettings = readSettings
}

/** Bind the durable writer used by OpenClaw session/new. Must run before create. */
export function bindOpenClawCreatedSessionStore(store: OpenClawCreatedSessionStore | null): void {
  openClawCreatedSessionStore = store
  bindNativeSessionAdapterSettings(store?.getSettings ? () => store.getSettings?.() ?? {} : null)
}

export function persistBoundOpenClawCreatedSession(binding: NativeSessionBinding): void {
  persistOpenClawCreatedBinding(openClawCreatedSessionStore, binding)
}

/** The Agent's role context for this turn, after tying the session to the Agent's memory. */
function resolveLinkedRoleContext(binding: NativeSessionBinding) {
  try {
    const instance = resolveManagedAgentInstance(openClawCreatedSessionStore, binding)
    if (instance?.id) {
      linkAgentMemorySession(binding, {
        id: instance.id,
        providerSession: instance.providerSession
      })
    }
  } catch (error) {
    // Why: memory linking is advisory; a turn must never fail because the link file is unreadable.
    console.warn('[agent-memory] session link skipped', error)
  }
  return resolveManagedAgentRoleContext(openClawCreatedSessionStore, binding)
}

const nativeMcpSources = new NativeMcpSources()
const resolveStudioSessionMcp = (binding: NativeSessionBinding) =>
  resolveStudioMcpDistribution(openClawCreatedSessionStore, nativeMcpSources, binding)

/** ACP choices (model, effort, permission mode) that must outlive the agent's process. */
const acpSessionSelections = new AcpSessionSelectionMemory(() =>
  join(app.getPath('userData'), 'acp-session-selections.json')
)

configureAcpProcessLedger(() => join(app.getPath('userData'), 'acp-session-processes.json'))

/** Role context for adapters that record a template only once the native turn completed. */
const nativeCompletedRoleContext = {
  resolveRoleContext: (binding: NativeSessionBinding) =>
    resolveManagedAgentRoleContext(openClawCreatedSessionStore, binding),
  recordRoleContext: (
    binding: NativeSessionBinding,
    context: Parameters<typeof recordManagedAgentRoleContext>[2],
    turnId: string
  ) =>
    recordManagedAgentRoleContext(
      openClawCreatedSessionStore,
      binding,
      context,
      turnId,
      'native-completed'
    )
}

const agentModelSettings = new ManagedAgentModelSettings()
agentModelSettings.persistTo(
  new ClaudePermissionModeStore(() => join(app.getPath('userData'), 'claude-agent-settings.json'))
)
attachSavedAgentModelSource(agentModelSettings)

export const nativeSessionAdapters = new NativeSessionAdapterRegistry(
  [
    [
      'workbuddy',
      createWorkBuddyDesktopAdapter({
        resolveAccountToken: () => workBuddyAccount().accessToken(),
        ...nativeCompletedRoleContext
      })
    ],
    [
      'claude',
      new NativeCliSessionAdapter('claude', {
        resolveCompactWindow: (binding) =>
          studioClaudeCompactWindow(
            binding,
            openClawCreatedSessionStore?.getManagedAgentInstances?.() ?? []
          ),
        resolveClaudeAiConnectors: (binding) =>
          resolveStudioClaudeAiConnectors(openClawCreatedSessionStore, binding),
        resolveMcpServers: resolveStudioSessionMcp,
        pendingCreatesDirectory: () =>
          join(app.getPath('userData'), 'claude-pending-session-creates'),
        permissionModesFile: () => join(app.getPath('userData'), 'claude-permission-modes.json'),
        turnLedgerFile: () => join(app.getPath('userData'), 'claude-turn-processes.json'),
        idleCompactionsFile: () => join(app.getPath('userData'), 'claude-idle-compactions.json'),
        agentModelSettings,
        resolveRoleContext: resolveLinkedRoleContext,
        resolveTools: (binding) =>
          mergeNativeToolSets(
            resolveEaselNativeExportTools(binding),
            resolveStudioSessionTools(binding)
          ),
        recordRoleContext: (binding, context, turnId) =>
          recordManagedAgentRoleContext(
            openClawCreatedSessionStore,
            binding,
            context,
            turnId,
            'native-completed'
          )
      })
    ],
    [
      'codex',
      new CodexAppServerAdapter({
        agentModelSettings,
        resolveMcpServers: resolveStudioSessionMcp,
        resolveTools: (binding) =>
          mergeNativeToolSets(
            resolveEaselNativeExportTools(binding),
            resolveStudioSessionTools(binding)
          ),
        resolveSandboxMode: (binding) =>
          resolveManagedAgentInstance(openClawCreatedSessionStore, binding)?.codexSandboxMode,
        beforeTurnStart: (binding) => managedCodexSessionLifecycle.beforeTurnStart(binding),
        afterTurnAccepted: (binding) => managedCodexSessionLifecycle.afterTurnAccepted(binding),
        resolveRoleContext: resolveLinkedRoleContext,
        recordRoleContext: (binding, context, turnId) =>
          recordManagedAgentRoleContext(openClawCreatedSessionStore, binding, context, turnId)
      })
    ],
    [
      'grok',
      new GrokAcpSessionAdapter({
        resolveMcpServers: resolveStudioSessionMcp,
        selections: acpSessionSelections,
        resolveTools: resolveStudioSessionTools,
        ...nativeCompletedRoleContext
      })
    ],
    [
      'hermes',
      new HermesProfileRouterAdapter({
        resolveMcpServers: resolveStudioSessionMcp,
        selections: acpSessionSelections,
        resolveTools: resolveStudioSessionTools,
        ...nativeCompletedRoleContext
      })
    ],
    ['antigravity', antigravityAdapter()],
    [
      'opencode',
      new StandardAcpAdapter(opencodeAcpProfile(), {
        resolveMcpServers: resolveStudioSessionMcp,
        resolveTools: resolveStudioSessionTools,
        selections: acpSessionSelections,
        ...nativeCompletedRoleContext
      })
    ],
    [
      'openclaw',
      new OpenClawAcpSessionAdapter({
        ...nativeCompletedRoleContext
      })
    ]
  ],
  (system) =>
    isNativeSessionAdapterEnabled(
      system,
      readNativeAdapterSettings?.().disabledNativeSessionAdapters
    )
)

/** Antigravity's sessions; switching its Google account restarts only these servers. */
function antigravityAdapter(): StandardAcpAdapter {
  const adapter = new StandardAcpAdapter(
    antigravityAcpProfile(() => app.getPath('userData')),
    {
      resolveMcpServers: resolveStudioSessionMcp,
      resolveTools: resolveStudioSessionTools,
      selections: acpSessionSelections,
      ...nativeCompletedRoleContext
    }
  )
  onAntigravityAccountSwitched(() => {
    void adapter.recycle().catch((error: unknown) => {
      console.error('[Antigravity] restart after account switch failed', error)
    })
  })
  return adapter
}

export const nativeApprovalInbox = new NativeSessionApprovalInbox(nativeSessionAdapters)
export const nativeActiveTurns = new NativeChatActiveTurnRegistry()
nativeSessionAdapters.onEvent((event) => {
  nativeApprovalInbox.observe(event)
  const activityChanged = nativeActiveTurns.observeActivity(event)
  broadcastNativeSessionEvent({
    ...event,
    controlsChanged: event.controlsChanged || activityChanged
  })
})

/** Reports a running provider turn to a new subscription. Call it after the
 *  initial snapshot: a snapshot carrying the previous turn's completion clears
 *  the view's live turn, so the running one must arrive after it. */
export function replayNativeChatActiveTurn(
  sender: Electron.WebContents,
  subscriptionId: string,
  binding: NativeSessionBinding
): void {
  const lifecycle = nativeActiveTurns.active(binding)
  if (lifecycle && !sender.isDestroyed()) {
    sender.send('nativeChat:appended', {
      subscriptionId,
      frame: { type: 'event', lifecycle }
    } satisfies NativeChatAppendedPayload)
  }
}

export function broadcastNativeChatControlsChanged(binding: NativeSessionBinding): void {
  for (const sender of webContents.getAllWebContents()) {
    if (!sender.isDestroyed()) {
      sender.send('nativeChat:controlsChanged', { binding })
    }
  }
}

export function broadcastNativeSessionEvent(
  event: NativeSessionEvent,
  subscriptions = nativeSessionSubscriptions
): void {
  recordNativeSessionEvent(event)
  if (event.controlsChanged) {
    broadcastNativeChatControlsChanged(event.binding)
  }
  for (const [senderId, senderSubscriptions] of subscriptions) {
    const sender = webContents.fromId(senderId)
    if (!sender || sender.isDestroyed()) {
      continue
    }
    for (const [subscriptionId, subscription] of senderSubscriptions) {
      if (!nativeSessionSubscriptionMatchesEvent(subscription, event)) {
        continue
      }
      sender.send('nativeChat:appended', {
        subscriptionId,
        frame: {
          type: 'event',
          ...(event.contextUsage ? { contextUsage: event.contextUsage } : {}),
          ...(event.contextCompaction ? { contextCompaction: event.contextCompaction } : {}),
          ...(event.messages ? { messages: event.messages } : {}),
          ...(event.message ? { message: event.message } : {}),
          ...(event.artifactRefs ? { artifactRefs: event.artifactRefs } : {}),
          ...(event.lifecycle ? { lifecycle: event.lifecycle } : {}),
          ...(event.error ? { error: event.error } : {})
        }
      } satisfies NativeChatAppendedPayload)
    }
  }
}
