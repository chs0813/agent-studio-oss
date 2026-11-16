import { WorkflowDefinitionV2Schema } from '../../shared/agent-studio/workflow-v2-types'
import { describe, expect, it } from 'vitest'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createEaselContentOperations } from './easel-content-operations'
import { easelContentReadSchema } from '../../shared/media/easel-content-requests'
import { buildEaselSourceVideoDefinition } from '../../shared/media/easel-source-video-definition'
import { workflowLaunchSource } from '../workflow-n8n/n8n-workflow-launch.fixture'
import { convertStudioNativeLinearFlow } from '../workflow-n8n/n8n-studio-flow-conversion'

describe('Easel original operating recipe public preparation', () => {
  it('prepares all recipes through the same workspace-owned facade', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'easel-recipes-')))
    try {
      const content = createEaselContentOperations({
        bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
        chooseFiles: async () => [],
        resolveContext: async () => ({ path: root, executionHostId: 'local' })
      })
      const listed = await content.execute(
        easelContentReadSchema.parse({ operation: 'workflows.list' })
      )
      if (listed.value.kind !== 'workflow_recipes') {
        throw new Error('Recipe catalogue missing')
      }
      expect(listed.value.items).toHaveLength(6)
      for (const recipe of listed.value.items) {
        const task = await content.execute(
          easelContentReadSchema.parse({
            operation: 'workflows.prepare',
            id: recipe.id,
            input: 'Only use supplied materials.'
          })
        )
        if (task.value.kind !== 'workflow_task') {
          throw new Error('Prepared recipe missing')
        }
        expect(task.value.workspacePath).toBe(root)
        expect(task.value.steps.map((step) => step.skill)).toEqual(recipe.skills)
        expect(task.value.prompt).toContain('orca factory call')
        if (recipe.id === 'source-video-production') {
          const pipeline = task.value.sourcePipeline
          expect(pipeline?.stages.map((stage) => stage.id)).toEqual([
            'ingest',
            'transcribe',
            'scenes',
            'design-table',
            'scaffold',
            'build',
            'verify',
            'preview',
            'render',
            'deliver'
          ])
          expect(
            pipeline?.stages
              .filter((stage) => stage.approvalAfter)
              .map((stage) => stage.approvalAfter?.id)
          ).toEqual(['checkpoint-1', 'checkpoint-2'])
          expect(pipeline?.sourceSha256).toMatch(/^sha256:[a-f0-9]{64}$/)
          expect(
            pipeline?.stages.every(
              (stage) =>
                stage.prompt.includes('source_request_base64=') &&
                stage.prompt.includes('SHA=sha256:')
            )
          ).toBe(true)
          expect(task.value.reviewDraft).toBeNull()
          if (!pipeline || 'kind' in pipeline) {
            throw new Error('Original whole-film source pipeline missing')
          }
          const source = buildEaselSourceVideoDefinition(
            WorkflowDefinitionV2Schema.parse(workflowLaunchSource()),
            pipeline
          )
          const converted = convertStudioNativeLinearFlow(source, {
            url: 'http://127.0.0.1:1234',
            credential: { kind: 'credential', id: 'bridge', name: 'Bridge' }
          })
          expect(converted.tasks).toHaveLength(10)
          expect(Buffer.byteLength(JSON.stringify(source), 'utf8')).toBeLessThan(2_000_000)
        } else {
          expect(task.value.sourcePipeline).toBeUndefined()
        }
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
  it('prepares a reusable short-video handoff and preserves the existing review contract', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'easel-short-video-recipe-')))
    try {
      const content = createEaselContentOperations({
        bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
        chooseFiles: async () => [],
        resolveContext: async () => ({ path: root, executionHostId: 'local' })
      })
      const task = await content.execute(
        easelContentReadSchema.parse({
          operation: 'workflows.prepare',
          id: 'short-video-production',
          input:
            'Use only the supplied narration, images and subtitles; prepare before publication.'
        })
      )
      if (task.value.kind !== 'workflow_task') {
        throw new Error('Short-video recipe missing')
      }
      expect(task.value.steps.map((step) => step.skill)).toEqual([
        'auto-short-video',
        'skill-publish-checklist'
      ])
      expect(task.value.prompt).toContain('assembly-request.json')
      expect(task.value.prompt).toContain('shortvideo.run')
      expect(task.value.prompt).toContain('production.get')
      expect(task.value.reviewDraft?.reviewCriteria).toContain('合成请求')
      expect(task.value.reviewDraft?.reviewCriteria).toContain('真实声音时长')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
  it('rejects unknown recipes and injected execution identity or provider settings', () => {
    for (const extra of [
      { id: 'unknown' },
      { workspace: '/other' },
      { agentId: 'other' },
      { apiKey: 'private' },
      { input: '' },
      { input: 'x'.repeat(16001) }
    ]) {
      expect(
        easelContentReadSchema.safeParse({
          operation: 'workflows.prepare',
          id: 'content-preflight',
          input: 'source',
          ...extra
        }).success
      ).toBe(false)
    }
  })
})
