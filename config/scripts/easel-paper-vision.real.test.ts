import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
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
import { runProcess } from '../../src/shared/child-process/run-process'

it.skipIf(!process.env.ORCA_EASEL_PAPER_VISION_DIRECTORY)(
  'reviews retained paper images using the original Hermes vision tool and actual n8n',
  async () => {
    const directory = process.env.ORCA_EASEL_PAPER_VISION_DIRECTORY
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
    const created = await adapter.createSession({
      agent: 'hermes',
      managedAgentId: original.id,
      sessionId: '',
      cwd: directory,
      model: 'agent-gateway-auto'
    })
    const binding = {
      agent: 'hermes' as const,
      managedAgentId: original.id,
      sessionId: created.providerSessionId ?? created.runtimeSessionId,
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
    writeFileSync(join(directory, 'bindings.json'), JSON.stringify([binding]), { mode: 0o600 })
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
      const input = JSON.parse(readFileSync(join(directory, 'input.json'), 'utf8'))
      const images = z.array(z.string()).length(4).parse(input.images)
      const prompt = `检查这4张已生成的Faster R-CNN论文图片，只做真实看图审阅，不重新制作任何图文、音频或视频。
逐一调用原生 vision_analyze 工具，读取以下绝对路径，问题是：描述真实可见的版式、中文文字、论文配图，指出裁切、溢出、小字和指标表述问题；看不清必须明确。不要在 terminal 里调用视觉API。
${images.map((name) => join(directory, name)).join('\n')}
隔离配置 auxiliary.vision.provider=agent-gateway、model=auto，保持它不变。若工具报错，记录原始原因，禁止换指定模型、伪造成功或付费请求。
把每张图的实际审阅写到 vision-review.md；写 report.json，结构仅包含 artifactPaths:["vision-review.md",...四个图片的相对路径]、localPreparationOnly:true。最后用终端计算 report.json SHA256；最终回复必须且仅为一行JSON：{"schemaVersion":1,"artifactPath":"report.json","sha256":"sha256:<真实64位hex>"}。`
      const flow = buildN8nNativeAgentWorkflow({
        url: bridge.url,
        auth: { kind: 'credential', id: 'EaselAuto001', name: 'Easel acceptance bridge' },
        engineConnectionId: 'easel-paper-vision-isolated-engine',
        workflowId: 'easel-paper-vision-auto',
        title: 'Review existing paper images through Gateway Auto',
        sourceNodeId: 'vision',
        managedAgentId: original.id,
        nodeLabel: 'Vision',
        prompt,
        output: {
          mode: 'structured',
          source: 'artifact_json',
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              artifactPaths: { type: 'array', items: { type: 'string' }, minItems: 5, maxItems: 5 },
              localPreparationOnly: { type: 'boolean', const: true }
            },
            required: ['artifactPaths', 'localPreparationOnly'],
            'x-agent-studio-artifact-paths-field': 'artifactPaths'
          }
        }
      })
      await runCrossSystemEngine(directory, flow, token, new Map([[original.id, binding]]), queue, {
        N8N_NODE_PATH: node,
        N8N_CLI_PATH: cli
      })
      const items = queue.list({ hostKey: 'local', binding }).items
      assert.equal(items.length, 1)
      assert(items[0]?.status === 'completed' && items[0].turnId)
      assert.equal(sends, 1)
      assert.equal(receipts.length, 1)
      const report = JSON.parse(readFileSync(join(directory, 'report.json'), 'utf8'))
      assert.deepEqual(new Set(report.artifactPaths), new Set(['vision-review.md', ...images]))
      assert.equal(receipts[0].artifactRefs.length, 6)
      const verification = await runProcess({
        program: python,
        args: [
          '-B',
          resolve('tests/tools/verify-easel-paper-vision.py'),
          '--workspace',
          directory,
          '--session',
          binding.sessionId
        ],
        timeoutMs: 30_000
      })
      writeFileSync(join(directory, 'verification.log'), verification.stdout + verification.stderr)
      assert.equal(verification.code, 0, verification.stderr)
      const hashes = Object.fromEntries(
        ['input.json', 'report.json', ...report.artifactPaths].map((name: string) => [
          name,
          createHash('sha256')
            .update(readFileSync(join(directory, name)))
            .digest('hex')
        ])
      )
      for (const name of images) {
        assert.equal(hashes[name], input.hashes[name])
      }
      writeFileSync(
        join(directory, 'result.json'),
        JSON.stringify(
          {
            status: 'passed',
            model: 'agent-gateway-auto',
            auxiliaryModel: 'auto',
            system: 'hermes',
            managedAgentId: original.id,
            sessionId: binding.sessionId,
            turnId: items[0].turnId,
            sends,
            executionId: receipts[0].executionId,
            artifactReferences: 6,
            independentVerification: JSON.parse(verification.stdout),
            hashes,
            gatewayRouteAuditAccepted: false,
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
