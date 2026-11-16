/** New-process evidence reads; never initialize/resume a provider or start n8n. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { it } from 'vitest'
import { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { NativeChatMessageQueue } from '../../src/main/native-chat/native-chat-message-queue'
import { N8nNativeAgentTasks } from '../../src/main/workflow-n8n/n8n-native-agent-task'
import { N8nNativeTaskOutput } from '../../src/main/workflow-n8n/n8n-native-task-output'
import { WorkflowDataPlane } from '../../src/main/workflow/workflow-data-plane'
import { NativeCliSessionAdapter } from '../../src/main/native-session/native-cli-session'
import { readN8nNativeOutputHistory } from '../../src/main/workflow-n8n/n8n-native-output-history'

it.skipIf(!process.env.ORCA_EASEL_CLAUDE_OUTPUT_RECHECK)(
  'recovers only the actual completed Claude output after repairing durable turn correlation',
  async () => {
    const directory = process.env.ORCA_EASEL_CLAUDE_OUTPUT_RECHECK
    assert(directory)
    const binding = JSON.parse(readFileSync(join(directory, 'bindings.json'), 'utf8')).find(
      (value: { agent: string }) => value.agent === 'claude'
    )
    assert(binding)
    const queue = new NativeChatMessageQueue({
      databasePath: join(directory, 'queue.sqlite'),
      adapters: new Map()
    })
    const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
    try {
      const item = queue.list({ hostKey: 'local', binding }).items[0]
      assert(item?.status === 'completed' && item.turnId)
      const tasks = new N8nNativeAgentTasks({
        connectionId: 'easel-three-system-acceptance',
        findAccepted: async (id, key) => queue.findManagedRequest(id, key),
        resolveBinding: async () => {
          throw new Error('cold_read_must_not_create_binding')
        },
        getQueue: async (target) => queue.list({ hostKey: 'local', binding: target }),
        send: async () => {
          throw new Error('cold_read_must_not_send')
        }
      })
      const dataPlane = new WorkflowDataPlane({
        repository: kernel,
        agents: { getManagedAgentInstances: () => [] }
      })
      const outputs = new N8nNativeTaskOutput({
        tasks,
        repository: kernel,
        dataPlane,
        readOutput: (target) =>
          readN8nNativeOutputHistory(
            target,
            new Map([['claude', new NativeCliSessionAdapter('claude')]])
          )
      })
      const result = await outputs.materialize({
        executionId: '1',
        nodeId: 'claude',
        requestId: 'first',
        managedAgentId: binding.managedAgentId,
        engineConnectionId: 'easel-three-system-isolated-engine',
        output: {
          mode: 'structured',
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              caption: { type: 'string' },
              fictional: { type: 'boolean' }
            },
            required: ['title', 'caption', 'fictional'],
            additionalProperties: false
          }
        }
      })
      assert.equal(result.nativeTurnId, item.turnId)
      assert.equal(result.resultRef.kind, 'provider_message')
      assert.equal(result.valueRefs.length, 1)
      assert(kernel.getWorkflowResultMaterialization(result.resultRef.refId))
      writeFileSync(
        join(directory, 'claude-output-readonly-recovery.json'),
        JSON.stringify(
          {
            status: 'passed',
            originalWorkflowStatus: 'error',
            originalTurnId: item.turnId,
            additionalModelTurns: 0,
            additionalEngineExecutions: 0,
            result
          },
          null,
          2
        ),
        { mode: 0o600 }
      )
    } finally {
      queue.close()
      kernel.close()
    }
  }
)

it.skipIf(!process.env.ORCA_EASEL_CROSS_SYSTEM_COLD_DIRECTORY)(
  'cold reads all three native results and frozen media from the existing kernel',
  () => {
    const directory = process.env.ORCA_EASEL_CROSS_SYSTEM_COLD_DIRECTORY
    assert(directory)
    const result = JSON.parse(readFileSync(join(directory, 'result.json'), 'utf8'))
    const receipts = JSON.parse(readFileSync(join(directory, 'outputs.json'), 'utf8'))
    const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
    const queue = new NativeChatMessageQueue({
      databasePath: join(directory, 'queue.sqlite'),
      adapters: new Map()
    })
    try {
      assert.equal(result.status, 'passed')
      assert.equal(receipts.length, 3)
      const bindings = JSON.parse(readFileSync(join(directory, 'bindings.json'), 'utf8'))
      for (const binding of bindings) {
        const items = queue.list({ hostKey: 'local', binding }).items
        assert.equal(items.length, 1)
        assert.equal(items[0]?.status, 'completed')
      }
      let artifacts = 0
      for (const receipt of receipts) {
        assert(kernel.getWorkflowResultMaterialization(receipt.resultRef.refId))
        for (const artifact of receipt.artifactRefs) {
          assert(kernel.getArtifactMetadata(artifact.refId))
          artifacts++
        }
      }
      assert(artifacts >= 2)
      const sha256 = createHash('sha256').update(readFileSync(result.artifact.path)).digest('hex')
      assert.equal(sha256, result.artifact.sha256)
      writeFileSync(
        join(directory, 'cold-result.json'),
        JSON.stringify(
          {
            status: 'passed',
            nativeResults: 3,
            artifactReferences: artifacts,
            actualFileSha256: sha256,
            additionalModelTurns: 0,
            additionalEngineExecutions: 0,
            applicationRestart: false
          },
          null,
          2
        ),
        { mode: 0o600 }
      )
    } finally {
      queue.close()
      kernel.close()
    }
  }
)
