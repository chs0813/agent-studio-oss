/** Recover an existing completed native turn through original n8n; never produce it again. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { createElectronHomeIsolation } from '../../tests/e2e/helpers/electron-home-isolation.ts'
import { prepareRoleTemplateHermesFixture } from './managed-agent-role-template-hermes-fixture.mjs'

const directory = process.env.ORCA_EASEL_PAPER_READ_DIRECTORY
assert(directory?.startsWith(join(homedir(), '.codex/.tmp/agent-studio-easel/paper-')))
assert(process.env.N8N_NODE_PATH && process.env.ORCA_N8N_EASEL_AGENT_PROFILE)
const originals = [
  process.env.ORCA_N8N_EASEL_AGENT_PROFILE,
  join(homedir(), '.hermes/profiles/muse/config.yaml')
]
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const before = originals.map(hash)
const isolation = createElectronHomeIsolation({
  inheritedEnv: process.env,
  launchEnv: {},
  extraEnv: {},
  userDataDir: directory
})
const fixture = prepareRoleTemplateHermesFixture(isolation.isolatedHome, true)
try {
  const result = await runProcess({
    program: process.env.N8N_NODE_PATH,
    args: [
      resolve('node_modules/vitest/vitest.mjs'),
      'run',
      'config/scripts/easel-paper-workflow.real.test.ts'
    ],
    cwd: resolve('.'),
    env: { ...isolation.env, ...fixture.env },
    timeoutMs: null,
    maxOutputBytes: 512 * 1024,
    terminationBarrier: true
  })
  writeFileSync(join(directory, 'read-recovery-test.log'), result.stdout + result.stderr, {
    mode: 0o600
  })
  assert.deepEqual(originals.map(hash), before)
  writeFileSync(
    join(directory, 'read-recovery-parent.json'),
    JSON.stringify(
      {
        code: result.code,
        directory,
        originalConfigurationsUnchanged: true,
        newAgentCreated: false,
        applicationBuild: false,
        externalPublishing: false
      },
      null,
      2
    ),
    { mode: 0o600 }
  )
  assert.equal(result.code, 0, `Inspect ${directory}/read-recovery-test.log`)
  process.stdout.write(`${JSON.stringify({ status: 'passed', directory })}\n`)
} finally {
  fixture.cleanup()
}
