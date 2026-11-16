import { imageOperationRequestSchema } from '../../shared/media/image-operations'
import { initializeEaselFactoryRuntime } from './main-process-easel-runtime'
import { createEaselServiceRuntimeEnvironment } from '../media/easel-service-runtime-environment'
import { createN8nEaselApprovedDesignReader } from '../workflow-n8n/n8n-easel-approved-design-reader'
import { readFile } from 'node:fs/promises'
import { easelServiceCatalogueSchema } from '../../shared/media/easel-service-configuration'
import { createEaselPlatformAccountHostServices } from '../media/easel-platform-accounts'
import { PluginKvStore } from '../plugins/plugin-storage-store'
import { PluginSecretsStore } from '../plugins/plugin-secrets-store'
import { app, BrowserWindow, dialog, shell } from 'electron'
import { createEaselContentOperations } from '../media/easel-content-operations'
import { createEaselOutputFileReaders } from '../media/easel-output-directory'
import { createEaselStudioDoctorReader } from '../media/easel-studio-doctor-runtime'
import { existingN8nProcessRuntime } from './n8n-process-runtime'
import { existingNativeChatMessageQueue } from '../native-chat/native-chat-message-queue-runtime'
import { nativeSessionAdapters } from '../ipc/native-chat-session-adapters'
import { retainedEaselAssetPaths } from '../media/easel-asset-reference-lookup'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import {
  bindEaselNativeExportTools,
  EaselNativeExportTools
} from '../media/easel-native-export-tools'
import { performance } from 'node:perf_hooks'
import { PluginService } from '../plugins/plugin-service'
import { PluginKillListService } from '../plugins/plugin-kill-list-service'
import { PluginMarketplaceService } from '../plugins/plugin-marketplace-service'
import { PluginMarketplaceInstaller } from '../plugins/plugin-marketplace-installer'
import { PluginBundledBootstrapCoordinator } from '../plugins/plugin-bundled-bootstrap-coordinator'
import { getPluginsDataDir } from '../plugins/plugin-discovery'
import { resolveBundledPluginRoot } from '../plugins/plugin-bundled-bootstrap'
import { resolvePluginHostEntryPath } from '../plugins/plugin-host-process'
import { applyPluginConsent, applyPluginEnablement } from '../plugins/plugin-enablement'
import { setPluginServiceForRpc } from '../runtime/rpc/methods/plugins'
import {
  normalizePluginConsents,
  normalizePluginIdList
} from '../../shared/plugins/plugin-consent-state'
import { setMainPluginLanguagePacks, setMainUiLanguage } from '../i18n/main-i18n'
import { rebuildAppMenu } from '../menu/register-app-menu'
import { logStartupMilestone } from './startup-diagnostics'
import { agentHookServer } from '../agent-hooks/server'
import { emitPluginWorktreeLifecycle } from './main-process-pty-startup'
import { mainProcessState as state } from './main-process-state'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { createEaselImageOperations } from '../media/easel-image-operations'
import { createEaselServiceConfiguration } from '../media/easel-service-configuration'
import { createEaselMigrationSourceGrants } from '../media/easel-migration-source-grants'
import { EASEL_PLUGIN_KEY } from '../../shared/plugins/plugin-bundled-identity'
import { join } from 'node:path'

export async function initializeMainProcessPlugins(runtime: OrcaRuntimeService): Promise<void> {
  const store = state.store
  const keybindings = state.keybindings
  if (!store || !keybindings) {
    throw new Error('Store and keybindings must be initialized before plugins')
  }
  const pluginSystemStartupStartedAt = performance.now()
  state.pluginKillListService = new PluginKillListService({
    pluginsDataDir: getPluginsDataDir(app.getPath('userData'))
  })
  await state.pluginKillListService.initialize()
  state.pluginMarketplaceService = new PluginMarketplaceService({
    pluginsDataDir: getPluginsDataDir(app.getPath('userData')),
    getKillListEntry: (pluginKey) => state.pluginKillListService?.find(pluginKey) ?? null
  })
  state.pluginMarketplaceInstaller = new PluginMarketplaceInstaller({
    marketplace: state.pluginMarketplaceService,
    userDataPath: app.getPath('userData'),
    hostVersion: app.getVersion(),
    blockedPluginReason: (pluginKey) => state.pluginKillListService?.reason(pluginKey) ?? null
  })
  const easelSettings = new PluginKvStore(
    getPluginsDataDir(app.getPath('userData')),
    EASEL_PLUGIN_KEY,
    'settings.json'
  )
  const easelSecrets = new PluginSecretsStore(
    getPluginsDataDir(app.getPath('userData')),
    EASEL_PLUGIN_KEY
  )
  const easelBundleRoot = join(
    resolveBundledPluginRoot({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath()
    }),
    EASEL_PLUGIN_KEY
  )
  const easelServiceEnvironment = {
    loadPlaceholder: async () => {
      const catalogue = easelServiceCatalogueSchema.parse(
        JSON.parse(
          await readFile(join(easelBundleRoot, 'modules/vendor/service-catalogue.json'), 'utf8')
        )
      )
      return new RegExp(catalogue.placeholderPattern, catalogue.placeholderIgnoreCase ? 'i' : '')
    },
    readSetting: (name: string) => {
      const value = easelSettings.get(`easel.service.${name}`)
      return typeof value === 'string' ? value : ''
    },
    readSecret: (name: string) => {
      const result = easelSecrets.get(`easel.service.${name}`)
      if (!result.ok) {
        throw new Error(result.error)
      }
      return result.value ?? ''
    }
  }
  const factoryPython = initializeEaselFactoryRuntime(
    easelBundleRoot,
    easelSettings,
    () => store.getSettings().studioRuntimeParameters
  )
  const easelExecution = {
    bundleRoot: easelBundleRoot,
    resolveEnvironment: createEaselServiceRuntimeEnvironment(easelServiceEnvironment),
    readApprovedVideoDesign: createN8nEaselApprovedDesignReader(() =>
      existingN8nProcessRuntime(store)
    ),
    resolveContext: (selector?: string) =>
      selector === undefined
        ? runtime.resolveActiveWorktreeContext()
        : runtime.resolveWorktreeExecutionContext(selector),
    python: () => factoryPython.interpreter(),
    remotionRoot: () => factoryPython.remotionRoot()
  }
  state.pluginService = new PluginService({
    accounts: createEaselPlatformAccountHostServices(easelExecution, runtime, easelSettings),
    configuration: createEaselServiceConfiguration(easelExecution.bundleRoot),
    processImage: createEaselImageOperations(easelExecution),
    content: createEaselContentOperations({
      ...easelExecution,
      ...createEaselOutputFileReaders(runtime),
      readStudioDoctor: createEaselStudioDoctorReader({
        getSettings: () => store.getSettings(),
        graphReady: () => runtime.getStatus().graphStatus === 'ready',
        hookListener: () => agentHookServer.listenerStatus().listening,
        hookStatuses: () => agentHookServer.getStatusSnapshot(),
        worktreeIds: async (context) =>
          (await runtime.listTerminals(`path:${context.path}`, 100)).terminals.map(
            (terminal) => terminal.worktreeId
          ),
        existingN8n: () => existingN8nProcessRuntime(store),
        existingQueue: () => existingNativeChatMessageQueue(nativeSessionAdapters),
        factoryPython: () => factoryPython.status()
      }),
      retainedAssetPaths: (context, paths) => {
        const repository = state.collaborationKernel?.repository
        if (!repository) {
          throw new Error('Original artifact registry is unavailable')
        }
        return retainedEaselAssetPaths(context, paths, {
          repository,
          store,
          queueDatabasePath: join(getCanonicalUserDataPath(), 'native-chat-message-queue.sqlite')
        })
      },
      openFile: (path) => shell.openPath(path),
      openExternal: (url) => shell.openExternal(url),
      legacySourceGrants: createEaselMigrationSourceGrants(
        getPluginsDataDir(app.getPath('userData'))
      ),
      chooseLegacyDirectory: async () => {
        const selected = await dialog.showOpenDialog({ properties: ['openDirectory'] })
        return selected.canceled ? null : (selected.filePaths[0] ?? null)
      },
      chooseFiles: async () => {
        const selected = await dialog.showOpenDialog({
          properties: ['openFile', 'multiSelections']
        })
        return selected.canceled ? [] : selected.filePaths
      }
    }),
    userDataPath: app.getPath('userData'),
    hostVersion: app.getVersion(),
    // Feature flag: with the setting off, discovery returns nothing and no
    // plugin code path runs at all.
    isPluginSystemEnabled: () => state.store?.getSettings().pluginSystemEnabled === true,
    getDisabledPlugins: () => normalizePluginIdList(state.store?.getSettings().disabledPlugins),
    getPluginConsents: () => normalizePluginConsents(state.store?.getSettings().pluginConsents),
    getDevPluginPaths: () => normalizePluginIdList(state.store?.getSettings().devPluginPaths),
    getKeybindings: () => state.keybindings?.getOverrides() ?? {},
    getPluginKillListEntry: (pluginKey) => state.pluginKillListService?.find(pluginKey) ?? null,
    hostEntryPath: resolvePluginHostEntryPath(app.getAppPath(), app.isPackaged)
  })
  const pluginService = state.pluginService
  // Why: desktop and headless serve both reach host calls through this
  // service; binding here keeps serve from failing every call as unavailable.
  pluginService.setRuntimeDelegate(runtime)
  bindEaselNativeExportTools(
    new EaselNativeExportTools({
      available: () =>
        pluginService.getGrantedCapabilities(EASEL_PLUGIN_KEY)?.includes('content:manage') === true,
      getAgent: (id) => store.getManagedAgentInstances().find((agent) => agent.id === id),
      resolveContext: (selector) => runtime.resolveWorktreeExecutionContext(selector),
      convert: (request, selector) => {
        const imageRequest = imageOperationRequestSchema.safeParse(request)
        return pluginService.executeHostCall(
          EASEL_PLUGIN_KEY,
          imageRequest.success ? 'images.process' : 'content.write',
          imageRequest.success ? imageRequest.data : request,
          { viaPanel: true, executionWorkspaceSelector: selector }
        )
      }
    })
  )
  const bundledPluginBootstrap = new PluginBundledBootstrapCoordinator({
    root: resolveBundledPluginRoot({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath()
    }),
    userDataPath: app.getPath('userData'),
    hostVersion: app.getVersion(),
    blockedPluginReason: (pluginKey) => state.pluginKillListService?.reason(pluginKey) ?? null,
    refreshPlugins: () => state.pluginService?.refresh() ?? Promise.resolve()
  })
  const requestBundledPluginBootstrap = (): void => {
    void bundledPluginBootstrap
      .request()
      .then((result) => {
        for (const failure of result?.errors ?? []) {
          console.warn(`[plugins] failed to publish bundled ${failure.pluginKey}:`, failure.error)
        }
      })
      .catch((error) => console.warn('[plugins] failed to bootstrap bundled plugins:', error))
  }
  state.pluginKillListService.onChanged(() => {
    void state.pluginService
      ?.reconcileActivationState()
      .catch((error) =>
        console.warn('[plugins] failed to apply plugin safety-list refresh:', error)
      )
  })
  store.onSettingsChanged((updates) => {
    if (
      app.isPackaged &&
      updates.pluginSystemEnabled === true &&
      state.pluginKillListService?.canRefresh()
    ) {
      void state.pluginKillListService
        ?.refresh()
        .catch((error) =>
          console.warn('[plugins] failed to refresh plugin safety list; using cached state:', error)
        )
    }
  })
  // Why: headless `orca serve` clients reach plugins through the runtime RPC
  // methods, which resolve the service via this module-level setter. Consent
  // over RPC uses the same hash-keyed write path as the desktop dialog.
  setPluginServiceForRpc(state.pluginService, {
    applyConsent: (request) =>
      applyPluginConsent({ store, pluginService: state.pluginService!, ...request }),
    applyEnablement: (pluginKey, enabled) =>
      applyPluginEnablement({ store, pluginService: state.pluginService!, pluginKey, enabled })
  })
  // Lazy kernel: initialize() only discovers manifests — no worker forks, no
  // panel reads. Zero plugin code runs before an explicit trigger.
  void state.pluginService
    .initialize()
    .then(() => {
      logStartupMilestone('plugin-system-initialized', {
        durationMs: Number((performance.now() - pluginSystemStartupStartedAt).toFixed(2)),
        installedPlugins: state.pluginService?.getDiscovered().length ?? 0
      })
    })
    .catch((error) => console.warn('[plugins] failed to initialize plugin service:', error))
  if (
    app.isPackaged &&
    store.getSettings().pluginSystemEnabled === true &&
    state.pluginKillListService.canRefresh()
  ) {
    void state.pluginKillListService
      .refresh()
      .catch((error) =>
        console.warn('[plugins] failed to refresh plugin safety list; using cached state:', error)
      )
  }
  state.pluginService.onChanged((event) => {
    if (
      event.contentPacksChanged &&
      setMainPluginLanguagePacks(state.pluginService?.contentPacks.languagePacks.list() ?? [])
    ) {
      void setMainUiLanguage(store.getSettings().uiLanguage).then(() => rebuildAppMenu())
    }
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send('plugins:changed', event)
      }
    }
  })
  requestBundledPluginBootstrap()
  // v0 plugin event seams: agent status (hook pipeline tap) + worktree
  // lifecycle (runtime tap). Server-side filtered per plugin subscription.
  agentHookServer.subscribeEnrichedStatus((enriched) => {
    // Why: plugins may automate on `working`; restored rows are historical claims, not fresh activity.
    if (enriched.restoredUnconfirmed) {
      return
    }
    state.pluginService?.emitEvent('agent.status.changed', {
      worktreeId: enriched.worktreeId ?? null,
      paneKey: enriched.paneKey,
      state: enriched.payload.state,
      receivedAt: enriched.receivedAt
    })
  })
  runtime.onWorktreeLifecycle(emitPluginWorktreeLifecycle)
}
