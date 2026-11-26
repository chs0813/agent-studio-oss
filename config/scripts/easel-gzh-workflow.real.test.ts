import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { it } from 'vitest'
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

it.skipIf(!process.env.ORCA_EASEL_GZH_LIVE_DIRECTORY)(
  'uses the retained Hermes Auto identity and original公众号 resources in actual n8n',
  async () => {
    const directory = process.env.ORCA_EASEL_GZH_LIVE_DIRECTORY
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
      agent: 'hermes',
      managedAgentId: original.id,
      sessionId: created.providerSessionId ?? created.runtimeSessionId,
      cwd: directory,
      model: 'agent-gateway-auto'
    }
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
        connectionId: 'easel-gzh-acceptance',
        findAccepted: async (id, key) => queue.findManagedRequest(id, key),
        resolveBinding: async (id) => {
          assert.equal(id, original.id)
          return binding
        },
        getQueue: async (target) => queue.list({ hostKey: 'local', binding: target }),
        send: async (target, text, key) => ({
          ok: true,
          queueItemId: queue.enqueueManagedRequest({
            hostKey: 'local',
            binding: target,
            text,
            idempotencyKey: key
          }).id
        })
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
      const modules = resolve('resources/plugins/launch/agent-studio.easel/modules')
      const bodyPath = 'article_排版_留白禅意风(zen-whitespace).html'
      const previewPath = 'article_排版_留白禅意风(zen-whitespace)_预览.html'
      const prompt = `本地公众号发布前准备验收。工作区是${directory}。复用原gzh-design，模型沿用现有Gateway Auto。不要发布、安装、修改配置或读密钥。
先读工作区article.md，以及${modules}/vendor/skills/gzh-design/SKILL.md、references/theme-index.md、references/theme-zen-whitespace.md和references/common-components.md。用户已指定留白禅意风、全自动，不要再询问。用该主题原组件装配正文，保留原文每一句话、3个章节和数字，不新增事实，逐段关键词下划线，尾部完整使用原组件15，只末尾一处署名：第一句是“我是 Easel 测试编辑，{{简介}}。”，简介未提供须保留占位，不编造简介；第二句保留原“如果你觉得今天这篇有收获，欢迎点赞、在看、转发三连，我们下篇见。”。用原编号/正文leaf/内联样式规则，沿用原默认命名，输出${bodyPath}纯section片段（主题原映射不把H1文章标题放正文，标题保留在原article.md）；不创建另一个生成脚本。
用${JSON.stringify(python)} -B ${JSON.stringify(join(modules, 'content_bridge.py'))} --workspace ${JSON.stringify(directory)}的stdin JSON依次执行{"operation":"gzh.run","mode":"validate","inputPath":${JSON.stringify(bodyPath)}}及{"operation":"gzh.run","mode":"preview","inputPath":${JSON.stringify(bodyPath)},"outputPath":${JSON.stringify(previewPath)}}。务必实际运行，valid=true、errors=[]、warnings=[]才交付；不合格回原组件修改实际正文再校验，不绕过规则。将实际validate和preview的value写到validation.json。
最后写report.json，内容严格为{"bodyPath":${JSON.stringify(bodyPath)},"previewPath":${JSON.stringify(previewPath)},"validationPath":"validation.json","artifactPaths":[${JSON.stringify(bodyPath)},${JSON.stringify(previewPath)},"validation.json"],"localPreparationOnly":true}。不要把正文文件或预览当成已发布。使用Python hashlib实际算report.json文件SHA256。最终回复仅一行原始JSON对象：{"schemaVersion":1,"artifactPath":"report.json","sha256":"sha256:实际哈希"}。不要加Markdown代码围栏，不使用artifact_json标签，不附加解释、感言或其他文字，不伪造信封或文件。`
      const flow = buildN8nNativeAgentWorkflow({
        url: bridge.url,
        auth: { kind: 'credential', id: 'EaselAuto001', name: 'Easel acceptance bridge' },
        engineConnectionId: 'easel-gzh-isolated-engine',
        workflowId: 'easel-gzh-original',
        title: 'Original公众号 local preparation',
        sourceNodeId: 'gzh',
        managedAgentId: original.id,
        nodeLabel: 'Gzh',
        prompt,
        output: {
          mode: 'structured',
          source: 'artifact_json',
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              bodyPath: { type: 'string', const: bodyPath },
              previewPath: { type: 'string', const: previewPath },
              validationPath: { type: 'string', const: 'validation.json' },
              artifactPaths: { type: 'array', items: { type: 'string' }, minItems: 3, maxItems: 3 },
              localPreparationOnly: { type: 'boolean', const: true }
            },
            required: [
              'bodyPath',
              'previewPath',
              'validationPath',
              'artifactPaths',
              'localPreparationOnly'
            ],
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
      assert.equal(receipts[0].artifactRefs.length, 4)
      const body = readFileSync(join(directory, bodyPath), 'utf8')
      const text = body.replace(/<[^>]*>/g, '')
      for (const sentence of [
        '每份记录保留3项信息：来源、日期和原句。',
        '原话和编辑意见分开保存，避免把推测写成事实。',
        '先整理素材，再起草文章，最后人工核对来源。',
        '修改只影响草稿，原始采访记录保持不变。',
        '这一篇是虚构流程示例，没有真实客户数据。',
        '我是 Easel 测试编辑，{{简介}}。',
        '如果你觉得今天这篇有收获，欢迎点赞、在看、转发三连，我们下篇见。'
      ]) {
        assert(text.includes(sentence), 'The original article content must survive formatting')
      }
      assert.equal((text.match(/我是 Easel 测试编辑/g) ?? []).length, 1)
      const hashes = Object.fromEntries(
        ['article.md', bodyPath, previewPath, 'validation.json', 'report.json'].map((name) => [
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
            executionId: receipts[0].executionId,
            artifactReferences: 4,
            bodyPath,
            previewPath,
            originalSignatureVerified: true,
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
