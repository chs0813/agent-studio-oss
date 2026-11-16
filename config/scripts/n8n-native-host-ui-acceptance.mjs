import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { spawnProcess } from '../../src/shared/child-process/run-process.ts'
import { forceTerminateProcessTree } from '../../src/shared/child-process/process-tree-termination.ts'
import { verifyN8nEngineCardUi } from './n8n-engine-card-ui-proof.mjs'
import { verifyN8nWorkflowUi } from './n8n-workflow-ui-proof.mjs'
import { verifyN8nStudioImportUi } from './n8n-studio-import-ui-proof.mjs'
import { verifyN8nEditorUi } from './n8n-editor-ui-proof.mjs'
import { createN8nEditorCdpRelay } from './n8n-editor-cdp-relay.mjs'
import { verifyN8nAgentWorkflowUi } from './n8n-agent-workflow-ui-proof.mjs'
import { verifyN8nExecutionControlsUi } from './n8n-execution-controls-ui-proof.mjs'
import { verifyErroredNativeCancellationUi } from './n8n-errored-native-cancel-ui-proof.mjs'
import { verifyN8nEngineNamespaceUi } from './n8n-engine-namespace-ui-proof.mjs'
import { verifyN8nScopedControlsUi } from './n8n-scoped-controls-ui-proof.mjs'
import { verifyN8nAutomationUi } from './n8n-automation-ui-proof.mjs'
import { verifyEaselN8nPageUi } from './n8n-easel-page-ui-proof.mjs'
import { verifyWorkshopN8nPageUi } from './n8n-workshop-page-ui-proof.mjs'
import { verifyN8nMultiTaskControlsUi } from './n8n-multi-task-controls-ui-proof.mjs'
import { createElectronHomeIsolation } from '../../tests/e2e/helpers/electron-home-isolation.ts'
import { prepareRoleTemplateSubscriptionFixture } from './managed-agent-role-template-live-acceptance.mjs'

const electron = process.env.ELECTRON_EXEC_PATH
const engineInputFile = process.env.ORCA_N8N_ENGINE_UI_INPUT_FILE
const agentWorkflowProof = process.env.ORCA_N8N_AGENT_WORKFLOW_UI_PROOF === '1'
const namespaceProof = process.env.ORCA_N8N_ENGINE_NAMESPACE_UI_PROOF === '1'
const scopedProof = process.env.ORCA_N8N_SCOPED_CONTROLS_UI_PROOF === '1'
const automationProof = process.env.ORCA_N8N_AUTOMATION_UI_PROOF === '1'
const easelProof = process.env.ORCA_N8N_EASEL_PAGE_UI_PROOF === '1'
const workshopProof = process.env.ORCA_N8N_WORKSHOP_UI_PROOF === '1'
const controlsProof =
  process.env.ORCA_N8N_CONTROLS_UI_PROOF === '1' ||
  namespaceProof ||
  scopedProof ||
  automationProof ||
  easelProof
// These consumers execute through the original editor host, including its view bridge.
const editorProof =
  process.env.ORCA_N8N_EDITOR_UI_PROOF === '1' || agentWorkflowProof || controlsProof
const workflowProof =
  process.env.ORCA_N8N_WORKFLOW_UI_PROOF === '1' || agentWorkflowProof || controlsProof
const component = workflowProof
  ? 'N8nWorkflowWorkspace'
  : engineInputFile
    ? 'N8nEngineIntegrationCard'
    : 'N8nNativeHostIntegrationCard'
const componentDirectory = workflowProof ? 'workflow-n8n' : 'settings'
if (!electron || process.env.ORCA_BACKGROUND_LAUNCH !== '1') {
  throw new Error('Require existing Electron and background launch')
}
const project = resolve('.')
const directory = mkdtempSync(join(tmpdir(), 'studio-n8n-host-ui-'))
const compiled = join(project, 'node_modules/.cache/studio-n8n-ui')
mkdirSync(compiled, { recursive: true })
const rendererRoot = mkdtempSync(join(compiled, 'renderer-'))
writeFileSync(
  join(rendererRoot, 'index.html'),
  `<html><head><title>n8n bridge acceptance</title></head><body><div id="root"></div>${workshopProof ? '<script>window.n8nWorkshopAcceptanceMode = true</script>' : ''}<script type="module" src="/entry.tsx"></script></body></html>`
)
writeFileSync(
  join(rendererRoot, 'entry.tsx'),
  `
${editorProof ? `import '${project}/config/scripts/n8n-editor-ui-entry.tsx';` : `import React from 'react'; import {createRoot} from 'react-dom/client';`}
import './styles.css';
${
  editorProof
    ? ''
    : `import {${component}} from '${project}/src/renderer/src/components/${componentDirectory}/${component}.tsx';
const root=document.getElementById('root'); if(!root) throw new Error('Acceptance root missing'); createRoot(root).render(<main className="bg-background text-foreground p-6"><${component} /></main>);`
}
`
)
writeFileSync(
  join(rendererRoot, 'styles.css'),
  `@import '${project}/src/renderer/src/assets/main.css';\n@source '${project}/src/renderer/src';\n`
)
const main = join(compiled, 'main.cjs')
writeFileSync(
  join(compiled, 'package.json'),
  JSON.stringify({
    name: 'studio-n8n-ui-acceptance',
    version: '1.0.0',
    type: 'module',
    main: 'main.cjs'
  })
)
const preload = join(compiled, 'preload.cjs')
await build({
  entryPoints: ['config/scripts/n8n-native-host-ui-main.mjs'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  packages: 'external',
  outfile: main
})
await build({
  entryPoints: ['config/scripts/n8n-native-host-ui-preload.mjs'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  outfile: preload
})
if (editorProof) {
  await build({
    entryPoints: ['src/preload/browser-window-close.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    outfile: join(compiled, 'browser-window-close-preload.js')
  })
}
const privateInput = engineInputFile ? JSON.parse(readFileSync(engineInputFile, 'utf8')) : {}
const redact = (message) =>
  [
    privateInput.apiKey,
    privateInput.ownerLogin?.password,
    privateInput.peerEngine?.apiKey,
    privateInput.peerEngine?.ownerLogin?.password
  ]
    .filter(Boolean)
    .reduce((safe, secret) => safe.replaceAll(secret, '[redacted]'), message)
const controlsIsolation = controlsProof
  ? createElectronHomeIsolation({
      inheritedEnv: process.env,
      launchEnv: {},
      extraEnv: {},
      userDataDir: dirname(process.env.ORCA_N8N_AGENT_WORKFLOW_PROFILE)
    })
  : null
let controlsAuthentication = null
if (controlsIsolation) {
  const config = join(controlsIsolation.isolatedHome, '.codex', 'config.toml')
  const previous = readFileSync(config)
  if (existsSync(join(controlsIsolation.isolatedHome, '.codex', 'auth.json'))) {
    throw new Error('Existing test authentication owner is busy')
  }
  // Reuse the established subscription fixture for this test identity; preserve its configured model and permissions.
  controlsAuthentication = prepareRoleTemplateSubscriptionFixture(controlsIsolation.isolatedHome)
  writeFileSync(config, previous)
}
const child = spawnProcess({
  program: electron,
  // Reuse the registered-host acceptance switches: disposable macOS HOME must not prompt for a system keychain.
  args: [
    ...((controlsProof || agentWorkflowProof) && process.platform === 'darwin'
      ? ['--password-store=basic', '--use-mock-keychain']
      : []),
    main
  ],
  env: {
    ...(controlsIsolation?.env ?? process.env),
    ORCA_N8N_EDITOR_UI_PROOF: editorProof ? '1' : '0',
    ORCA_N8N_CONTROLS_UI_PROOF: controlsProof ? '1' : '0',
    ORCA_N8N_UI_DIRECTORY: directory,
    ORCA_N8N_UI_PROJECT: project,
    ORCA_N8N_UI_RENDERER_ROOT: rendererRoot,
    ORCA_N8N_UI_PRELOAD: preload
  },
  stdio: ['ignore', 'pipe', 'pipe']
})
writeFileSync(
  join(directory, 'host-start.json'),
  JSON.stringify({ pid: child.pid, at: Date.now() })
)
let logs = ''
child.stdout.on('data', (chunk) => {
  logs += chunk
  writeFileSync(join(directory, 'host.log'), logs)
})
child.stderr.on('data', (chunk) => {
  logs += chunk
  writeFileSync(join(directory, 'host.log'), logs)
})
const exits = new Promise((resolveExit) =>
  child.once('exit', (code, signal) => {
    writeFileSync(
      join(directory, 'host-exit.json'),
      JSON.stringify({ code, signal, at: Date.now() }),
      { mode: 0o600 }
    )
    resolveExit(code)
  })
)
let browser
let editorCdpRelay
const deadline = Date.now() + 60000
const pause = () => new Promise((resolvePause) => setTimeout(resolvePause, 150))
try {
  let port
  while (!port && Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Acceptance host exited ${child.exitCode}`)
    }
    try {
      port = Number(readFileSync(join(directory, 'DevToolsActivePort'), 'utf8').split('\n')[0])
    } catch {}
    if (!port) {
      await pause()
    }
  }
  assert.ok(port, 'Hidden CDP port')
  if (editorProof && !workshopProof) {
    const browserPath = readFileSync(join(directory, 'DevToolsActivePort'), 'utf8').split('\n')[1]
    editorCdpRelay = await createN8nEditorCdpRelay({
      upstreamUrl: `ws://127.0.0.1:${port}${browserPath}`,
      editorOrigin: new URL(privateInput.baseUrl).origin,
      editorOrigins: privateInput.peerEngine
        ? [new URL(privateInput.peerEngine.baseUrl).origin]
        : []
    })
  }
  browser = await chromium.connectOverCDP(editorCdpRelay?.endpoint ?? `http://127.0.0.1:${port}`)
  let page
  while (!page && Date.now() < deadline) {
    page = browser
      .contexts()
      .flatMap((context) => context.pages())
      .find((candidate) => candidate.url().startsWith('http://127.0.0.1:'))
    if (!page) {
      await pause()
    }
  }
  assert.ok(page, 'Hidden source renderer')
  const errors = []
  page.on('pageerror', (error) => {
    errors.push(redact(error.message))
    writeFileSync(join(directory, 'renderer-errors.json'), JSON.stringify(errors, null, 2))
    writeFileSync(
      join(directory, 'renderer-error-stack.private.txt'),
      redact(error.stack ?? error.message),
      { mode: 0o600 }
    )
  })
  if (engineInputFile) {
    const verify = workshopProof
      ? verifyWorkshopN8nPageUi
      : easelProof
        ? verifyEaselN8nPageUi
        : process.env.ORCA_N8N_MULTI_TASK_CONTROLS_UI_PROOF === '1'
          ? verifyN8nMultiTaskControlsUi
          : automationProof
            ? verifyN8nAutomationUi
            : process.env.ORCA_N8N_STUDIO_IMPORT_UI_PROOF === '1'
              ? verifyN8nStudioImportUi
              : process.env.ORCA_N8N_TERMINAL_CANCEL_UI_PROOF === '1'
                ? verifyErroredNativeCancellationUi
                : scopedProof
                  ? verifyN8nScopedControlsUi
                  : namespaceProof
                    ? verifyN8nEngineNamespaceUi
                    : controlsProof
                      ? verifyN8nExecutionControlsUi
                      : agentWorkflowProof
                        ? verifyN8nAgentWorkflowUi
                        : editorProof
                          ? verifyN8nEditorUi
                          : workflowProof
                            ? verifyN8nWorkflowUi
                            : verifyN8nEngineCardUi
    const receipt = await verify({
      browser,
      page,
      directory,
      input: JSON.parse(readFileSync(engineInputFile, 'utf8'))
    })
    writeFileSync(join(directory, 'behavior-receipt.json'), JSON.stringify(receipt, null, 2), {
      mode: 0o600
    })
    assert.deepEqual(errors, [])
    writeFileSync(join(directory, 'receipt.json'), JSON.stringify(receipt, null, 2))
    process.stdout.write(`${JSON.stringify({ directory, status: 'passed' })}\n`)
  } else {
    await page
      .getByRole('button', { name: 'Enable bridge', exact: true })
      .waitFor({ timeout: 30000 })
    assert.equal(
      await page.getByRole('button', { name: 'Export n8n credential' }).isDisabled(),
      true
    )
    await page.waitForFunction(() => {
      const button = document.querySelector('button')
      return button && getComputedStyle(button).height === '32px'
    })
    await page.screenshot({ path: join(directory, 'disabled.png') })
    await page.getByLabel('Local port').fill('0')
    await page.getByRole('button', { name: 'Enable bridge', exact: true }).click()
    await page.getByTestId('n8n-native-bridge-url').waitFor()
    const bridgeUrl = await page.getByTestId('n8n-native-bridge-url').innerText()
    assert.match(bridgeUrl, /^http:\/\/127\.0\.0\.1:\d+$/)
    assert.equal(
      await page.getByRole('button', { name: 'Export n8n credential' }).isEnabled(),
      true
    )
    const nativeStatus = await page.evaluate(() => window.n8nAcceptance.status())
    assert.equal(nativeStatus.hidden, true)
    assert.equal(nativeStatus.focused, false)
    const stored = JSON.parse(readFileSync(join(directory, 'settings.json'), 'utf8'))
    assert.equal(stored.n8nNativeHost.port, Number(new URL(bridgeUrl).port))
    await page.screenshot({ path: join(directory, 'enabled.png') })
    const lightBackground = await page
      .locator('main')
      .evaluate((element) => getComputedStyle(element).backgroundColor)
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await page.waitForFunction((light) => {
      const main = document.querySelector('main')
      return main && getComputedStyle(main).backgroundColor !== light
    }, lightBackground)
    await page.screenshot({ path: join(directory, 'enabled-dark.png') })
    await page.setViewportSize({ width: 420, height: 640 })
    await page.screenshot({ path: join(directory, 'enabled-narrow.png') })
    await page.evaluate(() => document.documentElement.classList.remove('dark'))

    await page.getByRole('button', { name: 'Disable bridge', exact: true }).click()
    await page.getByRole('button', { name: 'Enable bridge', exact: true }).waitFor()
    assert.equal(await page.getByTestId('n8n-native-bridge-url').count(), 0)
    assert.deepEqual(errors, [])
    writeFileSync(
      join(directory, 'receipt.json'),
      JSON.stringify(
        {
          status: 'passed',
          bridgeUrl,
          hidden: true,
          focused: false,
          realIpc: true,
          tailwindStylesVerified: true,
          darkAndNarrowScreenshots: true,
          realHost: true,
          sourceComponent: true,
          controlledSettingsFixture: true,
          providerExecution: false,
          appBuildOrPackage: false,
          installedAppUpdated: false,
          credentialDialogTest: 'covered by IPC and component tests; not opened in hidden UI'
        },
        null,
        2
      )
    )
    process.stdout.write(`${JSON.stringify({ directory, status: 'passed' })}\n`)
  }
} catch (error) {
  const safeError = redact(error.message)
  writeFileSync(
    join(directory, 'receipt.json'),
    JSON.stringify(
      { status: 'failed', error: safeError, stack: redact(error.stack ?? error.message) },
      null,
      2
    )
  )
  process.stderr.write(`${JSON.stringify({ directory, status: 'failed', error: safeError })}\n`)
  process.exitCode = 1
} finally {
  await browser?.close()
  await editorCdpRelay?.close()
  if (child.exitCode === null && child.pid) {
    child.kill('SIGTERM')
    const closed = await Promise.race([
      exits.then(() => true),
      new Promise((resolveWait) => setTimeout(() => resolveWait(false), 3000))
    ])
    if (!closed) {
      await forceTerminateProcessTree(child)
    }
  }
  writeFileSync(join(directory, 'host.log'), logs)
  controlsAuthentication?.cleanup()
}
