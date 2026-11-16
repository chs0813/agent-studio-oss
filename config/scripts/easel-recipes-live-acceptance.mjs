/** Reuses the retained test identity and real protected n8n launch, without Electron/app installation. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { createElectronHomeIsolation } from '../../tests/e2e/helpers/electron-home-isolation.ts'
import { prepareRoleTemplateSubscriptionFixture } from './managed-agent-role-template-live-acceptance.mjs'
import { getObservationTimeoutMs } from './n8n-easel-live-scenario-input.ts'

const root = resolve('.')
const observationTimeoutMs = getObservationTimeoutMs(process.env.ORCA_N8N_LIVE_EASEL_SCENARIO)
const profile = process.env.ORCA_N8N_EASEL_AGENT_PROFILE
assert(
  profile &&
    process.env.ORCA_N8N_EASEL_AGENT_ID &&
    process.env.N8N_NODE_PATH &&
    process.env.N8N_CLI_PATH,
  'Require retained test identity and pinned existing n8n runtime'
)
const sourceHome = process.env.CODEX_HOME ?? join(homedir(), '.codex')
const config = join(sourceHome, 'config.toml')
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const before = { profile: hash(profile), config: hash(config) }
const base = join(root, 'node_modules/.cache/easel-recipes')
mkdirSync(base, { recursive: true })
const directory = mkdtempSync(join(base, 'agent-studio-recipe-live-'))
const isolation = createElectronHomeIsolation({
  inheritedEnv: process.env,
  launchEnv: {},
  extraEnv: {},
  userDataDir: directory
})
const subscription = prepareRoleTemplateSubscriptionFixture(isolation.isolatedHome)
writeFileSync(join(base, 'live-pointer.json'), JSON.stringify({ directory }), { mode: 0o600 })
try {
  const result = await runProcess({
    // Vitest runs on Node; a Bun parent must not change its interpreter.
    program: process.env.N8N_NODE_PATH,
    args: [
      join(root, 'node_modules/vitest/vitest.mjs'),
      'run',
      'src/main/workflow-n8n/n8n-workflow-launch.real.test.ts'
    ],
    cwd: root,
    env: {
      ...isolation.env,
      ORCA_REAL_N8N_WORKFLOW_LAUNCH: '1',
      ORCA_N8N_LIVE_EASEL_SCENARIO: process.env.ORCA_N8N_LIVE_EASEL_SCENARIO ?? 'recipes',
      ORCA_N8N_EASEL_SOURCE_ROOT: root,
      N8N_WORKFLOW_LAUNCH_PROOF_PARENT: directory
    },
    timeoutMs: observationTimeoutMs === null ? null : observationTimeoutMs + 150_000,
    maxOutputBytes: 512 * 1024,
    terminationBarrier: true
  })
  writeFileSync(join(directory, 'test.log'), result.stdout + result.stderr, { mode: 0o600 })
  assert.equal(
    result.code,
    0,
    'Actual protected n8n launch and natural recipe must pass; inspect owned test.log'
  )
  assert.equal(hash(profile), before.profile, 'Retained Agent configuration must remain unchanged')
  assert.equal(hash(config), before.config, 'Original Codex configuration must remain unchanged')
  writeFileSync(
    join(directory, 'parent-result.json'),
    JSON.stringify(
      {
        code: result.code,
        originalProfileSha256: before.profile,
        originalConfigSha256: before.config,
        profileUnchanged: true,
        configUnchanged: true,
        recipe:
          process.env.ORCA_N8N_EASEL_RECIPE ??
          process.env.ORCA_N8N_LIVE_EASEL_SCENARIO ??
          'content-preflight',
        evidence: 'Natural original recipe via original n8n, no UI/app build'
      },
      null,
      2
    )
  )
  process.stdout.write(`${JSON.stringify({ status: 'pass', directory })}\n`)
} finally {
  subscription.cleanup()
}
