/** Real hidden panel/CDP/IPC/Python image flow, without building or installing the application. */
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { spawnProcess } from '../../src/shared/child-process/run-process.ts'
import { forceTerminateProcessTree } from '../../src/shared/child-process/process-tree-termination.ts'
import { createElectronHomeIsolation } from '../../tests/e2e/helpers/electron-home-isolation.ts'
assert.equal(process.env.ORCA_BACKGROUND_LAUNCH, '1')
const electron = process.env.ELECTRON_EXEC_PATH
assert(electron)
const parent = resolve('node_modules/.cache/easel-memes-ui')
mkdirSync(parent, { recursive: true })
const directory = mkdtempSync(join(parent, 'hidden-panel-'))
const workspace = join(directory, 'workspace')
mkdirSync(workspace)
copyFileSync('tests/fixtures/easel/image-input.png', join(workspace, 'input.png'))
await build({
  entryPoints: ['config/scripts/easel-memes-ui-main.mjs'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  outfile: join(directory, 'main.cjs')
})
writeFileSync(
  join(directory, 'preload.cjs'),
  `const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('memeProof',{image:r=>ipcRenderer.invoke('meme-proof:image',r),state:()=>ipcRenderer.invoke('meme-proof:state'),finish:()=>ipcRenderer.send('meme-proof:finish')});`
)
const isolation = createElectronHomeIsolation({
  inheritedEnv: process.env,
  launchEnv: {},
  extraEnv: {},
  userDataDir: join(directory, 'profile')
})
const child = spawnProcess({
  program: electron,
  args: ['--password-store=basic', '--use-mock-keychain', join(directory, 'main.cjs')],
  env: {
    ...isolation.env,
    EASEL_MEME_UI_DIRECTORY: directory,
    EASEL_MEME_UI_PROJECT: resolve('.')
  },
  stdio: ['ignore', 'pipe', 'pipe']
})
let browser
let log = ''
child.stderr.on('data', (buffer) => {
  log += buffer.toString()
})
try {
  const deadline = Date.now() + 25000
  while (
    !log.includes('DevTools listening on ') &&
    child.exitCode === null &&
    Date.now() < deadline
  ) {
    await new Promise((done) => setTimeout(done, 100))
  }
  const endpoint = log.match(/DevTools listening on (ws:\/\/\S+)/)?.[1]
  assert(endpoint, `Hidden CDP unavailable: ${log.slice(-700)}`)
  browser = await chromium.connectOverCDP(endpoint)
  const page = browser.contexts()[0].pages()[0]
  await page.waitForSelector('#image-operation')
  await page.evaluate(() => {
    window.addEventListener('message', async (event) => {
      if (event.source !== window || event.data?.type !== 'orca-panel-action') {
        return
      }
      const { requestId, action, params } = event.data
      if (action !== 'images.process') {
        return
      }
      try {
        const value = await window.memeProof.image(params)
        window.postMessage({ type: 'orca-panel-action-result', requestId, ok: true, value }, '*')
      } catch (error) {
        window.postMessage(
          { type: 'orca-panel-action-result', requestId, ok: false, error: error.message },
          '*'
        )
      }
    })
  })
  await page.locator('#input').fill('input.png')
  await page.locator('#image-operation').selectOption('meme')
  await page.locator('#image-meme-top').fill('中文标题')
  for (const layout of ['overlay', 'top-bar', 'bottom-bar']) {
    await page.locator('#image-meme-layout').selectOption(layout)
    await page.locator('#output').fill(`outputs/${layout}.png`)
    await page.locator('#resize').click()
    await page.waitForFunction(
      (path) => document.querySelector('#status')?.textContent.includes(path),
      `outputs/${layout}.png`
    )
    const state = await page.evaluate(() => window.memeProof.state())
    assert.deepEqual(state, { visible: false, focused: false })
    await page.screenshot({ path: join(directory, `${layout}-panel.png`) })
  }
  const calls = readFileSync(join(directory, 'image-calls.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map(JSON.parse)
  assert.equal(calls.length, 3)
  for (const { request, result } of calls) {
    assert.equal(request.operation, 'meme')
    assert.equal(request.top, '中文标题')
    assert.equal(result.format, 'PNG')
    const bytes = readFileSync(join(workspace, result.path))
    assert.equal(result.sha256, `sha256:${createHash('sha256').update(bytes).digest('hex')}`)
    assert.equal(bytes.length, result.byteLength)
  }
  writeFileSync(
    join(directory, 'result.json'),
    JSON.stringify(
      {
        status: 'pass',
        sourcePanelOnly: true,
        installedAppVerified: false,
        calls: calls.length,
        hidden: true,
        focused: false
      },
      null,
      2
    )
  )
  await page.evaluate(() => window.memeProof.finish())
  console.log(JSON.stringify({ directory, status: 'pass' }))
} finally {
  await browser?.close().catch(() => {})
  await forceTerminateProcessTree(child)
  writeFileSync(join(directory, 'electron.log'), log)
}
