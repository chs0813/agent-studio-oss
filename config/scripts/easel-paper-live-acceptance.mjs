/** One retained Hermes identity; only native home, session and fictional article are isolated. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { createElectronHomeIsolation } from '../../tests/e2e/helpers/electron-home-isolation.ts'
import { prepareRoleTemplateHermesFixture } from './managed-agent-role-template-hermes-fixture.mjs'

const root = resolve('.')
const roster = process.env.ORCA_N8N_EASEL_AGENT_PROFILE
assert(roster && roster.includes('studio-stable-test-roster'))
assert(process.env.N8N_NODE_PATH && process.env.N8N_CLI_PATH && process.env.ORCA_MEDIA_PYTHON)
const agent = JSON.parse(readFileSync(roster, 'utf8')).managedAgentInstances.find(
  (value) => value.id === 'installed-hermes-ui-seed'
)
assert(agent?.system === 'hermes')
const base = join(homedir(), '.codex/.tmp/agent-studio-easel')
mkdirSync(base, { recursive: true })
const directory = mkdtempSync(join(base, 'paper-'))
writeFileSync(join(base, 'paper-live-pointer.json'), JSON.stringify({ directory }), { mode: 0o600 })
const source = resolve('node_modules/.cache/easel-paper-live-input/faster-rcnn-l3aq9wie')
const inputs = join(directory, 'inputs')
mkdirSync(inputs)
for (const [from, to] of [
  ['assets/paper.pdf', 'paper.pdf'],
  ['source.json', 'source.json'],
  ['selected-original-figures/source.json', 'figure-source.json'],
  ['selected-original-figures/figure-1.png', 'figure-1.png'],
  ['selected-original-figures/figure-2.png', 'figure-2.png']
]) {
  copyFileSync(join(source, from), join(inputs, to))
}
const prepared = spawnSync(
  process.env.ORCA_MEDIA_PYTHON,
  [
    '-B',
    resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
    '--workspace',
    directory
  ],
  {
    input: JSON.stringify({
      operation: 'skills.prepare',
      name: 'paper-explainer',
      input:
        '真实Faster R-CNN论文图文与配音字幕视频双产线；大众AI科普、1920x1080、2–4分钟、仅本地准备。'
    }),
    encoding: 'utf8'
  }
)
assert.equal(prepared.status, 0, prepared.stderr)
const task = JSON.parse(prepared.stdout).value
assert.equal(task.references.length, 22)
writeFileSync(join(directory, 'paper-task.md'), task.prompt)
const previous = process.env.ORCA_EASEL_PAPER_RESUME_DIRECTORY
if (previous) {
  assert(previous.startsWith(`${base}/paper-`))
  const prior = JSON.parse(readFileSync(join(previous, 'parent-result.json'), 'utf8'))
  assert(prior.code !== 0, 'Resume only a terminal failed acceptance; never resend a live turn')
  const terminal = spawnSync(
    process.env.ORCA_MEDIA_PYTHON,
    [
      '-c',
      'import sqlite3,sys; c=sqlite3.connect("file:"+sys.argv[1]+"?mode=ro",uri=True); states=[r[0] for r in c.execute("select status from native_chat_queue_items")]; assert states and all(s=="completed" for s in states)',
      join(previous, 'queue.sqlite')
    ],
    { encoding: 'utf8' }
  )
  assert.equal(
    terminal.status,
    0,
    'Prior native tasks must be authoritatively completed before resuming'
  )
  const reused = [
    'article.md',
    'assets/paper.pdf',
    'assets/asset-library.json',
    'assets/script.md',
    'assets/slide-plan.json',
    'assets/ingest-receipts.json',
    'assets/production-evidence.json',
    'assets/parsed/content.txt',
    'assets/parsed/parse-meta.json',
    'assets/parsed/figures/figure-1.png',
    'assets/parsed/figures/figure-2.png',
    ...Array.from({ length: 8 }, (_, i) => `assets/narration-${String(i + 1).padStart(2, '0')}.txt`)
  ]
  const files = {}
  for (const name of reused) {
    const relative = `outputs/faster-rcnn/${name}`
    mkdirSync(dirname(join(directory, relative)), { recursive: true })
    copyFileSync(join(previous, relative), join(directory, relative))
    files[relative] = createHash('sha256')
      .update(readFileSync(join(directory, relative)))
      .digest('hex')
  }
  writeFileSync(
    join(directory, 'resume-input.json'),
    JSON.stringify(
      {
        previousDirectory: previous,
        previousBinding: JSON.parse(readFileSync(join(previous, 'bindings.json'), 'utf8'))[0],
        previousEngineSucceeded: false,
        files
      },
      null,
      2
    ),
    { mode: 0o600 }
  )
}

const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const configurations = [roster, join(homedir(), '.hermes/profiles/muse/config.yaml')]
const before = configurations.map(hash)
const modules = 'resources/plugins/launch/agent-studio.easel/modules'
const originals = readdirSync(join(modules, 'vendor/skills/paper-explainer'), {
  recursive: true,
  withFileTypes: true
})
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name))
const sources = [
  'config/scripts/easel-paper-workflow.real.test.ts',
  'config/scripts/easel-paper-live-acceptance.mjs',
  'config/scripts/easel-cross-system-engine.ts',
  `${modules}/content_bridge.py`,
  `${modules}/content_paper_slides.py`,
  `${modules}/content_tts.py`,
  `${modules}/content_short_video.py`,
  `${modules}/paper_slide_font.py`,
  `${modules}/content_skill_tasks.py`,
  `${modules}/paper_task.py`,
  `${modules}/vendor/skills/task-resources.json`,
  'config/scripts/easel-paper-production-prompt.ts',
  'tests/tools/verify-easel-paper-production.py',
  'src/shared/media/easel-content-requests.ts',
  'src/shared/media/easel-content-results.ts',
  ...originals
]
const snapshot = Object.fromEntries(sources.map((path) => [path, hash(path)]))
writeFileSync(join(directory, 'source-snapshot.json'), JSON.stringify(snapshot, null, 2))
const isolation = createElectronHomeIsolation({
  inheritedEnv: process.env,
  launchEnv: {},
  extraEnv: { PLAYWRIGHT_BROWSERS_PATH: join(homedir(), 'Library/Caches/ms-playwright') },
  userDataDir: directory
})
const fixture = prepareRoleTemplateHermesFixture(isolation.isolatedHome)
try {
  const visionRoute = spawnSync(
    process.env.ORCA_MEDIA_PYTHON,
    [
      '-c',
      'import pathlib,sys,yaml; p=pathlib.Path(sys.argv[1]); c=yaml.safe_load(p.read_text()); v=c["auxiliary"]["vision"]; assert v["provider"]=="agent-gateway"; v["model"]="auto"; p.write_text(yaml.safe_dump(c,allow_unicode=True,sort_keys=False)); assert yaml.safe_load(p.read_text())["auxiliary"]["vision"]["model"]=="auto"',
      join(fixture.env.HERMES_HOME, 'config.yaml')
    ],
    { encoding: 'utf8' }
  )
  assert.equal(visionRoute.status, 0, 'Configure only the isolated Hermes vision route to Auto')
  const result = await runProcess({
    program: process.env.N8N_NODE_PATH,
    args: [
      join(root, 'node_modules/vitest/vitest.mjs'),
      'run',
      'config/scripts/easel-paper-workflow.real.test.ts'
    ],
    cwd: root,
    env: { ...isolation.env, ...fixture.env, ORCA_EASEL_PAPER_LIVE_DIRECTORY: directory },
    timeoutMs: null,
    maxOutputBytes: 512 * 1024,
    terminationBarrier: true
  })
  writeFileSync(join(directory, 'test.log'), result.stdout + result.stderr, { mode: 0o600 })
  assert.deepEqual(
    configurations.map(hash),
    before,
    'Keep the retained identity and host configuration unchanged'
  )
  assert.deepEqual(Object.fromEntries(sources.map((path) => [path, hash(path)])), snapshot)
  writeFileSync(
    join(directory, 'parent-result.json'),
    JSON.stringify(
      {
        code: result.code,
        directory,
        reusedIdentity: agent.id,
        model: 'agent-gateway-auto',
        configurationUnchanged: true,
        sourceUnchanged: true,
        externalPublishing: false,
        applicationBuild: false
      },
      null,
      2
    ),
    { mode: 0o600 }
  )
  assert.equal(
    result.code,
    0,
    `Inspect ${join(directory, 'test.log')}; never resend uncertain turns`
  )
  process.stdout.write(`${JSON.stringify({ status: 'passed', directory })}\n`)
} finally {
  fixture.cleanup()
}
