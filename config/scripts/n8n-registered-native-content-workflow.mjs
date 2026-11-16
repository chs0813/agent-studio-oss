import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { prepareApprovalRuntime } from './n8n-approval-test-runtime.mjs'
import { preparePublishedContentScenario } from './n8n-published-content-scenario.mjs'
import {
  addN8nHumanApproval,
  buildN8nNativeAgentWorkflow
} from '../../src/main/workflow-n8n/n8n-native-task-workflow.ts'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
export async function prepareRegisteredNativeContentWorkflow({
  pointerFile,
  workspace,
  sourceAgent,
  status,
  credentials,
  directory,
  recoveryDirectory,
  priorObservation,
  humanGate
}) {
  const source = preparePublishedContentScenario(pointerFile, workspace, sourceAgent.id)
  const pointer = JSON.parse(readFileSync(pointerFile, 'utf8'))
  const original = JSON.parse(readFileSync(pointer.sourceDefinition, 'utf8'))
  const originalPrompt = original.nodes.find((row) => row.id === source.nodeId).config
    .promptTemplate
  const prompt = `${originalPrompt.replaceAll(`${source.provenance.sourceRoot}/`, `${workspace}/`)}\nFor the workflow output contract, your final answer must be ONLY this JSON object after the task succeeds: ${JSON.stringify({ artifactPaths: ['module-result.json', 'outputs/content-draft.md'], draftPath: join(workspace, 'outputs/content-draft.md'), metadataPath: join(workspace, 'module-result.json') })}`
  const output = {
    mode: 'structured',
    schema: {
      type: 'object',
      properties: {
        artifactPaths: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 2 }
      },
      required: ['artifactPaths'],
      'x-agent-studio-artifact-paths-field': 'artifactPaths'
    }
  }
  const workflow = buildN8nNativeAgentWorkflow({
    url: status.bridgeUrl,
    managedAgentId: sourceAgent.id,
    auth: { kind: 'credential', id: credentials[0].id, name: credentials[0].name },
    workflowId: 'nw3-native-host-content',
    title: 'Registered native host Easel content rehearsal',
    sourceNodeId: source.nodeId,
    prompt,
    output
  })
  workflow.meta = {
    studioSource: {
      ...source.provenance,
      derivedPromptSha256: hash(prompt),
      derivedOutput: output,
      controlledDerivation: true
    }
  }
  if (recoveryDirectory) {
    const originalRun = await prepareApprovalRuntime(join(directory, 'n8n-user'))
    const executionId = process.env.ORCA_N8N_REGISTERED_RECOVERY_EXECUTION_ID
    assert(executionId, 'Recovery must identify the original recorded native execution')
    const failed = originalRun.read(executionId)
    assert.equal(failed.status, 'error')
    assert.equal(priorObservation.items.length, 1)
    assert.equal(priorObservation.items[0].status, 'completed')
    const accepted =
      failed.data.resultData.runData['Submit native task'].at(-1).data.main[0][0].json.item
    assert.equal(accepted.id, priorObservation.items[0].id)
    const read = workflow.nodes.find((row) => row.name === 'Read native output')
    read.parameters.jsonBody = read.parameters.jsonBody.replace(
      `...$('Native task identity').first().json`,
      `executionId: ${JSON.stringify(failed.id)}, nodeId: ${JSON.stringify(source.nodeId)}, requestId: 'first', managedAgentId: ${JSON.stringify(sourceAgent.id)}`
    )
    workflow.nodes = workflow.nodes.filter((row) =>
      ['Start', 'Read native output', 'Native result'].includes(row.name)
    )
    workflow.connections = {
      Start: { main: [[{ node: 'Read native output', type: 'main', index: 0 }]] },
      'Read native output': { main: [[{ node: 'Native result', type: 'main', index: 0 }]] }
    }
    workflow.meta.readOnlyRecoveryOfExecution = failed.id
  } else if (humanGate) {
    addN8nHumanApproval(workflow)
  }

  return { workflow, source, prompt }
}
