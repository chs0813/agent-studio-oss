import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { format } from 'oxfmt'

const root = fileURLToPath(
  new URL('../../resources/plugins/launch/agent-studio.easel/', import.meta.url)
)
const repository = fileURLToPath(new URL('../../', import.meta.url))
// Package the same audited report implementation used by the developer sync command.
const upstreamTools = join(root, 'modules/upstream_tools')
await mkdir(upstreamTools, { recursive: true })
for (const name of ['factory-sync-upstream.py', 'factory_derived.py', 'factory_imports.py']) {
  await writeFile(
    join(upstreamTools, name),
    await readFile(join(repository, 'config/scripts', name))
  )
}
const options = JSON.parse(await readFile(join(repository, '.oxfmtrc.json'), 'utf8'))
const formatting = Object.fromEntries(
  Object.entries(options).filter(([key]) => key !== '$schema' && key !== 'ignorePatterns')
)
async function writeFormatted(path, content) {
  const result = await format(path, content, formatting)
  if (result.errors.length) {
    throw new Error(`Could not format ${path}: ${JSON.stringify(result.errors)}`)
  }
  await writeFile(path, result.code)
}
const frontend = join(root, 'frontend')
async function formatFrontend(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      await formatFrontend(path)
    } else if (entry.name.endsWith('.js')) {
      await writeFormatted(path, await readFile(path, 'utf8'))
    }
  }
}
// Commit hooks format these Studio-owned sources too; hash their final bytes.
await formatFrontend(frontend)
const dashboard = await readFile(join(frontend, 'dashboard-panel.html'), 'utf8')
const result = await build({
  entryPoints: [join(frontend, 'workshop-panel.js')],
  bundle: true,
  write: false,
  format: 'iife',
  target: 'chrome120',
  minify: true
})
const template = await readFile(join(frontend, 'workshop-panel.html'), 'utf8')
const panels = await readFile(join(frontend, 'content-panels.html'), 'utf8')
const imageFields = await readFile(join(frontend, 'image-editing-fields.html'), 'utf8')
const skills = await readFile(join(frontend, 'skill-panel.html'), 'utf8')
const workflows = await readFile(join(frontend, 'workflow-panel.html'), 'utf8')
const documents = await readFile(join(frontend, 'document-panel.html'), 'utf8')
const mindmap = await readFile(join(frontend, 'mindmap-panel.html'), 'utf8')
const infographic = await readFile(join(frontend, 'infographic-panel.html'), 'utf8')
const dataReport = await readFile(join(frontend, 'data-report-panel.html'), 'utf8')
const charts = await readFile(join(frontend, 'chart-panel.html'), 'utf8')
const imageEnhance = await readFile(join(frontend, 'image-enhance-panel.html'), 'utf8')
const cards = await readFile(join(frontend, 'cards-panel.html'), 'utf8')
const services = await readFile(join(frontend, 'service-panel.html'), 'utf8')
const accounts = await readFile(join(frontend, 'account-panel.html'), 'utf8')
const conversation = await readFile(join(frontend, 'conversation-panel.html'), 'utf8')
const migrations = await readFile(join(frontend, 'migration-panel.html'), 'utf8')
const planning = await readFile(join(frontend, 'planning-panel.html'), 'utf8')
const publication = await readFile(join(frontend, 'publication-panel.html'), 'utf8')
const breakdown = await readFile(join(frontend, 'breakdown-panel.html'), 'utf8')
const trends = await readFile(join(frontend, 'trends-panel.html'), 'utf8')
const rss = await readFile(join(frontend, 'rss-panel.html'), 'utf8')
const news = await readFile(join(frontend, 'news-panel.html'), 'utf8')
// Generated validator templates contain blank indentation; normalize it before HTML formatting.
const script = result.outputFiles[0].text
  .replace(/^[ \t]+$/gm, '')
  .replaceAll('</script', '<\\/script')
await writeFormatted(
  join(root, 'panel.html'),
  template
    .replace('<!-- DASHBOARD_PANEL -->', dashboard)
    .replace('<!-- IMAGE_EDITING_FIELDS -->', imageFields)
    .replace('<!-- CONTENT_PANELS -->', panels)
    .replace('<!-- WORKFLOW_PANEL -->', workflows)
    .replace(
      '<!-- SKILL_PANEL -->',
      skills
        .replace('<!-- DOCUMENT_PANEL -->', documents)
        .replace('<!-- MINDMAP_PANEL -->', mindmap)
        .replace('<!-- INFOGRAPHIC_PANEL -->', infographic)
        .replace('<!-- DATA_REPORT_PANEL -->', dataReport)
        .replace('<!-- CHART_PANEL -->', charts)
        .replace('<!-- IMAGE_ENHANCE_PANEL -->', imageEnhance)
        .replace('<!-- CARDS_PANEL -->', cards)
    )
    .replace('<!-- SERVICE_PANEL -->', services)
    .replace('<!-- ACCOUNT_PANEL -->', accounts)
    .replace('<!-- CONVERSATION_PANEL -->', conversation)
    .replace('<!-- MIGRATION_PANEL -->', migrations)
    .replace('<!-- PLANNING_PANEL -->', planning)
    .replace('<!-- PUBLICATION_PANEL -->', publication)
    .replace('<!-- BREAKDOWN_PANEL -->', breakdown)
    .replace('<!-- TRENDS_PANEL -->', trends)
    .replace('<!-- RSS_PANEL -->', rss)
    .replace('<!-- NEWS_PANEL -->', news)
    .replace('<!-- WORKSHOP_SCRIPT -->', () => `<script>${script}</script>`)
)
for (const name of [
  'orca-plugin.json',
  'source-provenance.json',
  'modules/vendor/skills/catalogue.json',
  'modules/vendor/skills/task-resources.json',
  'modules/vendor/service-catalogue.json',
  'modules/vendor/account-platforms.json'
]) {
  const path = join(root, name)
  await writeFormatted(path, await readFile(path, 'utf8'))
}
async function removePythonCaches(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue
    }
    const child = join(directory, entry.name)
    await (entry.name === '__pycache__'
      ? rm(child, { recursive: true, force: true })
      : removePythonCaches(child))
  }
}
// Remove generated caches before hashing immutable install inputs.
await removePythonCaches(join(root, 'modules'))
// Why: ignored files (lint caches, local artifacts) never reach a clean checkout, so a hash
// that includes them passes locally and fails every clean packaging run.
const ignored = execFileSync(
  'git',
  ['status', '--porcelain', '--ignored=matching', '--untracked-files=all', '--', root],
  { cwd: repository, encoding: 'utf8' }
)
  .split('\n')
  .filter((line) => line.startsWith('!! '))
if (ignored.length > 0) {
  throw new Error(`Remove ignored files before hashing the Easel bundle:\n${ignored.join('\n')}`)
}
// Reuse the installer's canonical hash after formatting, so commit hooks cannot invalidate it.
const hashing = await build({
  entryPoints: [join(repository, 'src/main/plugins/plugin-content-hash.ts')],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm'
})
const module = await import(
  `data:text/javascript;base64,${Buffer.from(hashing.outputFiles[0].text).toString('base64')}`
)
const tree = await module.hashPluginTree(root)
if (!tree.ok) {
  throw new Error(tree.error)
}
const indexPath = join(root, '..', 'bundled-plugins.json')
const index = JSON.parse(await readFile(indexPath, 'utf8'))
const entry = index.plugins.find((plugin) => plugin.pluginKey === 'agent-studio.easel')
if (!entry) {
  throw new Error('Bundled Easel index entry is missing')
}
entry.contentHash = tree.hash
await writeFormatted(indexPath, JSON.stringify(index))
