/** Real public preparation, hidden panel IPC and original n8n conversion; not live Agent proof. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { spawnProcess } from '../../src/shared/child-process/run-process.ts'
import { forceTerminateProcessTree } from '../../src/shared/child-process/process-tree-termination.ts'
import { createElectronHomeIsolation } from '../../tests/e2e/helpers/electron-home-isolation.ts'
import { workshopTaskDefinition } from '../../src/renderer/src/components/factory/workshop-n8n-task.ts'
import { convertStudioNativeLinearFlow } from '../../src/main/workflow-n8n/n8n-studio-flow-conversion.ts'
import { buildReviewUi, verifyReviewUi } from './easel-review-ui-proof.mjs'

const directory = process.env.EASEL_RECIPE_PROOF_DIRECTORY
const electron = process.env.ELECTRON_EXEC_PATH
assert(directory && electron && process.env.ORCA_BACKGROUND_LAUNCH === '1')
mkdirSync(join(directory, 'workspace'), { recursive: true, mode: 0o700 })
await buildReviewUi(directory)
const main = join(directory, 'main.cjs')
await build({
  entryPoints: ['config/scripts/easel-workflow-recipes-ui-main.mjs'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  outfile: main
})
writeFileSync(
  join(directory, 'preload.cjs'),
  `const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('recipeProof',{
content:request=>ipcRenderer.invoke('easel-recipe-proof:content',request),
state:()=>ipcRenderer.invoke('easel-recipe-proof:state'),
finish:()=>ipcRenderer.send('easel-recipe-proof:finish')});`
)
const isolation = createElectronHomeIsolation({
  inheritedEnv: process.env,
  launchEnv: {},
  extraEnv: {},
  userDataDir: join(directory, 'profile')
})
const child = spawnProcess({
  program: electron,
  args: ['--password-store=basic', '--use-mock-keychain', main],
  env: { ...isolation.env, EASEL_RECIPE_PROOF_PROJECT: resolve('.') },
  stdio: ['ignore', 'pipe', 'pipe']
})
let browser
let log = ''
child.stderr.on('data', (buffer) => {
  log += buffer.toString()
})
try {
  const deadline = Date.now() + 20000
  while (
    !log.includes('DevTools listening on ') &&
    child.exitCode === null &&
    Date.now() < deadline
  ) {
    await new Promise((done) => setTimeout(done, 100))
  }
  const endpoint = log.match(/DevTools listening on (ws:\/\/\S+)/)?.[1]
  assert(endpoint, `Hidden Electron CDP unavailable; ${log.slice(-500)}`)
  browser = await chromium.connectOverCDP(endpoint)
  const page = browser.contexts()[0].pages()[0]
  await page.waitForSelector('[data-tab="workflows"]')
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--background', '#ffffff')
    document.documentElement.style.setProperty('--foreground', '#171717')
    window.addEventListener('message', async (event) => {
      if (event.source !== window || event.data?.type !== 'orca-panel-action') {
        return
      }
      const { requestId, params } = event.data
      try {
        const value = await window.recipeProof.content(params)
        window.postMessage({ type: 'orca-panel-action-result', requestId, ok: true, value }, '*')
      } catch (error) {
        window.postMessage(
          {
            type: 'orca-panel-action-result',
            requestId,
            ok: false,
            error: error instanceof Error ? error.message : 'Preparation failed'
          },
          '*'
        )
      }
    })
  })
  await page.locator('[data-tab="workflows"]').click()
  await page.waitForFunction(() => document.querySelector('#workflow-list')?.options.length === 6)
  const ids = await page
    .locator('#workflow-list option')
    .evaluateAll((items) => items.map((item) => item.value))
  const drafts = []
  const proofInput = `验收编号:${randomUUID()}。只使用已有材料和只读数据；缺口如实记录。验收不执行岗位任务。`
  for (const id of ids) {
    await page.locator('#workflow-list').selectOption(id)
    await page.locator('#workflow-input').fill(proofInput)
    await page.locator('#workflow-prepare').click()
    await page.waitForFunction(() => !document.querySelector('#workflow-prepare').disabled)
    const task = JSON.parse(readFileSync(join(directory, `${id}.json`), 'utf8')).value
    assert.equal(task.input, proofInput, 'Never reuse a stale prepared task from an earlier run')
    assert.match(await page.locator('#workflow-status').innerText(), /流程任务已准备/)
    const source = workshopTaskDefinition(
      {
        id: 'fixture-existing-agent',
        displayName: 'Existing role',
        workspaceId: 'fixture-workspace'
      },
      task.prompt,
      task.sourcePipeline
    )
    const converted = convertStudioNativeLinearFlow(source, {
      url: 'http://127.0.0.1:45321',
      credential: { kind: 'credential', id: 'fixture-not-installed', name: 'Fixture bridge' }
    })
    assert.equal(converted.config.promptTemplate, task.prompt)
    assert.equal(converted.draft.active, false)
    writeFileSync(join(directory, `${id}.n8n.json`), JSON.stringify(converted.draft, null, 2))
    drafts.push({
      id,
      steps: task.steps.map((step) => step.skill),
      n8nNodes: converted.draft.nodes.length
    })
  }
  await page.screenshot({ path: join(directory, 'workflows.png'), fullPage: true })
  const reviewConfiguration = await verifyReviewUi(page, directory)
  const state = await page.evaluate(() => window.recipeProof.state())
  assert.deepEqual(state, { visible: false, focused: false })
  writeFileSync(
    join(directory, 'summary.json'),
    JSON.stringify(
      {
        state,
        drafts,
        reviewConfiguration,
        evidence: 'Public preparation and original inactive n8n conversion, no Agent execution'
      },
      null,
      2
    )
  )
  await page.evaluate(() => window.recipeProof.finish())
} finally {
  await browser?.close().catch(() => {})
  await forceTerminateProcessTree(child)
  writeFileSync(join(directory, 'electron.log'), log)
}
