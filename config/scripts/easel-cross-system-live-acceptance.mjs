/** Reuse dedicated identities; isolate only sessions, native homes and test business data. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { createElectronHomeIsolation } from '../../tests/e2e/helpers/electron-home-isolation.ts'
import { prepareRoleTemplateClaudeFixture } from './managed-agent-role-template-claude-fixture.mjs'
import { prepareRoleTemplateHermesFixture } from './managed-agent-role-template-hermes-fixture.mjs'
import { prepareRoleTemplateGrokFixture } from './managed-agent-role-template-grok-fixture.mjs'
import { crossSystemRoles } from './easel-cross-system-workflow.mjs'
import { retireEaselLiveArtifacts } from './easel-live-artifact-retirement.mjs'

const root = resolve('.')
const home = homedir()
const rosterPath = process.env.ORCA_N8N_EASEL_AGENT_PROFILE
assert(
  rosterPath &&
    process.env.N8N_NODE_PATH &&
    process.env.N8N_CLI_PATH &&
    process.env.ORCA_MEDIA_PYTHON
)
assert(
  rosterPath.includes('studio-stable-test-roster'),
  'Only the dedicated test registry may be configured'
)
const original = JSON.parse(readFileSync(rosterPath, 'utf8'))
for (const role of crossSystemRoles) {
  let agent = original.managedAgentInstances.find((value) => value.id === role.id)
  if (!agent) {
    assert.equal(role.system, 'claude', 'Reuse the existing Hermes/Grok identities')
    agent = {
      id: role.id,
      system: role.system,
      displayName: 'Easel Claude Auto acceptance',
      createdAt: '2026-10-03T00:00:00.000Z',
      lastOpenedAt: new Date().toISOString(),
      workspaceId: 'global-floating-terminal',
      workspacePath: null,
      tabId: null
    }
    original.managedAgentInstances.push(agent)
  }
  assert.equal(agent.system, role.system)
  // Studio no longer stores a model per Agent; drop one an older roster carried.
  delete agent.launchModel
}
writeFileSync(rosterPath, JSON.stringify(original, null, 2), { mode: 0o600 })
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const configs = [
  rosterPath,
  join(home, '.grok/config.toml'),
  join(home, '.hermes/profiles/muse/config.yaml')
]
const before = configs.map(hash)
const base = join(root, 'node_modules/.cache/easel-cross-system')
mkdirSync(base, { recursive: true })
const testBase = join(home, '.codex/.tmp/agent-studio-easel')
mkdirSync(testBase, { recursive: true })
const directory = mkdtempSync(join(testBase, 'auto-'))
const sourceFiles = [
  'config/scripts/easel-native-sessions.fixture.ts',
  'config/scripts/easel-live-artifact-retirement.mjs',
  'config/scripts/easel-cross-system-persisted.real.test.ts',
  'config/scripts/managed-agent-role-template-claude-fixture.mjs',
  ...['engine.ts', 'live-acceptance.mjs', 'workflow.mjs', 'workflow.real.test.ts'].map(
    (name) => `config/scripts/easel-cross-system-${name}`
  ),
  'src/main/native-chat/native-chat-message-queue-dispatcher.ts',
  'src/main/native-chat/transcript-line-decoders-claude.ts',
  'src/main/native-session/hermes-history-messages.ts',
  'src/main/native-session/hermes-verified-turns.ts',
  'src/main/native-session/grok-acp-bridge.ts',
  'resources/plugins/launch/agent-studio.easel/modules/image_bridge.py',
  'resources/plugins/launch/agent-studio.easel/modules/image_ops.py'
]
const sourceSnapshot = Object.fromEntries(sourceFiles.map((path) => [path, hash(path)]))
writeFileSync(join(directory, 'source-snapshot.json'), JSON.stringify(sourceSnapshot, null, 2))
const isolation = createElectronHomeIsolation({
  inheritedEnv: process.env,
  launchEnv: {},
  extraEnv: {},
  userDataDir: directory
})
const fixtures = []
process.stdout.write(`${JSON.stringify({ status: 'running', directory })}\n`)
try {
  fixtures.push(prepareRoleTemplateClaudeFixture(isolation.isolatedHome))
  fixtures.push(prepareRoleTemplateHermesFixture(isolation.isolatedHome))
  fixtures.push(prepareRoleTemplateGrokFixture(isolation.isolatedHome))
  const claudeCommand = join(home, '.local/bin/claude')
  const grokCommand = join(home, '.local/bin/grok')
  assert(existsSync(claudeCommand) && existsSync(grokCommand))
  const result = await runProcess({
    program: process.env.N8N_NODE_PATH,
    args: [
      join(root, 'node_modules/vitest/vitest.mjs'),
      'run',
      'config/scripts/easel-cross-system-workflow.real.test.ts'
    ],
    cwd: root,
    env: {
      ...isolation.env,
      ...Object.assign({}, ...fixtures.map((fixture) => fixture.env)),
      ORCA_REAL_EASEL_CROSS_SYSTEM: '1',
      ORCA_EASEL_CROSS_SYSTEM_DIRECTORY: directory,
      ORCA_EASEL_GROK_COMMAND: grokCommand
    },
    timeoutMs: null,
    maxOutputBytes: 512 * 1024,
    terminationBarrier: true
  })
  writeFileSync(join(directory, 'test.log'), result.stdout + result.stderr, { mode: 0o600 })
  assert.deepEqual(
    Object.fromEntries(sourceFiles.map((path) => [path, hash(path)])),
    sourceSnapshot,
    'Acceptance sources must remain unchanged during the live run'
  )
  assert.deepEqual(
    configs.map(hash),
    before,
    'The retained roster and original native configurations must stay unchanged during execution'
  )
  writeFileSync(
    join(directory, 'parent-result.json'),
    JSON.stringify(
      {
        code: result.code,
        directory,
        systems: crossSystemRoles.map((role) => role.system),
        model: 'agent-gateway-auto',
        configUnchanged: true,
        reusedIdentities: true,
        openclawUsed: false,
        applicationBuild: false,
        externalPublishing: false
      },
      null,
      2
    ),
    { mode: 0o600 }
  )
  assert.equal(
    result.code,
    0,
    `Inspect ${join(directory, 'test.log')}; do not resend uncertain turns`
  )
  const cold = await runProcess({
    program: process.env.N8N_NODE_PATH,
    args: [
      join(root, 'node_modules/vitest/vitest.mjs'),
      'run',
      'config/scripts/easel-cross-system-persisted.real.test.ts'
    ],
    cwd: root,
    env: {
      ...isolation.env,
      ORCA_EASEL_CROSS_SYSTEM_COLD_DIRECTORY: directory,
      ORCA_EASEL_CLAUDE_OUTPUT_RECHECK: ''
    },
    timeoutMs: null,
    maxOutputBytes: 512 * 1024,
    terminationBarrier: true
  })
  writeFileSync(join(directory, 'cold-test.log'), cold.stdout + cold.stderr, { mode: 0o600 })
  assert.equal(
    cold.code,
    0,
    `Inspect ${join(directory, 'cold-test.log')}; completed data is retained until cold verification passes`
  )
  assert.deepEqual(
    Object.fromEntries(sourceFiles.map((path) => [path, hash(path)])),
    sourceSnapshot
  )
  assert.deepEqual(configs.map(hash), before)
} finally {
  for (const fixture of fixtures.toReversed()) {
    fixture.cleanup()
  }
}
const receiptPath = await retireEaselLiveArtifacts(
  directory,
  join(base, `receipt-${basename(directory)}.json`),
  sourceSnapshot
)
process.stdout.write(`${JSON.stringify({ status: 'pass', receiptPath, artifactsRetired: true })}\n`)
