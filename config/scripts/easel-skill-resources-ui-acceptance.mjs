/** Real hidden panel/CDP/IPC/Python skill-resource preparation flow, without building or installing the application. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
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
const skillName = process.env.EASEL_UI_SKILL_NAME ?? 'skill-voice-builder'
const fixtures = {
  'skill-voice-builder': {
    count: 4,
    word: '声音画像',
    input: '建立创作者文风，use samples',
    heading: '不得把默认样本当成用户本人'
  },
  'video-to-article': {
    count: 2,
    word: '转录',
    input: 'inputs/source.mp4改写通用图文，配图3张。',
    heading: '视频转文章共享接线'
  },
  'paper-explainer': {
    count: 22,
    word: '论文',
    input: '解读inputs/paper.pdf，图文及横版16:9视频。',
    heading: '论文任务共享接线'
  },
  'gzh-design': {
    count: 19,
    word: '公众号',
    input: '将article.md一键排成公众号文章，不发布。',
    heading: '公众号排版共享接线'
  }
}
const fixture = fixtures[skillName]
assert(fixture)
const voice = skillName === 'skill-voice-builder'
const resourceCount = fixture.count
const modules = resolve('resources/plugins/launch/agent-studio.easel/modules')
const parent = resolve('node_modules/.cache/easel-skill-resources-ui')
mkdirSync(parent, { recursive: true })
const directory = mkdtempSync(join(parent, 'hidden-panel-'))
const workspace = join(directory, 'workspace')
mkdirSync(workspace)
await build({
  entryPoints: ['config/scripts/easel-skill-resources-ui-main.mjs'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  outfile: join(directory, 'main.cjs')
})
writeFileSync(
  join(directory, 'preload.cjs'),
  `const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('voiceProof',{content:r=>ipcRenderer.invoke('voice-proof:content',r),state:()=>ipcRenderer.invoke('voice-proof:state'),finish:()=>ipcRenderer.send('voice-proof:finish')});`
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
    EASEL_VOICE_UI_DIRECTORY: directory,
    EASEL_VOICE_UI_PROJECT: resolve('.')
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
  await page.waitForSelector('#skill-query', { state: 'attached' })
  await page.evaluate(() => {
    window.addEventListener('message', async (event) => {
      if (event.source !== window || event.data?.type !== 'orca-panel-action') {
        return
      }
      const { requestId, action, params } = event.data
      if (!['content.read', 'content.write'].includes(action)) {
        return
      }
      try {
        const value = await window.voiceProof.content(params)
        window.postMessage({ type: 'orca-panel-action-result', requestId, ok: true, value }, '*')
      } catch (error) {
        window.postMessage(
          { type: 'orca-panel-action-result', requestId, ok: false, error: error.message },
          '*'
        )
      }
    })
  })
  await page.locator('[data-tab="skills"]').click()
  await page.waitForFunction(() =>
    document.querySelector('#skill-status')?.textContent.includes('Done')
  )
  await page.locator('#skill-query').fill(skillName)
  await page.locator('#skill-refresh').click()
  await page.waitForFunction(() =>
    document.querySelector('#skill-status')?.textContent.includes('Done')
  )
  await page.locator('#skill-list').selectOption(skillName)
  await page.waitForFunction(
    (word) => document.querySelector('#skill-description')?.textContent.includes(word),
    fixture.word
  )
  assert(await page.locator('#skill-task').isVisible())
  await page.locator('#skill-input').fill(fixture.input)
  await page.locator('#skill-prepare').click()
  await page.waitForFunction(() =>
    document.querySelector('#skill-status')?.textContent.includes('Review and send')
  )
  const state = await page.evaluate(() => window.voiceProof.state())
  assert.deepEqual(state, { visible: false, focused: false })
  await page.screenshot({ path: join(directory, `${skillName}-preparation.png`) })
  const calls = readFileSync(join(directory, 'content-calls.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map(JSON.parse)
  const prepared = calls.filter(({ request }) => request.operation === 'skills.prepare')
  assert.equal(prepared.length, 1)
  const task = prepared[0].result.value
  assert.equal(task.name, skillName)
  assert.equal(task.references.length, resourceCount)
  assert(task.prompt.includes(fixture.heading))
  if (voice) {
    assert(task.prompt.includes('## Batch 1') && task.prompt.includes('## Batch 2'))
  }
  const root = join(modules, 'vendor/skills', skillName)
  assert(task.prompt.includes(readFileSync(join(root, 'SKILL.md'), 'utf8')))
  for (const reference of task.references) {
    let path = join(root, reference.filename)
    if (reference.filename.startsWith('modules/')) {
      path = join(modules, reference.filename.replace('modules/', ''))
    } else if (reference.filename.startsWith('skills/shared/')) {
      path = join(modules, 'vendor/shared', reference.filename.replace('skills/shared/', ''))
    } else if (reference.filename.startsWith('skills/')) {
      path = join(modules, 'vendor', reference.filename)
    }
    const bytes = readFileSync(path)
    assert.equal(reference.sha256, `sha256:${createHash('sha256').update(bytes).digest('hex')}`)
    assert(task.prompt.includes(bytes.toString('utf8')))
  }
  writeFileSync(
    join(directory, 'result.json'),
    JSON.stringify(
      {
        status: 'pass',
        sourcePanelOnly: true,
        installedAppVerified: false,
        genericPluginHostRouteVerified: false,
        actualNativeComposerVerified: false,
        preparationCalls: 1,
        originalResources: resourceCount,
        skillName,
        hidden: true,
        focused: false,
        userDataDir: join(directory, 'profile')
      },
      null,
      2
    )
  )
  await page.evaluate(() => window.voiceProof.finish())
  console.log(JSON.stringify({ directory, status: 'pass' }))
} finally {
  await browser?.close().catch(() => {})
  await forceTerminateProcessTree(child)
  writeFileSync(join(directory, 'electron.log'), log)
}
