import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process.ts'

// An imported public template is data. This acceptance never executes its nodes.
const source = process.env.N8N_TEMPLATE_JSON
assert(
  source && process.env.N8N_NODE_PATH && process.env.N8N_CLI_PATH,
  'Pinned runtime and downloaded template required'
)
const bytes = readFileSync(source)
const published = JSON.parse(bytes).workflow
assert.equal(published.id, 3858)
assert.equal(published.status, 'published')
const workflow = {
  ...published.workflow,
  id: 'nw1-upstream-template-3858',
  name: published.name,
  active: false
}
assert.equal(workflow.nodes.length, 6)
const directory = mkdtempSync(join(tmpdir(), 'agent-studio-n8n-import-'))
const userDirectory = join(directory, 'user-data')
mkdirSync(userDirectory, { mode: 0o700 })
const input = join(directory, 'template-private.json')
const output = join(directory, 'export-private.json')
writeFileSync(input, JSON.stringify(workflow), { mode: 0o600 })
const env = {
  PATH: process.env.PATH,
  HOME: userDirectory,
  N8N_USER_FOLDER: userDirectory,
  N8N_DIAGNOSTICS_ENABLED: 'false',
  N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
  N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS: 'true',
  N8N_LOG_LEVEL: 'warn'
}
for (const args of [
  ['import:workflow', `--input=${input}`],
  ['export:workflow', `--id=${workflow.id}`, `--output=${output}`]
]) {
  const result = await runProcess({
    program: process.env.N8N_NODE_PATH,
    args: [process.env.N8N_CLI_PATH, ...args],
    env,
    timeoutMs: 60_000,
    terminationBarrier: true
  })
  writeFileSync(
    join(directory, `${args[0].split(':')[0]}-private.log`),
    result.stdout + result.stderr,
    { mode: 0o600 }
  )
  assert.equal(result.code, 0)
}
chmodSync(output, 0o600)
const imported = JSON.parse(readFileSync(output, 'utf8'))[0]
assert.equal(imported.active, false)
assert.deepEqual(imported.nodes, workflow.nodes)
assert.deepEqual(imported.connections, workflow.connections)
const receipt = {
  status: 'passed',
  directory,
  version: '2.41.7',
  source: 'https://n8n.io/workflows/3858-openai-imagegen1-via-http-request-edit-image/',
  sourceApi: 'https://api.n8n.io/api/templates/workflows/3858',
  sourceTemplateId: 3858,
  sourceSha256: createHash('sha256').update(bytes).digest('hex'),
  name: published.name,
  nodeCount: imported.nodes.length,
  nodeTypes: [...new Set(imported.nodes.map((node) => node.type))],
  nodesAndConnectionsPreserved: true,
  active: false,
  executed: false,
  limitation: 'OpenAI key, user image/input and trigger configuration remain necessary before use'
}
writeFileSync(join(directory, 'receipt.json'), JSON.stringify(receipt, null, 2))
console.log(
  JSON.stringify({ stage: 'passed', directory, templateId: 3858, nodeCount: 6, executed: false })
)
