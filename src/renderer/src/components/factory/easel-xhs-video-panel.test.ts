// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    element: (id: string) => document.getElementById(id)
  })
)

afterEach(() => {
  document.body.replaceChildren()
})

describe('video storyboard workshop presentation', () => {
  it('submits a single existing cover and distinguishes the bundle from a rendered movie', async () => {
    const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
    document.body.innerHTML = readFileSync(join(root, 'workshop-panel.html'), 'utf8')
    const fields = {
      'xh-mode': 'bundle',
      'xh-meta': 'inputs/meta.json',
      'xh-draft': 'inputs/draft.md',
      'xh-topic': '视频笔记',
      'xh-card-images': 'outputs/cover.png'
    }
    for (const [id, value] of Object.entries(fields)) {
      const field = document.getElementById(id)
      if (
        !(
          field instanceof HTMLInputElement ||
          field instanceof HTMLSelectElement ||
          field instanceof HTMLTextAreaElement
        )
      ) {
        throw new Error(`Missing ${id}`)
      }
      field.value = value
    }
    const { xhsNoteRequest } = await import(join(root, 'xhs-note-request.js'))
    expect(xhsNoteRequest()).toEqual({
      operation: 'xhs.run',
      mode: 'bundle',
      metaPath: 'inputs/meta.json',
      draftPath: 'inputs/draft.md',
      topic: '视频笔记',
      cardImagePaths: ['outputs/cover.png'],
      scale: 2
    })
    const { showProductionResult } = await import(join(root, 'production-results.js'))
    await showProductionResult({
      kind: 'xhs_note',
      mode: 'bundle',
      status: 'passed',
      postFormat: 'video',
      storyboardCheck: { shotCount: 6, durationSeconds: 18, semanticReview: 'unverified' },
      artifacts: []
    })
    const result = document.getElementById('production-result')?.textContent
    expect(result).toContain('视频分镜与封面包已准备，尚未生成成片')
    expect(result).toContain('6 个分镜，计划总时长 18 秒')
    expect(result).toContain('内容审核未核验')
    expect(document.body.textContent).toContain('视频笔记使用一张封面')
  })
})
