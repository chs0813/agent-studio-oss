import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fixture, cleanups, call, connectionId, identity, request } from './n8n-native-host.fixture'
import { n8nNativeTaskPromptText } from './n8n-native-task-workflow'
import type { WorkflowTaskSpec } from '../../shared/agent-studio/workflow-types'

afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()?.()
  }
})
const sha = (text: string | Buffer) => `sha256:${createHash('sha256').update(text).digest('hex')}`
const reportPath = 'outputs/easel-task-original/build/stage-report.json'
const source = Buffer.from('{ "input": "原始输入 {{literal}}" }\n')
const output: WorkflowTaskSpec['output'] = {
  mode: 'structured',
  source: 'artifact_json',
  schema: {
    type: 'object',
    required: ['stage', 'status', 'title', 'body', 'artifactPath', 'artifactPaths'],
    'x-agent-studio-artifact-path-field': 'artifactPath',
    'x-agent-studio-artifact-paths-field': 'artifactPaths',
    properties: {
      stage: { enum: ['build'] },
      status: { enum: ['completed'] },
      title: { type: 'string' },
      body: { type: 'string' },
      artifactPath: { type: 'string', enum: [reportPath] },
      artifactPaths: { type: 'array', minItems: 1, items: { type: 'string' } }
    }
  }
}
const prompt = n8nNativeTaskPromptText(
  `Stage directory: ${dirname(reportPath)}\nsource_request_base64=${source.toString('base64')}`,
  output
)
const taskIdentity = { ...identity, nodeId: 'build' }

async function failedStage(status = 'blocked') {
  const f = fixture(undefined, true)
  cleanups.unshift(() => rmSync(f.directory, { recursive: true, force: true }))
  await f.host.apply({ connectionId, enabled: true, port: 0 })
  expect((await call(f.host, '/tasks', { ...request, nodeId: 'build', text: prompt })).status).toBe(
    200
  )
  await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(1))
  const item = await f.host.readTask(taskIdentity)
  if (!item) {
    throw new Error('fixture missing task')
  }
  f.emit({
    binding: item.binding,
    lifecycle: { state: 'completed', turnId: 'turn', timestamp: Date.now() }
  })
  const body = JSON.stringify({
    stage: 'build',
    status,
    title: 'Report',
    body: 'Verified failure',
    artifactPath: reportPath,
    artifactPaths: [reportPath]
  })
  mkdirSync(dirname(join(f.directory, reportPath)), { recursive: true })
  writeFileSync(join(f.directory, reportPath), body)
  f.history.mockResolvedValue([
    {
      id: 'final',
      role: 'assistant',
      turnId: 'turn',
      source: 'transcript',
      timestamp: Date.now(),
      phase: 'final_answer',
      blocks: [
        {
          type: 'text',
          text: JSON.stringify({ schemaVersion: 1, artifactPath: reportPath, sha256: sha(body) })
        }
      ]
    }
  ])
  return { ...f, body, item }
}

describe('current Easel stage business retry through the real native host', () => {
  it.each(['blocked', 'failed'])(
    'keeps the %s report and completed turn, transports exact source bytes, and materializes only the new successful output',
    async (status) => {
      const f = await failedStage(status)
      f.send.mockResolvedValue({ turnId: 'turn-2' })
      const retry = await f.host.retryEaselStage(taskIdentity, prompt, output, f.item.binding)
      expect(retry?.retryOfItemId).toBe(f.item.id)
      expect(retry?.easelRetry?.failedReportPath).toBe(reportPath)
      expect(retry?.text).toContain('source_request_file=')
      expect(retry?.text).not.toContain('source_request_base64=')
      const transport = retry?.text.match(/^source_request_file=(.+)$/m)?.[1]
      expect(readFileSync(JSON.parse(transport ?? 'null'))).toEqual(source)
      expect(readFileSync(join(f.directory, reportPath), 'utf8')).toBe(f.body)
      expect(
        f.queue.findManagedRequest(request.managedAgentId, f.item.idempotencyKey)?.status
      ).toBe('completed')
      expect(
        (
          await call(f.host, '/tasks/retry', {
            ...taskIdentity,
            itemId: f.item.id,
            mode: 'new_attempt'
          })
        ).status
      ).not.toBe(200)
      await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(2))
      expect(await f.host.retryEaselStage(taskIdentity, prompt, output, f.item.binding)).toBeNull()
      expect((await call(f.host, '/tasks/output', { ...taskIdentity, output })).status).not.toBe(
        200
      )
      const pending = await call(f.host, '/tasks/easel-output', { ...taskIdentity, output })
      expect(pending.status).toBe(200)
      expect(await pending.json()).toEqual({ output: null })
      if (!retry?.easelRetry) {
        throw new Error('missing retry proof')
      }
      const newPath = retry.easelRetry.attemptReportPath
      const body = JSON.stringify({
        stage: 'build',
        status: 'completed',
        title: 'Done',
        body: 'Fixed',
        artifactPath: newPath,
        artifactPaths: [newPath]
      })
      writeFileSync(join(f.directory, newPath), body)
      f.history.mockResolvedValue([
        {
          id: 'final-2',
          role: 'assistant',
          turnId: 'turn-2',
          source: 'transcript',
          timestamp: Date.now(),
          phase: 'final_answer',
          blocks: [
            {
              type: 'text',
              text: JSON.stringify({ schemaVersion: 1, artifactPath: newPath, sha256: sha(body) })
            }
          ]
        }
      ])
      f.emit({
        binding: retry.binding,
        lifecycle: { state: 'completed', turnId: 'turn-2', timestamp: Date.now() }
      })
      const response = await call(f.host, '/tasks/output', { ...taskIdentity, output })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        output: {
          queueItemId: retry.id,
          nativeTurnId: 'turn-2',
          valueRefs: [{ value: { artifactPath: newPath, status: 'completed' } }]
        }
      })
      expect(readFileSync(join(f.directory, reportPath), 'utf8')).toBe(f.body)
    }
  )

  it('does not redo a successful stage', async () => {
    const f = await failedStage('completed')
    expect(await f.host.retryEaselStage(taskIdentity, prompt, output, f.item.binding)).toBeNull()
    expect(f.send).toHaveBeenCalledTimes(1)
  })

  it('refuses changed bytes, wrong ownership, and a missing original final', async () => {
    const f = await failedStage()
    writeFileSync(join(f.directory, reportPath), `${f.body}\n`)
    await expect(
      f.host.retryEaselStage(taskIdentity, prompt, output, f.item.binding)
    ).rejects.toThrow('hash_mismatch')
    writeFileSync(join(f.directory, reportPath), f.body)
    const wrong = structuredClone(output)
    if (!wrong?.schema) {
      throw new Error('fixture schema missing')
    }
    wrong.schema.properties = {
      stage: { enum: ['verify'] },
      status: { enum: ['completed'] },
      artifactPath: { enum: [reportPath] }
    }
    await expect(
      f.host.retryEaselStage(taskIdentity, prompt, wrong, f.item.binding)
    ).rejects.toThrow('contract_mismatch')
    f.history.mockResolvedValue([])
    await expect(
      f.host.retryEaselStage(taskIdentity, prompt, output, f.item.binding)
    ).rejects.toThrow()
    expect(f.send).toHaveBeenCalledTimes(1)
  })

  it('refuses SSH-owned and unknown workspaces before source files or new attempts are written', async () => {
    const f = await failedStage()
    f.updateAgent({ workspaceId: 'folder:remote' })
    Object.assign(f.store, {
      getRepos: () => [],
      getProjectGroups: () => [],
      getFolderWorkspaces: () => [{ id: 'remote', executionHostId: 'ssh:target' }]
    })
    await expect(
      f.host.retryEaselStage(taskIdentity, prompt, output, f.item.binding)
    ).rejects.toThrow('host_unverifiable')
    f.updateAgent({ workspaceId: 'missing' })
    await expect(
      f.host.retryEaselStage(taskIdentity, prompt, output, f.item.binding)
    ).rejects.toThrow('host_unverifiable')
    expect(f.send).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])(
    'prepares exact source bytes on new admission and preserves an accepted legacy transport (legacy=%s)',
    async (legacy) => {
      const f = fixture()
      cleanups.unshift(() => rmSync(f.directory, { recursive: true, force: true }))
      await f.host.apply({ connectionId, enabled: true, port: 0 })
      if (legacy) {
        expect(
          (await call(f.host, '/tasks', { ...request, nodeId: 'build', text: prompt })).status
        ).toBe(200)
      }
      f.host.setWorkflowOriginVerifier(async () => ({
        binding: await f.host.workflowBinding(request.managedAgentId),
        text: prompt,
        easelOutputDirectory: dirname(reportPath)
      }))
      const submission = {
        ...request,
        nodeId: 'build',
        text: prompt,
        workflowOrigin: { intentId: 'intent', workflowRunId: 'run' }
      }
      expect((await call(f.host, '/tasks', submission)).status).toBe(200)
      expect((await call(f.host, '/tasks', submission)).status).toBe(200)
      const accepted = await f.host.readTask(taskIdentity)
      expect(accepted?.text.includes('source_request_base64=')).toBe(legacy)
      expect(accepted?.text.includes('source_request_file=')).toBe(!legacy)
      await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(1))
    }
  )
})
