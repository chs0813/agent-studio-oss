import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { it } from 'vitest'
import { z } from 'zod'
import { HermesProfileRouterAdapter } from '../../src/main/native-session/hermes-profile-router'
import { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { NativeChatMessageQueue } from '../../src/main/native-chat/native-chat-message-queue'
import { WorkflowDataPlane } from '../../src/main/workflow/workflow-data-plane'
import { N8nNativeAgentTasks } from '../../src/main/workflow-n8n/n8n-native-agent-task'
import { N8nNativeTaskOutput } from '../../src/main/workflow-n8n/n8n-native-task-output'
import { N8nNativeTaskControls } from '../../src/main/workflow-n8n/n8n-native-task-controls'
import { startN8nAgentTaskHttp } from '../../src/main/workflow-n8n/n8n-agent-task-http'
import { readN8nNativeOutputHistory } from '../../src/main/workflow-n8n/n8n-native-output-history'
import { buildN8nNativeAgentWorkflow } from '../../src/main/workflow-n8n/n8n-native-task-workflow'
import type { ManagedAgentInstance } from '../../src/shared/managed-agent-types'
import { runCrossSystemEngine } from './easel-cross-system-engine'
import { buildPaperProductionPrompt } from './easel-paper-production-prompt'
import { runProcess } from '../../src/shared/child-process/run-process'

it.skipIf(
  !process.env.ORCA_EASEL_PAPER_LIVE_DIRECTORY && !process.env.ORCA_EASEL_PAPER_READ_DIRECTORY
)(
  'uses the retained Hermes Auto identity and original paper dual-production workflow in actual n8n',
  async () => {
    const recovery = Boolean(process.env.ORCA_EASEL_PAPER_READ_DIRECTORY)
    const directory =
      process.env.ORCA_EASEL_PAPER_READ_DIRECTORY ?? process.env.ORCA_EASEL_PAPER_LIVE_DIRECTORY
    const roster = process.env.ORCA_N8N_EASEL_AGENT_PROFILE
    const python = process.env.ORCA_MEDIA_PYTHON
    const node = process.env.N8N_NODE_PATH
    const cli = process.env.N8N_CLI_PATH
    assert(directory && roster && python && node && cli)
    const original = JSON.parse(readFileSync(roster, 'utf8')).managedAgentInstances.find(
      (value: { id: string }) => value.id === 'installed-hermes-ui-seed'
    )
    assert(original?.system === 'hermes')
    const adapter = new HermesProfileRouterAdapter()
    const adapters = new Map([['hermes', adapter]])
    const created = recovery
      ? null
      : await adapter.createSession({
          agent: 'hermes',
          managedAgentId: original.id,
          sessionId: '',
          cwd: directory,
          model: 'agent-gateway-auto'
        })
    const binding = recovery
      ? JSON.parse(readFileSync(join(directory, 'bindings.json'), 'utf8'))[0]
      : {
          agent: 'hermes',
          managedAgentId: original.id,
          sessionId: created?.providerSessionId ?? created?.runtimeSessionId,
          cwd: directory,
          model: 'agent-gateway-auto'
        }
    assert(
      binding.agent === 'hermes' && binding.managedAgentId === original.id && binding.sessionId
    )
    const agents: ManagedAgentInstance[] = [
      {
        ...original,
        system: 'hermes',
        workspaceId: 'global-floating-terminal',
        workspacePath: directory,
        tabId: null,
        lastOpenedAt: new Date().toISOString(),
        providerSession: { key: 'session_id', id: binding.sessionId }
      }
    ]
    if (!recovery) {
      writeFileSync(join(directory, 'bindings.json'), JSON.stringify([binding]), { mode: 0o600 })
    }
    let sends = 0
    const send = adapter.sendWithReceipt.bind(adapter)
    adapter.sendWithReceipt = (...args) => {
      sends++
      return send(...args)
    }
    const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
    const queue = new NativeChatMessageQueue({
      databasePath: join(directory, 'queue.sqlite'),
      adapters
    })
    let bridge: Awaited<ReturnType<typeof startN8nAgentTaskHttp>> | undefined
    try {
      const tasks = new N8nNativeAgentTasks({
        connectionId: 'easel-paper-acceptance',
        findAccepted: async (id, key) => queue.findManagedRequest(id, key),
        resolveBinding: async (id) => {
          assert.equal(id, original.id)
          return binding
        },
        getQueue: async (target) => queue.list({ hostKey: 'local', binding: target }),
        send: async (target, text, key) => {
          assert(!recovery, 'A read recovery must never submit another native task')
          return {
            ok: true,
            queueItemId: queue.enqueueManagedRequest({
              hostKey: 'local',
              binding: target,
              text,
              idempotencyKey: key
            }).id
          }
        }
      })
      const outputs = new N8nNativeTaskOutput({
        tasks,
        repository: kernel,
        dataPlane: new WorkflowDataPlane({
          repository: kernel,
          agents: { getManagedAgentInstances: () => agents }
        }),
        readOutput: (target) => readN8nNativeOutputHistory(target, adapters)
      })
      const receipts: Awaited<ReturnType<typeof outputs.materialize>>[] = []
      const materialize = outputs.materialize.bind(outputs)
      outputs.materialize = async (request) => {
        const result = await materialize(request)
        receipts.push(result)
        writeFileSync(join(directory, 'outputs.json'), JSON.stringify(receipts), { mode: 0o600 })
        return result
      }
      const token = randomBytes(32).toString('hex')
      bridge = await startN8nAgentTaskHttp(
        tasks,
        outputs,
        new N8nNativeTaskControls(tasks, queue),
        { token }
      )
      const libraryPath = 'outputs/faster-rcnn/assets/asset-library.json'
      const articlePath = 'outputs/faster-rcnn/article.md'
      const videoPath = 'outputs/faster-rcnn/final.mp4'
      const evidencePath = 'outputs/faster-rcnn/assets/production-evidence.json'
      const prompt = buildPaperProductionPrompt(directory, python)
      const flow = buildN8nNativeAgentWorkflow({
        url: bridge.url,
        auth: { kind: 'credential', id: 'EaselAuto001', name: 'Easel acceptance bridge' },
        engineConnectionId: 'easel-paper-isolated-engine',
        workflowId: 'easel-paper-original',
        title: 'Original paper local dual production',
        sourceNodeId: recovery ? 'gzh' : 'paper',
        managedAgentId: original.id,
        nodeLabel: recovery ? 'Gzh' : 'Paper',
        prompt,
        output: {
          mode: 'structured',
          source: 'artifact_json',
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              libraryPath: { type: 'string', const: libraryPath },
              articlePath: { type: 'string', const: articlePath },
              videoPath: { type: 'string', const: videoPath },
              evidencePath: { type: 'string', const: evidencePath },
              artifactPaths: {
                type: 'array',
                items: { type: 'string' },
                minItems: 18,
                maxItems: 40
              },
              localPreparationOnly: { type: 'boolean', const: true }
            },
            required: [
              'libraryPath',
              'articlePath',
              'videoPath',
              'evidencePath',
              'artifactPaths',
              'localPreparationOnly'
            ],
            'x-agent-studio-artifact-paths-field': 'artifactPaths'
          }
        }
      })
      const engineDirectory = recovery ? mkdtempSync(join(directory, 'read-recovery-')) : directory
      if (recovery) {
        const before = queue.list({ hostKey: 'local', binding }).items
        assert(before.length === 1 && before[0]?.status === 'completed' && before[0].turnId)
        const names = ['Start', 'Native task identity', 'Read native output', 'Native result']
        flow.nodes = flow.nodes.filter((node) => names.some((name) => node.name.endsWith(name)))
        const identity = flow.nodes.find((node) => node.name.endsWith('Native task identity'))
        assert(identity)
        const parameters = z
          .object({
            assignments: z.object({
              assignments: z.array(
                z.object({
                  id: z.string(),
                  name: z.string(),
                  type: z.string(),
                  value: z.unknown()
                })
              )
            })
          })
          .parse(identity.parameters)
        parameters.assignments.assignments = parameters.assignments.assignments.map((field) =>
          field.name === 'executionId' ? { ...field, value: '1' } : field
        )
        identity.parameters = parameters
        flow.connections = Object.fromEntries(
          flow.nodes
            .slice(0, -1)
            .map((node, index) => [
              node.name,
              { main: [[{ node: flow.nodes[index + 1].name, type: 'main', index: 0 }]] }
            ])
        )
        assert(flow.nodes.length === 4 && !flow.nodes.some((node) => node.name.includes('Submit')))
      }
      await runCrossSystemEngine(
        engineDirectory,
        flow,
        token,
        new Map([[original.id, binding]]),
        queue,
        {
          N8N_NODE_PATH: node,
          N8N_CLI_PATH: cli
        }
      )
      const items = queue.list({ hostKey: 'local', binding }).items
      assert.equal(items.length, 1)
      assert(items[0]?.status === 'completed' && items[0].turnId)
      assert.equal(sends, recovery ? 0 : 1)
      assert.equal(receipts.length, 1)
      const report = JSON.parse(readFileSync(join(directory, 'report.json'), 'utf8'))
      assert.equal(receipts[0].artifactRefs.length, report.artifactPaths.length + 1)
      const verification = await runProcess({
        program: python,
        args: [
          '-B',
          resolve('tests/tools/verify-easel-paper-production.py'),
          '--workspace',
          directory
        ],
        timeoutMs: 60_000
      })
      writeFileSync(join(directory, 'verification.log'), verification.stdout + verification.stderr)
      assert.equal(verification.code, 0, verification.stderr)
      const hashes = Object.fromEntries(
        ['inputs/paper.pdf', 'report.json', ...report.artifactPaths].map((name: string) => [
          name,
          createHash('sha256')
            .update(readFileSync(join(directory, name)))
            .digest('hex')
        ])
      )
      writeFileSync(
        join(directory, 'result.json'),
        JSON.stringify(
          {
            status: 'passed',
            model: 'agent-gateway-auto',
            system: 'hermes',
            managedAgentId: original.id,
            sessionId: binding.sessionId,
            turnId: items[0].turnId,
            sends,
            recoveredReadOnly: recovery,
            originalProductionEngineFailed: recovery,
            additionalModelTurns: recovery ? 0 : 1,
            recoveryEngineDirectory: recovery ? engineDirectory : null,
            executionId: receipts[0].executionId,
            artifactReferences: receipts[0].artifactRefs.length,
            libraryPath,
            articlePath,
            videoPath,
            evidencePath,
            independentVerification: JSON.parse(verification.stdout),
            hashes,
            externalPublishing: false,
            applicationBuild: false
          },
          null,
          2
        ),
        { mode: 0o600 }
      )
    } finally {
      await bridge?.close()
      queue.close()
      await adapter.close()
      kernel.close()
    }
  },
  0
)
