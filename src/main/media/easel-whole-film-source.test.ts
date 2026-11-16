import { WorkflowDefinitionV2Schema } from '../../shared/agent-studio/workflow-v2-types'
import { expect, it } from 'vitest'
import { buildEaselSourceVideoDefinition } from '../../shared/media/easel-source-video-definition'
import { workflowLaunchSource } from '../workflow-n8n/n8n-workflow-launch.fixture'
import { sourceVideoPipelineFixture } from '../../shared/media/easel-source-video-pipeline.fixture'
import { convertStudioNativeLinearFlow } from '../workflow-n8n/n8n-studio-flow-conversion'
import { parseStructuredOutput } from '../workflow/workflow-data-plane-utils'

function testSource() {
  return WorkflowDefinitionV2Schema.parse(
    workflowLaunchSource({
      agentId: 'existing',
      prompt: 'Source materials',
      workspaceId: 'workspace'
    })
  )
}

it('carries all original stages and real human stops into the existing n8n source consumer', () => {
  const pipeline = sourceVideoPipelineFixture()
  const before = structuredClone(pipeline)
  const source = buildEaselSourceVideoDefinition(testSource(), pipeline)
  expect(source.sourceTemplateId).toBe('easel-source-video-production')
  expect(pipeline).toEqual(before)
  expect(source.nodes.filter((node) => node.type === 'agent_task').map((node) => node.id)).toEqual(
    pipeline.stages.map((stage) => stage.id)
  )
  expect(source.nodes.filter((node) => node.type === 'approval').map((node) => node.id)).toEqual([
    'checkpoint-1',
    'checkpoint-2'
  ])
  expect(source.edges.find((edge) => edge.source.nodeId === 'design-table')?.target.nodeId).toBe(
    'checkpoint-1'
  )
  expect(source.edges.find((edge) => edge.source.nodeId === 'checkpoint-1')?.target.nodeId).toBe(
    'scaffold'
  )
  expect(source.edges.find((edge) => edge.source.nodeId === 'preview')?.target.nodeId).toBe(
    'checkpoint-2'
  )
  expect(source.edges.find((edge) => edge.source.nodeId === 'checkpoint-2')?.target.nodeId).toBe(
    'render'
  )
  const converted = convertStudioNativeLinearFlow(source, {
    url: 'http://127.0.0.1:1234',
    engineConnectionId: 'original-engine',
    credential: { kind: 'credential', id: 'bridge', name: 'Bridge' }
  })
  expect(converted.tasks).toHaveLength(10)
  expect(converted.draft.connections['design-table: Review again?'].main[0][0].node).toBe(
    'design-table: Read native output'
  )
  expect(converted.draft.connections['preview: Review again?'].main[0][0].node).toBe(
    'preview: Read native output'
  )
  expect(converted.draft.nodes.filter((node) => node.parameters.resume === 'webhook')).toHaveLength(
    2
  )
  for (const [index, task] of converted.tasks.entries()) {
    expect(task.config.target.agentId).toBe('existing')
    expect(task.config.legacyWorkspaceId).toBe('workspace')
    expect(task.config.promptTemplate).toContain(`outputs/${source.workflowId}/${task.nodeId}`)
    expect(task.config.promptTemplate).toContain(
      `修改或运行前序工程前，必须复制到outputs/${source.workflowId}/${task.nodeId}/project`
    )
    expect(task.config.promptTemplate).toContain('不得修改前序回执及manifest引用文件')
    expect(task.config.promptTemplate).toContain(
      'artifactPath及artifactPaths中的所有路径必须相对原执行工作区'
    )
    expect(task.config.promptTemplate).toContain('artifactPaths包含报告本身')
    expect(task.config.promptTemplate).toContain(
      '允许制作工具按需从 Google Fonts 等字体服务下载并缓存所需字体'
    )
    expect(task.config.promptTemplate).toContain('正常字体获取无需额外人审，不得仅因此报告 blocked')
    expect(task.config.promptTemplate).toContain('仍须核对字体可用性、实际排版及产物质量')
    expect(task.config.output).toMatchObject({
      mode: 'structured',
      source: 'artifact_json',
      schema: {
        properties: {
          stage: { enum: [task.nodeId] },
          status: { enum: ['completed'] },
          artifactPath: { enum: [`outputs/${source.workflowId}/${task.nodeId}/stage-report.json`] }
        }
      }
    })
    const readerName = index === 0 ? 'Read native output' : `${task.nodeId}: Read native output`
    const reader = converted.draft.nodes.find((node) => node.name === readerName)
    expect(reader?.parameters.jsonBody).toContain(
      JSON.stringify(`outputs/${source.workflowId}/${task.nodeId}/stage-report.json`)
    )
  }
})

it('refuses a missing checkpoint before admitting a whole-film task', () => {
  const pipeline = sourceVideoPipelineFixture()
  delete pipeline.stages[3].approvalAfter
  expect(() => buildEaselSourceVideoDefinition(testSource(), pipeline)).toThrow(
    'checkpoints_required'
  )
})

it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
  'keeps source reask policy independent of the configured %s Agent identifier',
  (system) => {
    const base = testSource()
    for (const node of base.nodes) {
      if (node.type === 'agent_task') {
        node.config.target = { mode: 'fixed_agent', agentId: `stable-${system}` }
      }
    }
    const source = buildEaselSourceVideoDefinition(base, sourceVideoPipelineFixture())
    const converted = convertStudioNativeLinearFlow(source, {
      url: 'http://127.0.0.1:1234',
      credential: { kind: 'credential', id: 'bridge', name: 'Bridge' }
    })
    expect(converted.tasks.every((task) => task.config.target.agentId === `stable-${system}`)).toBe(
      true
    )
    expect(converted.draft.connections['design-table: Review again?'].main[0][0].node).toBe(
      'design-table: Read native output'
    )
    expect(
      converted.draft.nodes.filter((node) => node.name.endsWith('Submit native task'))
    ).toHaveLength(10)
  }
)

it('requires the original ten-stage shape and leaves generic rejection semantics unchanged', () => {
  const source = buildEaselSourceVideoDefinition(testSource(), sourceVideoPipelineFixture())
  const connection = {
    url: 'http://127.0.0.1:1234',
    credential: { kind: 'credential' as const, id: 'bridge', name: 'Bridge' }
  }
  source.sourceTemplateId = undefined
  expect(
    convertStudioNativeLinearFlow(source, connection).draft.connections['design-table: Approved?']
      .main[1][0].node
  ).toBe('design-table: Approval rejected')
  const malformed = testSource()
  malformed.sourceTemplateId = 'easel-source-video-production'
  expect(() => convertStudioNativeLinearFlow(malformed, connection)).toThrow(
    'original_checkpoints_required'
  )
})

it('rejects blocked, failed or another stage report through the original output validator', () => {
  const source = buildEaselSourceVideoDefinition(testSource(), sourceVideoPipelineFixture())
  const converted = convertStudioNativeLinearFlow(source, {
    url: 'http://127.0.0.1:1234',
    credential: { kind: 'credential', id: 'bridge', name: 'Bridge' }
  })
  const output = converted.tasks[0].config.output
  const reportPath = `outputs/${source.workflowId}/ingest/stage-report.json`
  const report = {
    stage: 'ingest',
    status: 'completed',
    title: 'Intake',
    body: 'Verified',
    artifactPath: reportPath,
    artifactPaths: [reportPath, `outputs/${source.workflowId}/ingest/probe.json`]
  }
  expect(parseStructuredOutput(JSON.stringify(report), output.schema)).toEqual(report)
  for (const status of ['blocked', 'failed']) {
    expect(() =>
      parseStructuredOutput(JSON.stringify({ ...report, status }), output.schema)
    ).toThrow()
  }
  expect(() =>
    parseStructuredOutput(JSON.stringify({ ...report, stage: 'render' }), output.schema)
  ).toThrow()
  for (const artifactPath of [
    'outputs/ingest/stage-report.json',
    'outputs/other-run/ingest/stage-report.json',
    `outputs/${source.workflowId}/render/stage-report.json`
  ]) {
    expect(() =>
      parseStructuredOutput(JSON.stringify({ ...report, artifactPath }), output.schema)
    ).toThrow()
  }
})
