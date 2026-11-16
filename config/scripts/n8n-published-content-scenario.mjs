import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { convertStudioNativeLinearFlow } from '../../src/main/workflow-n8n/n8n-studio-flow-conversion.ts'
import { addN8nHumanApproval } from '../../src/main/workflow-n8n/n8n-native-task-workflow.ts'

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** Controlled migration rehearsal, not a general prompt/path rewriting feature. */
export function preparePublishedContentScenario(pointerFile, workspace, managedAgentId) {
  const pointer = JSON.parse(readFileSync(pointerFile, 'utf8'))
  assert.equal(pointer.readOnly, true)
  const originalBytes = readFileSync(pointer.sourceDefinition)
  assert.equal(hash(originalBytes), pointer.sourceDefinitionSha256)
  const original = JSON.parse(originalBytes)
  const task = original.nodes.find((node) => node.type === 'agent_task')
  assert.equal(task?.config.target.agentId, managedAgentId)
  const prompt = task.config.promptTemplate
  const scriptPath = prompt.match(/Run exactly once: python3 '([^']+)'/)?.[1]
  assert(scriptPath?.endsWith('/content-task.py'))
  const sourceRoot = dirname(scriptPath)
  assert(sourceRoot.includes('/agent-studio-easel-workflow-'))
  const inputs = ['content-task.py', 'content-fixture.md'].map((name) => {
    const path = join(sourceRoot, name)
    const sha256 = hash(readFileSync(path))
    copyFileSync(path, join(workspace, name))
    return { name, sha256 }
  })
  const migrated = structuredClone(original)
  const migratedTask = migrated.nodes.find((node) => node.id === task.id)
  const occurrences = prompt.split(`${sourceRoot}/`).length - 1
  assert.equal(occurrences, 3, 'Only the reviewed script and two output paths may relocate')
  migratedTask.config.promptTemplate = prompt.replaceAll(`${sourceRoot}/`, `${workspace}/`)
  const provenance = {
    workflowId: original.workflowId,
    version: original.version,
    originalPlanHash: pointer.publishedPlanHash,
    sourceDefinitionSha256: pointer.sourceDefinitionSha256,
    sourceRoot,
    migratedRoot: workspace,
    relocatedPaths: occurrences,
    originalPromptSha256: hash(prompt),
    migratedPromptSha256: hash(migratedTask.config.promptTemplate),
    inputs
  }
  return {
    nodeId: task.id,
    paths: ['outputs/content-draft.md', 'module-result.json'],
    provenance,
    workflow(connection, humanGate) {
      const source = convertStudioNativeLinearFlow(original, connection)
      assert.equal(source.sourcePlanHash, pointer.publishedPlanHash)
      const converted = convertStudioNativeLinearFlow(migrated, connection)
      provenance.migratedPlanHash = converted.sourcePlanHash
      converted.draft.meta.studioSource.originalPlanHash = source.sourcePlanHash
      converted.draft.meta.studioSource.workspaceRelocation = {
        sourceRoot,
        targetRoot: workspace
      }
      return humanGate ? addN8nHumanApproval(converted.draft) : converted.draft
    },
    verify(reply) {
      const draftPath = join(workspace, 'outputs/content-draft.md')
      const metadataPath = join(workspace, 'module-result.json')
      const draft = readFileSync(draftPath)
      assert.equal(draft.toString(), 'Welcome to Studio.\n')
      const metadata = JSON.parse(readFileSync(metadataPath, 'utf8'))
      assert.equal(metadata.rendered.module, 'easel.content')
      assert.equal(metadata.rendered.value.kind, 'template_use')
      assert.equal(metadata.rendered.value.output.sha256, `sha256:${hash(draft)}`)
      assert.equal(metadata.rendered.value.output.byteLength, draft.length)
      assert(reply.includes(draftPath) && reply.includes(metadataPath))
      assert.equal(hash(readFileSync(pointer.sourceDefinition)), pointer.sourceDefinitionSha256)
      for (const input of inputs) {
        assert.equal(hash(readFileSync(join(sourceRoot, input.name))), input.sha256)
        assert.equal(hash(readFileSync(join(workspace, input.name))), input.sha256)
      }
      provenance.sourceInputsUnchanged = true
      provenance.sourceDefinitionUnchanged = true
      provenance.executed = true
    }
  }
}
