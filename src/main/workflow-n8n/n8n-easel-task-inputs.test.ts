import { describe, expect, it } from 'vitest'
import { easelPrefixFixture } from './n8n-easel-prefix-recovery.fixture'
import { n8nEaselTaskPrompt } from './n8n-easel-task-inputs'
import { easelApprovedDesignFixture } from './n8n-easel-approved-design.fixture'

describe('Easel predecessor receipts', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
    'hands original paths and hashes to the next %s stage without rewriting the source',
    async (agent) => {
      const f = await easelPrefixFixture(agent)
      f.receipt.artifactRefs.push({
        schemaVersion: 1,
        refId: 'original-report',
        scope: { kind: 'task', id: 'queue' },
        kind: 'studio_file',
        uri: '/original/outputs/old-run/ingest/stage-report.json',
        mediaType: 'application/json',
        sha256: `sha256:${'c'.repeat(64)}`
      })
      f.execution.data!.resultData.runData!['Read native output']![0]!.data!.main![0]![0]!.json = {
        output: f.receipt
      }
      const launch = { ...f.sourceLaunch, inputReceipts: 1 as const }
      const task = f.tasks[1]!
      const text = await n8nEaselTaskPrompt(launch, f.execution, task.nodeId, f.client)
      expect(text.startsWith(task.prompt)).toBe(true)
      expect(JSON.parse(text.split('\n').find((line) => line.startsWith('[{'))!)).toEqual([
        f.receipt
      ])
      expect(text).toContain('/original/outputs/old-run/ingest/stage-report.json')
      expect(text).toContain(f.receipt.artifactRefs[0]!.sha256)
      expect(task.prompt).not.toContain(JSON.stringify(f.receipt))
      expect(await n8nEaselTaskPrompt(launch, f.execution, 'ingest', f.client)).toBe(
        f.tasks[0]!.prompt
      )
      expect(await n8nEaselTaskPrompt(f.sourceLaunch, f.execution, task.nodeId, f.client)).toBe(
        task.prompt
      )
    }
  )

  it('refuses missing predecessors before dispatch instead of suggesting a directory', async () => {
    const f = await easelPrefixFixture()
    await expect(
      n8nEaselTaskPrompt({ ...f.sourceLaunch, inputReceipts: 1 }, f.execution, 'scenes', f.client)
    ).rejects.toThrow('n8n_easel_inputs_unverifiable')
  })
})

describe('Easel human approval handoff', () => {
  it('binds CLI calls to the original app instance instead of another default profile', async () => {
    const f = await easelApprovedDesignFixture('hermes')
    const profile = '/isolated profile/Studio'
    const text = await n8nEaselTaskPrompt(f.launch, f.execution, 'scaffold', f.client, profile)
    expect(text).toContain(JSON.stringify({ ORCA_USER_DATA_PATH: profile }))
    expect(text).toContain('不要连接默认实例')
    // Why: the omitted argument inherits the configured test worker's valid app profile.
    const unavailable = await n8nEaselTaskPrompt(f.launch, f.execution, 'scaffold', f.client, '')
    expect(unavailable).toContain('当前没有可核验的 CLI 实例上下文，须阻塞')
  })

  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
    'delivers the accepted review snapshot to the downstream %s task',
    async (agent) => {
      const f = await easelApprovedDesignFixture(agent)
      const text = await n8nEaselTaskPrompt(f.launch, f.execution, 'scaffold', f.client)
      expect(text).toContain(f.feedback.approvalRef)
      expect(text).toContain('"decision":"approved"')
      expect(text).toContain('"nodeId":"design-table"')
      expect(text).toContain(f.feedback.notes)
      expect(text).not.toContain('signature=private')
      expect(text).toContain('--method factory.call')
      expect(text).toContain(
        JSON.stringify({
          workspace: `path:${f.tasks[4]!.binding.cwd}`,
          designApproval: { workflowRunId: f.launch.workflowRunId, nodeId: 'scaffold' }
        })
      )
      expect(f.tasks[4]!.prompt).not.toContain(f.feedback.approvalRef)
    }
  )

  it.each(['missing', 'rejected', 'wrong-reference'])(
    'refuses a %s approval before dispatch',
    async (change) => {
      const f = await easelApprovedDesignFixture()
      if (change === 'missing') {
        delete f.execution.data!.resultData.runData!['design-table: Human approval']
      }
      if (change === 'rejected') {
        f.feedback.decision = 'rejected'
      }
      if (change === 'wrong-reference') {
        f.feedback.approvalRef = 'another-review'
      }
      await expect(
        n8nEaselTaskPrompt(f.launch, f.execution, 'scaffold', f.client)
      ).rejects.toThrow()
    }
  )
})
