/** Reuse a retained Agent and actual images; only the test home/session is isolated. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { createElectronHomeIsolation } from '../../tests/e2e/helpers/electron-home-isolation.ts'
import { prepareRoleTemplateHermesFixture } from './managed-agent-role-template-hermes-fixture.mjs'

const roster = process.env.ORCA_N8N_EASEL_AGENT_PROFILE
assert(roster?.includes('studio-stable-test-roster'))
assert(process.env.N8N_NODE_PATH && process.env.N8N_CLI_PATH && process.env.ORCA_MEDIA_PYTHON)
const agent = JSON.parse(readFileSync(roster, 'utf8')).managedAgentInstances.find(
  (value) => value.id === 'installed-hermes-ui-seed'
)
assert(agent?.system === 'hermes')
const source = process.env.ORCA_EASEL_PAPER_VISION_SOURCE
const base = join(homedir(), '.codex/.tmp/agent-studio-easel')
assert(source?.startsWith(`${base}/paper-`))
assert.equal(JSON.parse(readFileSync(join(source, 'result.json'), 'utf8')).status, 'passed')
mkdirSync(base, { recursive: true })
const directory = mkdtempSync(join(base, 'paper-vision-'))
writeFileSync(join(base, 'paper-vision-pointer.json'), JSON.stringify({ directory }), {
  mode: 0o600
})
mkdirSync(join(directory, 'images'))
const names = [
  'assets/contact-sheet-resumed-2.jpg',
  'assets/slides/slide_03.png',
  'assets/slides/slide_04.png',
  'assets/slides/slide_06.png'
]
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const images = names.map((name) => `images/${name.split('/').at(-1)}`)
const hashes = {}
for (const [index, name] of names.entries()) {
  const original = join(source, 'outputs/faster-rcnn', name)
  copyFileSync(original, join(directory, images[index]))
  hashes[images[index]] = hash(original)
  assert.equal(hash(join(directory, images[index])), hashes[images[index]])
}
writeFileSync(join(directory, 'input.json'), JSON.stringify({ source, images, hashes }, null, 2))
const originals = [roster, join(homedir(), '.hermes/profiles/muse/config.yaml')]
const before = originals.map(hash)
const sources = [
  'config/scripts/easel-paper-vision-acceptance.mjs',
  'config/scripts/easel-paper-vision.real.test.ts',
  'tests/tools/verify-easel-paper-vision.py'
]
const snapshot = Object.fromEntries(sources.map((path) => [path, hash(path)]))
writeFileSync(join(directory, 'source-snapshot.json'), JSON.stringify(snapshot, null, 2))
const isolation = createElectronHomeIsolation({
  inheritedEnv: process.env,
  launchEnv: {},
  extraEnv: {},
  userDataDir: directory
})
const fixture = prepareRoleTemplateHermesFixture(isolation.isolatedHome)
try {
  const configured = spawnSync(
    process.env.ORCA_MEDIA_PYTHON,
    [
      '-c',
      'import pathlib,sys,yaml; p=pathlib.Path(sys.argv[1]); c=yaml.safe_load(p.read_text()); v=c["auxiliary"]["vision"]; assert v["provider"]=="agent-gateway"; v["model"]="auto"; p.write_text(yaml.safe_dump(c,allow_unicode=True,sort_keys=False)); assert yaml.safe_load(p.read_text())["auxiliary"]["vision"]["model"]=="auto"',
      join(fixture.env.HERMES_HOME, 'config.yaml')
    ],
    { encoding: 'utf8' }
  )
  assert.equal(configured.status, 0, 'Set Auto only in the isolated fixture')
  let code = 0
  for (const [label, test, extraEnv] of [
    [
      'live',
      'config/scripts/easel-paper-vision.real.test.ts',
      { ORCA_EASEL_PAPER_VISION_DIRECTORY: directory }
    ],
    [
      'cold',
      'config/scripts/easel-paper-persisted.real.test.ts',
      { ORCA_EASEL_PAPER_COLD_DIRECTORY: directory }
    ]
  ]) {
    assert(typeof label === 'string' && typeof test === 'string' && typeof extraEnv === 'object')
    const result = await runProcess({
      program: process.env.N8N_NODE_PATH,
      args: [resolve('node_modules/vitest/vitest.mjs'), 'run', test],
      cwd: resolve('.'),
      env: { ...isolation.env, ...fixture.env, ...extraEnv },
      timeoutMs: null,
      maxOutputBytes: 512 * 1024,
      terminationBarrier: true
    })
    writeFileSync(join(directory, `${label}-test.log`), result.stdout + result.stderr, {
      mode: 0o600
    })
    code = result.code
    if (code !== 0) {
      break
    }
  }
  assert.deepEqual(originals.map(hash), before)
  assert.deepEqual(Object.fromEntries(sources.map((path) => [path, hash(path)])), snapshot)
  writeFileSync(
    join(directory, 'parent-result.json'),
    JSON.stringify(
      {
        code,
        directory,
        reusedIdentity: agent.id,
        model: 'agent-gateway-auto',
        auxiliaryModel: 'auto',
        originalConfigurationsUnchanged: true,
        sourceUnchanged: true,
        newAgentCreated: false,
        externalPublishing: false,
        applicationBuild: false
      },
      null,
      2
    ),
    { mode: 0o600 }
  )
  assert.equal(code, 0, `Inspect ${directory}/live-test.log; never resend uncertain turns`)
  process.stdout.write(`${JSON.stringify({ status: 'passed', directory })}\n`)
} finally {
  fixture.cleanup()
}
