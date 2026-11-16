import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { prepareApprovalRuntime } from './n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from './n8n-public-api-test-owner.mjs'

/** Source-component/Page IPC qualification; no application build or installation update. */
const profile = process.env.ORCA_N8N_EASEL_AGENT_PROFILE
assert(
  profile && process.env.ORCA_N8N_EASEL_SOURCE_ROOT,
  'Existing profile and original modules required'
)
const profileHash = createHash('sha256').update(readFileSync(profile)).digest('hex')
const codexConfig =
  process.env.ORCA_N8N_EASEL_CODEX_CONFIG ?? join(dirname(profile), 'home/.codex/config.toml')
const configHash = createHash('sha256').update(readFileSync(codexConfig)).digest('hex')
const project = resolve('.')
const directory = mkdtempSync(join(tmpdir(), 'agent-studio-n8n-easel-page-live-'))
const cache = mkdtempSync(join(project, 'node_modules/.cache/studio-n8n-easel-page-'))
const driver = join(cache, 'driver.mjs')
writeFileSync('/tmp/studio-n8n-easel-page-live-pointer.txt', `${directory}\n`, { mode: 0o600 })
await build({
  entryPoints: ['config/scripts/n8n-native-host-ui-acceptance.mjs'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  outfile: driver
})
const engineDirectory = join(directory, 'engine')
mkdirSync(engineDirectory, { mode: 0o700 })
const engine = await prepareApprovalRuntime(engineDirectory)
let owner
const cases = []
try {
  await engine.start()
  owner = await createIsolatedN8nApiKey(engine.baseUrl, {
    nativeBridgeCredentials: true,
    workflowPublication: true
  })
  const inputFile = join(directory, 'engine-input.private.json')
  writeFileSync(
    inputFile,
    JSON.stringify({ baseUrl: engine.baseUrl, apiKey: owner.apiKey, ownerLogin: owner.ownerLogin }),
    { mode: 0o600 }
  )
  const scenarios = process.env.ORCA_N8N_EASEL_PAGE_SCENARIOS?.split(',') ?? [
    'image',
    'content',
    'skills'
  ]
  assert(
    scenarios.every((value) =>
      ['image', 'content', 'skills', 'production', 'fullproduction'].includes(value)
    )
  )
  for (const scenario of scenarios) {
    const profileDirectory = join(directory, scenario)
    mkdirSync(profileDirectory, { mode: 0o700 })
    const isolatedProfile = join(profileDirectory, 'orca-data.json')
    copyFileSync(profile, isolatedProfile)
    const homeConfigDirectory = join(profileDirectory, 'home/.codex')
    mkdirSync(homeConfigDirectory, { recursive: true, mode: 0o700 })
    copyFileSync(codexConfig, join(homeConfigDirectory, 'config.toml'))
    writeFileSync(join(directory, 'stage.json'), JSON.stringify({ scenario, state: 'running' }))
    const result = await runProcess({
      program: process.execPath,
      args: [driver],
      cwd: project,
      env: {
        ...process.env,
        ORCA_BACKGROUND_LAUNCH: '1',
        ORCA_N8N_EASEL_PAGE_UI_PROOF: '1',
        ORCA_N8N_AGENT_WORKFLOW_PROFILE: isolatedProfile,
        ORCA_N8N_ENGINE_UI_INPUT_FILE: inputFile,
        ORCA_N8N_LIVE_EASEL_SCENARIO: scenario
      },
      timeoutMs: 750_000,
      maxOutputBytes: 128 * 1024
    })
    const final = result.stdout.trim().split('\n').at(-1)
    const observation = final ? JSON.parse(final) : null
    writeFileSync(
      join(profileDirectory, 'driver-result.json'),
      JSON.stringify({
        code: result.code,
        observation,
        stderr: result.stderr.replaceAll(owner.apiKey, '[redacted]')
      }),
      { mode: 0o600 }
    )
    assert.equal(result.code, 0, `Source page case ${scenario} must pass`)
    const closed = JSON.parse(
      readFileSync(join(observation.directory, 'easel-provider-closed.json'))
    )
    assert.equal(closed.closed, true)
    const receipt = JSON.parse(readFileSync(join(observation.directory, 'behavior-receipt.json')))
    cases.push({ ...receipt, directory: observation.directory, providerClosed: true })
    writeFileSync(join(directory, 'cases.json'), JSON.stringify(cases, null, 2), { mode: 0o600 })
    process.stdout.write(`${JSON.stringify({ scenario, status: 'passed' })}\n`)
  }
  assert.equal(createHash('sha256').update(readFileSync(profile)).digest('hex'), profileHash)
  assert.equal(createHash('sha256').update(readFileSync(codexConfig)).digest('hex'), configHash)
} finally {
  try {
    await owner?.revoke()
  } finally {
    await engine.stop()
  }
}
writeFileSync(
  join(directory, 'result.json'),
  JSON.stringify(
    {
      cases,
      profileUnchanged: true,
      engineClosed: true,
      scope: 'original scenarios through source page IPC, not full Easel product UI'
    },
    null,
    2
  )
)
process.stdout.write(`${JSON.stringify({ directory, status: 'passed', cases: cases.length })}\n`)
