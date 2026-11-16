import type { PluginEventName } from '../../shared/plugins/plugin-manifest'
import { PLUGIN_WORKSPACE_TERMINAL_LIMIT } from '../../shared/plugins/plugin-host-api'
import type { PluginHostServices } from './plugin-host-methods'
import { PluginSecretsStore } from './plugin-secrets-store'
import { PluginKvStore } from './plugin-storage-store'
import {
  describeAgentSessionPtyWriteRefusal,
  isAgentSessionPtyWriteRefusedError
} from '../../shared/agent-session-pty-write-admission'

/** Structural subset of OrcaRuntimeService exposed to plugin facade bindings. */
export type PluginRuntimeDelegate = {
  resolveActiveWorktreeContext(): Promise<{
    worktreeId: string
    path: string
    branch: string
    displayName: string
  } | null>
  listTerminals(
    worktreeSelector?: string,
    limit?: number,
    opts?: { includeVisualLayouts?: boolean }
  ): Promise<{ terminals: { handle: string; title: string | null }[] }>
  sendTerminal(
    handle: string,
    action: { text?: string; enter?: boolean }
  ): Promise<{ accepted: boolean }>
  dispatchPluginNotification(input: {
    pluginId: string
    title: string
    body?: string
  }): Promise<{ delivered: boolean }>
}

/** Optional runtime delegates have no host services until the existing owner is bound. */
export function bindPluginServices(
  input: Omit<Parameters<typeof bindPluginHostServices>[0], 'delegate'> & {
    delegate: PluginRuntimeDelegate | null
  }
): PluginHostServices | null {
  return input.delegate ? bindPluginHostServices({ ...input, delegate: input.delegate }) : null
}

export function bindPluginHostServices(input: {
  delegate: PluginRuntimeDelegate
  pluginsDataDir: string
  subscribeEvents: (pluginKey: string, events: PluginEventName[]) => PluginEventName[]
  workshopServices?: Pick<
    PluginHostServices,
    'processImage' | 'content' | 'configuration' | 'accounts'
  >
  /** Internal host binding; never parsed from plugin/model action parameters. */
  executionWorkspaceSelector?: string
}): PluginHostServices {
  const { delegate, pluginsDataDir, subscribeEvents } = input
  const processImage = input.workshopServices?.processImage
  const scopedImage =
    processImage && input.executionWorkspaceSelector !== undefined
      ? (request: Parameters<typeof processImage>[0]) =>
          processImage(request, input.executionWorkspaceSelector)
      : processImage
  const content = input.workshopServices?.content
  const scopedContent =
    content && input.executionWorkspaceSelector !== undefined
      ? {
          ...content,
          ...(content.openProductionArtifact
            ? {
                openProductionArtifact: (
                  request: Parameters<NonNullable<typeof content.openProductionArtifact>>[0]
                ) =>
                  content.openProductionArtifact?.(request, input.executionWorkspaceSelector) ??
                  Promise.reject(new Error('Production artifacts cannot be opened on this host'))
              }
            : {}),
          execute: (request: Parameters<typeof content.execute>[0]) =>
            content.execute(request, input.executionWorkspaceSelector)
        }
      : content
  return {
    ...(input.workshopServices?.accounts
      ? {
          accounts: {
            execute: (
              pluginId: string,
              request: Parameters<NonNullable<PluginHostServices['accounts']>['execute']>[1]
            ) =>
              input.workshopServices?.accounts?.execute(
                pluginId,
                request,
                input.executionWorkspaceSelector
              ) ?? Promise.reject(new Error('Platform account owner is unavailable on this host'))
          }
        }
      : {}),
    ...(input.workshopServices?.configuration
      ? { configuration: input.workshopServices.configuration }
      : {}),
    ...(scopedContent ? { content: scopedContent } : {}),
    ...(scopedImage ? { processImage: scopedImage } : {}),
    resolveActiveWorktreeContext: async () => {
      const context = await delegate.resolveActiveWorktreeContext()
      if (!context) {
        return null
      }
      // Why: retain the internal id only for host-side terminal membership;
      // the public handler projects it out because it embeds provider paths.
      return {
        worktreeId: context.worktreeId,
        branch: context.branch,
        displayName: context.displayName
      }
    },
    listWorktreeTerminals: async (worktreeId) => {
      const result = await delegate.listTerminals(
        `id:${worktreeId}`,
        PLUGIN_WORKSPACE_TERMINAL_LIMIT,
        { includeVisualLayouts: false }
      )
      return result.terminals
        .slice(0, PLUGIN_WORKSPACE_TERMINAL_LIMIT)
        .map((terminal) => ({ id: terminal.handle }))
    },
    sendTerminalText: async (terminalId, action) => {
      try {
        const result = await delegate.sendTerminal(terminalId, action)
        return { accepted: result.accepted }
      } catch (error) {
        // Why: the plugin API carries only `accepted`, so a lease refusal would read as a silent
        // drop; restate it as the message idiom plugin methods already surface to callers.
        if (isAgentSessionPtyWriteRefusedError(error)) {
          throw new Error(describeAgentSessionPtyWriteRefusal(error.refusal))
        }
        throw error
      }
    },
    dispatchPluginNotification: (notification) => delegate.dispatchPluginNotification(notification),
    storage: {
      get: (key, itemKey) => new PluginKvStore(pluginsDataDir, key, 'storage.json').get(itemKey),
      set: (key, itemKey, value) =>
        new PluginKvStore(pluginsDataDir, key, 'storage.json').set(itemKey, value),
      delete: (key, itemKey) =>
        new PluginKvStore(pluginsDataDir, key, 'storage.json').delete(itemKey),
      keys: (key) => new PluginKvStore(pluginsDataDir, key, 'storage.json').keys()
    },
    secrets: {
      get: (key, itemKey) => new PluginSecretsStore(pluginsDataDir, key).get(itemKey),
      set: (key, itemKey, value) => new PluginSecretsStore(pluginsDataDir, key).set(itemKey, value),
      delete: (key, itemKey) => new PluginSecretsStore(pluginsDataDir, key).delete(itemKey)
    },
    settings: {
      getAll: (key) => new PluginKvStore(pluginsDataDir, key, 'settings.json').getAll(),
      set: (key, itemKey, value) =>
        new PluginKvStore(pluginsDataDir, key, 'settings.json').set(itemKey, value)
    },
    subscribeEvents
  }
}
