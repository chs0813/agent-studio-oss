import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { imageeditingScenario } from '../../config/scripts/easel-imageediting-workflow-scenario.mjs'

// Component checks only: no native Agent or n8n session is created here.
const workspace = mkdtempSync(join(tmpdir(), 'easel-image-workflow-component-'))
copyFileSync('tests/fixtures/easel/image-input.png', join(workspace, 'input.png'))
imageeditingScenario.prepare(workspace)
const plan = JSON.parse(readFileSync(join(workspace, 'image-editing-plan.json'), 'utf8'))
const results = []
for (const step of plan.steps) {
  const run = spawnSync(
    process.env.ORCA_MEDIA_PYTHON ?? 'python3',
    [
      resolve('resources/plugins/launch/agent-studio.easel/modules/image_bridge.py'),
      '--workspace',
      workspace
    ],
    { input: JSON.stringify(step.request), encoding: 'utf8' }
  )
  assert.equal(run.status, 0, run.stderr)
  results.push({ operation: step.request.operation, result: JSON.parse(run.stdout) })
}
const raw = { skillSha256: plan.skillSha256, results }
writeFileSync(join(workspace, 'outputs/module-result.json'), JSON.stringify(raw))
writeFileSync(
  join(workspace, 'outputs/image-preparation.md'),
  'Fixture report: StudioImageQA; 小红书 1080×1440; 未对外发布。'
)
writeFileSync(
  join(workspace, 'easel-host-tools.jsonl'),
  results
    .map(({ operation, result }) => JSON.stringify({ operation, kind: 'image', path: result.path }))
    .join('\n')
)
assert.equal(imageeditingScenario.verify(workspace).artifacts.length, 11)
assert.deepEqual(imageeditingScenario.readPersisted(workspace), {
  freshHostReads: 11,
  profileRetained: true,
  artifactsUnchanged: true
})
raw.results[1].result.sha256 = `sha256:${'0'.repeat(64)}`
writeFileSync(join(workspace, 'outputs/module-result.json'), JSON.stringify(raw))
assert.throws(() => imageeditingScenario.verify(workspace))
raw.results[1].result = results[0].result
writeFileSync(join(workspace, 'outputs/module-result.json'), JSON.stringify(raw))
assert.throws(() => imageeditingScenario.verify(workspace))
console.log(
  JSON.stringify({
    status: 'pass',
    scope: 'scenario_component_not_native_or_n8n',
    workspace,
    assertions: 'actual_outputs_readback_and_forged_metadata_rejection'
  })
)
