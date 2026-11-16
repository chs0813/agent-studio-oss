/** Isolated source-component acceptance: real IPC/host; opt-in stable Agent, no app build. */
import { app, BrowserWindow, ipcMain } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'vite'
import { getDefaultPersistedState } from '../../src/shared/constants.ts'
import { setAppEnvironment } from '../../src/shared/app-environment.ts'
import { ElectronAppEnvironment } from '../../src/main/host/electron-app-environment.ts'
import { setSecretStore } from '../../src/shared/secret-store.ts'
import { ElectronSecretStore } from '../../src/main/host/electron-secret-store.ts'
import { NativeChatMessageQueue } from '../../src/main/native-chat/native-chat-message-queue.ts'
import { prepareEaselPageAcceptanceRuntime } from './n8n-easel-page-acceptance-runtime.mjs'
import { acquireNativeChatMessageQueue } from '../../src/main/native-chat/native-chat-message-queue-runtime.ts'
import { CollaborationKernelRuntime } from '../../src/main/collaboration-kernel/collaboration-kernel-runtime.ts'
import { WorkflowDataPlane } from '../../src/main/workflow/workflow-data-plane.ts'
import { registerN8nNativeHostHandlers } from '../../src/main/ipc/n8n-native-host.ts'
import { registerN8nEngineHandlers } from '../../src/main/ipc/n8n-engine.ts'
import { prepareAutomationAcceptanceRuntime } from './n8n-automation-acceptance-runtime.mjs'
import { Store } from '../../src/main/persistence/loading-store/store.ts'
import { bindOpenClawCreatedSessionStore } from '../../src/main/ipc/native-chat-session-adapters.ts'
import { managedCodexSessionLifecycle } from '../../src/main/native-session/managed-codex-session-lifecycle.ts'

const directory = process.env.ORCA_N8N_UI_DIRECTORY
const project = process.env.ORCA_N8N_UI_PROJECT
const rendererRoot = process.env.ORCA_N8N_UI_RENDERER_ROOT
const preload = process.env.ORCA_N8N_UI_PRELOAD
if (
  !directory ||
  !project ||
  !rendererRoot ||
  !preload ||
  process.env.ORCA_BACKGROUND_LAUNCH !== '1'
) {
  throw new Error('Isolated n8n UI acceptance requires paths and background launch')
}
app.setPath('userData', directory)
setAppEnvironment(new ElectronAppEnvironment())
app.commandLine.appendSwitch('remote-debugging-port', '0')
app.dock?.hide()
let easelRuntime = null
void app
  .whenReady()
  .then(async () => {
    setSecretStore(new ElectronSecretStore())
    const easel =
      process.env.ORCA_N8N_EASEL_PAGE_UI_PROOF === '1'
        ? await prepareEaselPageAcceptanceRuntime(directory)
        : null
    easelRuntime = easel
    const statePath = join(directory, 'settings.json')
    let settings = getDefaultPersistedState(directory).settings
    try {
      settings = JSON.parse(readFileSync(statePath, 'utf8'))
    } catch {}
    // This narrow settings fixture is isolated; production persistence is checked separately.
    const fixtureStore = {
      getSettings: () => settings,
      updateSettings: (updates) => {
        settings = { ...settings, ...updates }
        writeFileSync(statePath, JSON.stringify(settings))
        return settings
      },
      getManagedAgentInstances: () => {
        if (easel) {
          return [easel.agent]
        }
        const profile = process.env.ORCA_N8N_AGENT_WORKFLOW_PROFILE
        if (!profile) {
          return []
        }
        const agents = JSON.parse(readFileSync(profile, 'utf8')).managedAgentInstances
        return agents.filter((agent) => agent.id === 'installed-codex-ui-seed')
      }
    }
    const controlsProof =
      process.env.ORCA_N8N_CONTROLS_UI_PROOF === '1' ||
      process.env.ORCA_N8N_ENGINE_NAMESPACE_UI_PROOF === '1' ||
      process.env.ORCA_N8N_AUTOMATION_UI_PROOF === '1' ||
      !!easel
    const automationProof = process.env.ORCA_N8N_AUTOMATION_UI_PROOF === '1'
    let nativeStore = null
    if (controlsProof) {
      const agent = fixtureStore.getManagedAgentInstances()[0]
      if (!agent || agent.id !== 'installed-codex-ui-seed') {
        throw new Error('Existing test Agent required')
      }
      const seed = getDefaultPersistedState(directory)
      seed.managedAgentInstances = [agent]
      const file = join(directory, 'orca-data.json')
      writeFileSync(file, JSON.stringify(seed), { mode: 0o600 })
      nativeStore = new Store({ dataFile: file })
      bindOpenClawCreatedSessionStore(nativeStore)
      managedCodexSessionLifecycle.bindStore(nativeStore)
    }
    const store = nativeStore ?? fixtureStore
    const adapters =
      easel?.adapters ??
      (process.env.ORCA_N8N_AGENT_WORKFLOW_UI_PROOF === '1' || controlsProof
        ? (await import('../../src/main/ipc/native-chat-session-adapters.ts')).nativeSessionAdapters
        : new Map())
    const queue = automationProof
      ? acquireNativeChatMessageQueue(adapters)
      : new NativeChatMessageQueue({
          databasePath: join(directory, 'queue.sqlite'),
          adapters
        })
    const collaborationKernel = new CollaborationKernelRuntime(directory)
    const workflowDataPlane = new WorkflowDataPlane({
      repository: collaborationKernel.repository,
      agents: store
    })
    const orchestration = { collaborationKernel, workflowDataPlane }
    const automation = automationProof
      ? await prepareAutomationAcceptanceRuntime(store, orchestration, directory, () => window)
      : null
    const host = registerN8nNativeHostHandlers(
      store,
      queue,
      adapters,
      orchestration,
      automation?.host,
      automation?.startupError
    )
    registerN8nEngineHandlers(store, host, automation?.connection, automation?.runtime)
    let observed = { items: [], model: null, modelProvider: null, sandbox: null }
    const turns = new Set()
    let nativeReadFailure = null
    const saveObservation = () =>
      writeFileSync(
        join(directory, 'native-observation.private.json'),
        JSON.stringify({ native: observed, providerTurnIds: [...turns], nativeReadFailure }),
        { mode: 0o600 }
      )
    if (controlsProof) {
      const originalRead = host.readTask.bind(host)
      host.readTask = async (input) => {
        try {
          return await originalRead(input)
        } catch (error) {
          if (error instanceof Error && /^n8n_[a-z_]+$/.test(error.message)) {
            nativeReadFailure = error.message
          }
          saveObservation()
          throw error
        }
      }
      const codex = adapters.get('codex')
      codex?.onEvent((event) => {
        if (event.lifecycle?.turnId) {
          turns.add(event.lifecycle.turnId)
          saveObservation()
        }
      })
      queue.subscribeAll((snapshot) => {
        const facts = codex?.getRuntimeFacts?.(snapshot.binding.sessionId)
        observed = {
          items: snapshot.items.map((item) => ({
            id: item.id,
            status: item.status,
            turnId: item.turnId
          })),
          model: facts?.model ?? null,
          modelProvider: facts?.modelProvider ?? null,
          sandbox: facts?.sandbox ?? null
        }
        saveObservation()
      })
    }
    const { default: react } = await import('@vitejs/plugin-react')
    const { default: tailwindcss } = await import('@tailwindcss/vite')
    const server = await createServer({
      configFile: false,
      root: rendererRoot,
      cacheDir: join(rendererRoot, 'vite-cache'),
      resolve: { alias: { '@': join(project, 'src/renderer/src') } },
      plugins: [react(), tailwindcss()],
      server: { host: '127.0.0.1', port: 0, fs: { allow: [project, rendererRoot] } },
      logLevel: 'error'
    })
    await server.listen()
    const url = server.resolvedUrls?.local[0]
    if (!url) {
      throw new Error('Acceptance renderer URL unavailable')
    }
    const window = new BrowserWindow({
      show: false,
      focusable: false,
      skipTaskbar: true,
      width: 960,
      height: 680,
      webPreferences: {
        preload,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        webviewTag: process.env.ORCA_N8N_EDITOR_UI_PROOF === '1'
      }
    })
    window.webContents.on('render-process-gone', (_event, details) => {
      writeFileSync(
        join(directory, 'renderer-process-gone.json'),
        JSON.stringify({ ...details, at: Date.now() })
      )
    })
    if (process.env.ORCA_N8N_EDITOR_UI_PROOF === '1') {
      const { browserSessionRegistry } =
        await import('../../src/main/browser/browser-session-registry.ts')
      const { registerBrowserHandlers } = await import('../../src/main/ipc/browser.ts')
      const { setTrustedBrowserRendererWebContentsId } =
        await import('../../src/main/ipc/browser-renderer-trust.ts')
      const { installMainWindowWebviewSecurity } =
        await import('../../src/main/window/main-window-webview-security.ts')
      browserSessionRegistry.initializeBrowserSessionsFromPersistedState()
      setTrustedBrowserRendererWebContentsId(window.webContents.id)
      registerBrowserHandlers()
      installMainWindowWebviewSecurity(window)
    }
    ipcMain.handle('n8nAcceptance:status', () => ({
      hidden: !window.isVisible(),
      focused: window.isFocused(),
      running: host.status().running,
      connectionId: host.status().connectionId,
      ...(automation ? { automation: automation.observation() } : {}),
      ...(easel ? { easel: easel.observation() } : {}),
      ...(controlsProof ? { native: observed, providerTurnIds: [...turns] } : {})
    }))
    if (easel) {
      ipcMain.handle('n8nAcceptance:easelSource', () => easel.source)
      ipcMain.handle('n8nAcceptance:easelAgent', () => easel.agent)
      ipcMain.handle('n8nAcceptance:verifyEasel', () => easel.verify())
    }
    let closing = false
    app.on('before-quit', (event) => {
      if (closing) {
        return
      }
      writeFileSync(
        join(directory, 'shutdown-start.json'),
        JSON.stringify({ at: Date.now(), closing, stack: new Error('Source host shutdown').stack })
      )
      event.preventDefault()
      closing = true
      automation?.stop()
      void host.stop().then(async () => {
        await server.close()
        queue.close()
        await easel?.close()
        if (nativeStore) {
          for (const adapter of adapters.values()) {
            await adapter.close()
          }
          nativeStore.flushOrThrow()
          managedCodexSessionLifecycle.bindStore(null)
          bindOpenClawCreatedSessionStore(null)
        }
        collaborationKernel.close()
        app.quit()
      })
    })
    await window.loadURL(url)
    writeFileSync(
      join(directory, 'ready.json'),
      JSON.stringify({ status: 'ready', url, hidden: !window.isVisible() })
    )
  })
  .catch(async (error) => {
    console.error(error)
    await easelRuntime?.close()
    app.exit(1)
  })
