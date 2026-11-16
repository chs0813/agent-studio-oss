import {
  stats,
  rulesFixture,
  subscriptionsFixture,
  toolsFixture,
  fileRootsFixture,
  knowledgeDetailFixture,
  knowledgeReviewFixture,
  fileEntriesFixture
} from './studio-data-page-proof-fixtures.mjs'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import electron from 'electron'
assert.equal(process.env.ORCA_BACKGROUND_LAUNCH, '1')
const pageId = process.env.STUDIO_PAGE_ID || 'studio-knowledge'
const detailProof = process.env.STUDIO_KNOWLEDGE_DETAIL_PROOF === '1'
const output = resolve(
  process.env.STUDIO_PAGE_EVIDENCE || 'docs/agent-studio/evidence/q1-2026-11-01'
)
const directory = mkdtempSync(join(tmpdir(), 'studio-page-proof-'))
mkdirSync(output, { recursive: true })
const source = `import {createRoot} from 'react-dom/client';
import {i18n} from './src/renderer/src/i18n/i18n';
import {StudioDataPage} from './src/renderer/src/components/studio-data-pages/StudioDataPage';
${['en', 'zh', 'ja', 'ko', 'fr', 'es'].map((lang) => `import ${lang} from './src/renderer/src/i18n/locales/${lang}.json';`).join('\n')}
const languages={en,zh,ja,ko,fr,es};
Object.defineProperty(window,'api',{value:{fs:{readDir:async()=>(${JSON.stringify(fileEntriesFixture)}),readFile:async()=>({content:'Fixture asset preview',isBinary:false})},studioKnowledge:{detail:async()=>{window.fixtureDetailCalls=(window.fixtureDetailCalls||0)+1;return (${JSON.stringify(knowledgeDetailFixture)})},read:async request=>request.kind==='stats'?{ok:true,kind:'stats',value:${JSON.stringify(stats)}}:{ok:true,kind:request.kind,value:{items:[${JSON.stringify(knowledgeReviewFixture)}],cursor:null}}},studioTools:{mcpInventory:async()=>(${JSON.stringify(toolsFixture)})},managedAgents:{getDirectory:async()=>({profiles:[]}),list:async()=>[{id:'fixture-agent',displayName:'Review Agent'}]},studioSubscriptions:{read:async()=>(${JSON.stringify(subscriptionsFixture)})},settings:{get:async()=>({studioRuntimeParameters:${JSON.stringify({ subscriptionRotation: { rotationUsedPercent: rulesFixture.rotationUsedPercent, quotaSnapshotMaxAgeSeconds: rulesFixture.quotaSnapshotMaxAgeSeconds }, quotaProbeSeconds: rulesFixture.quotaProbeSeconds, quotaRecoveryMode: rulesFixture.quotaRecoveryMode })}}),set:async()=>({})},shell:{openUrl:async()=>{}}}});
for(const [language,resources] of Object.entries(languages)) i18n.addResourceBundle(language,'translation',resources,true,true);
async function main(){await i18n.changeLanguage(new URLSearchParams(location.search).get('locale')||'zh');createRoot(document.getElementById('root')).render(<StudioDataPage pageId={${JSON.stringify(pageId)}} knowledgeProvider={{read:request=>window.api.studioKnowledge.read(request),loadDetail:id=>window.api.studioKnowledge.detail({knowledgeId:id})}} onRequestKnowledgeApproval={${detailProof ? 'async()=>{}' : 'undefined'}}/>)}void main();`
await build({
  stdin: { contents: source, resolveDir: resolve('.'), loader: 'tsx' },
  bundle: true,
  plugins: [
    {
      name: 'fixture-file-catalog',
      setup(builder) {
        builder.onResolve({ filter: /studio-file-runtime$/ }, () => ({
          path: 'catalog',
          namespace: 'fixture-file-catalog'
        }))
        builder.onLoad({ filter: /.*/, namespace: 'fixture-file-catalog' }, () => ({
          contents: `export const loadStudioFileRoots=async()=>(${JSON.stringify(fileRootsFixture)});export const studioFileContext=()=>({settings:{activeRuntimeEnvironmentId:null},worktreeId:'folder:public',worktreePath:'/fixture/公共'});export const studioFileUploadContext=(root)=>({context:studioFileContext(root),assertCurrent:()=>{}});export const studioFilePath=(root,parts)=>[root.path,...parts].join('/');export const isStudioFileSegment=(part)=>!!part && !part.includes('/');`,
          loader: 'js'
        }))
      }
    },
    {
      name: 'fixture-store',
      setup(builder) {
        builder.onResolve({ filter: /^(?:@\/store|..\/..\/store)$/ }, () => ({
          path: 'store',
          namespace: 'fixture-store'
        }))
        builder.onLoad({ filter: /.*/, namespace: 'fixture-store' }, () => ({
          contents:
            'export const useAppStore=(select)=>select({repos:[],openSkillsSharedLinks:()=>{}})',
          loader: 'js'
        }))
      }
    },
    {
      name: 'fixture-native-account-manager',
      setup(builder) {
        builder.onResolve(
          {
            filter:
              /(?:SubscriptionAccountConnections|SkillsPage|ShareSkillsSettingsPane|McpConfigSection)$/
          },
          (args) => ({
            path: args.path,
            namespace: 'fixture-account-ui'
          })
        )
        builder.onLoad({ filter: /.*/, namespace: 'fixture-account-ui' }, () => ({
          contents:
            'export const SubscriptionAccountConnections = () => null;export default ()=>null;export const ShareSkillsSettingsPane=()=>null;export const McpConfigSection=()=>null',
          loader: 'js'
        }))
      }
    }
  ],
  platform: 'browser',
  format: 'iife',
  jsx: 'automatic',
  alias: { '@': resolve('src/renderer/src') },
  define: { 'process.env.NODE_ENV': '"production"' },
  outfile: join(directory, 'renderer.js'),
  logLevel: 'silent'
})
const styles = [
  ...readFileSync('out/renderer/index.html', 'utf8').matchAll(/<link[^>]*href="([^"\n]+\.css)"/g)
].map((match) => pathToFileURL(resolve('out/renderer', match[1])).href)
assert(styles.length > 0, 'Build the current renderer before screenshot proof')
writeFileSync(
  join(directory, 'index.html'),
  `<!doctype html><html class="dark"><head><meta charset="UTF-8">${styles.map((href) => `<link rel="stylesheet" href="${href}">`).join('')}</head><body><div id="root"></div><script src="./renderer.js"></script></body></html>`
)
writeFileSync(
  join(directory, 'preload.cjs'),
  "const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('studioProofNative',{state:()=>ipcRenderer.invoke('studio-proof:state'),finish:()=>ipcRenderer.send('studio-proof:finish')});"
)
const child = spawn(
  process.env.ELECTRON_EXEC_PATH || electron,
  [
    '--password-store=basic',
    '--use-mock-keychain',
    resolve('config/scripts/studio-data-page-proof-main.mjs')
  ],
  { env: { ...process.env, STUDIO_PAGE_PROOF_DIR: directory }, stdio: ['ignore', 'pipe', 'pipe'] }
)
let log = ''
child.stderr.on('data', (bytes) => (log += bytes.toString()))
let browser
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
  assert(endpoint, log.slice(-800))
  browser = await chromium.connectOverCDP(endpoint)
  const page = browser.contexts()[0].pages()[0]
  await page.locator('[data-studio-page]').waitFor()
  const receipts = []
  for (const locale of ['zh', 'en', 'ja', 'ko', 'fr', 'es']) {
    await page.goto(`${pathToFileURL(join(directory, 'index.html')).href}?locale=${locale}`)
    await page.locator(`[data-studio-page="${pageId}"]`).waitFor()
    await page
      .locator(pageId === 'studio-tools' ? 'form' : pageId === 'studio-files' ? 'li' : 'article')
      .first()
      .waitFor()
    assert.equal(
      await page
        .locator('[data-studio-page]')
        .evaluate((element) => getComputedStyle(element).paddingTop),
      '20px',
      'Canonical renderer styles must be loaded'
    )
    if (detailProof && pageId === 'studio-knowledge') {
      await page.locator('article').first().getByRole('button').first().click()
      await page.getByRole('dialog').getByText('a'.repeat(64), { exact: true }).waitFor()
      await page.getByRole('dialog').locator('summary').click()
      assert.equal(await page.evaluate(() => window.fixtureDetailCalls), 1)
    }
    const state = await page.evaluate(() => window.studioProofNative.state())
    assert.deepEqual(state, { visible: false, focused: false })
    await page.screenshot({
      path: join(
        output,
        `${locale}-${pageId === 'studio-knowledge' ? (detailProof ? 'canonical-detail' : 'review') : pageId === 'studio-tools' ? 'mcp' : pageId === 'studio-files' ? 'browse' : 'accounts'}.png`
      ),
      fullPage: true
    })
    receipts.push({ locale, ...state, title: await page.locator('h1').textContent() })
  }
  await page.goto(`${pathToFileURL(join(directory, 'index.html')).href}?locale=zh`)
  await page
    .locator(pageId === 'studio-tools' ? 'form' : pageId === 'studio-files' ? 'li' : 'article')
    .first()
    .waitFor()
  if (pageId === 'studio-knowledge') {
    await page.getByRole('tab').nth(2).click()
    await page.getByRole('table').waitFor()
    await page.screenshot({ path: join(output, 'zh-runtime.png'), fullPage: true })
  } else if (pageId === 'studio-subscriptions') {
    await page.getByRole('tab').nth(1).click()
    await page.getByRole('spinbutton').first().waitFor()
    await page.screenshot({ path: join(output, 'zh-rules.png'), fullPage: true })
    await page.getByRole('tab').nth(2).click()
    await page
      .locator(pageId === 'studio-tools' ? 'form' : pageId === 'studio-files' ? 'li' : 'article')
      .first()
      .waitFor()
    await page.screenshot({ path: join(output, 'zh-decisions.png'), fullPage: true })
  }
  if (pageId === 'studio-files') {
    await page.getByRole('button', { name: 'brand.md', exact: true }).click()
    await page.getByRole('dialog').waitFor()
    await page.screenshot({ path: join(output, 'zh-preview.png'), fullPage: true })
  }
  writeFileSync(
    join(output, 'ui-proof.json'),
    `${JSON.stringify(
      {
        pageId,
        kind: 'isolated Electron component proof with controlled fixtures',
        realBackend: false,
        view: detailProof ? 'canonical-detail' : 'default',
        receipts
      },
      null,
      2
    )}\n`
  )
  await page.evaluate(() => window.studioProofNative.finish())
  if (child.exitCode === null) {
    await new Promise((done) => child.once('exit', done))
  }
  assert.equal(child.exitCode, 0)
  console.log(JSON.stringify({ pageId, locales: receipts.length, exitCode: child.exitCode }))
} finally {
  await browser?.close()
  if (child.exitCode === null) {
    child.kill('SIGTERM')
    await new Promise((done) => child.once('exit', done))
  }
  rmSync(directory, { recursive: true, force: true })
}
