import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from './easel-content-requests'
import { easelXhsNoteResultSchema } from './easel-xhs-note'

const request = {
  operation: 'xhs.run',
  mode: 'bundle',
  metaPath: 'inputs/meta.json',
  draftPath: 'inputs/draft.md',
  topic: '视频分镜'
}

describe('original video storyboard note public contract', () => {
  it('accepts a single prepared or HTML cover while keeping workspace boundaries', () => {
    expect(
      easelContentWriteSchema.safeParse({ ...request, cardImagePaths: ['inputs/cover.png'] })
        .success
    ).toBe(true)
    expect(
      easelContentWriteSchema.safeParse({
        ...request,
        cardImagePaths: [null],
        inputPath: 'inputs/cover.html',
        style: 'swiss'
      }).success
    ).toBe(true)
    for (const cardImagePaths of [[], [null], ['../cover.png'], ['https://host/cover.png']]) {
      expect(easelContentWriteSchema.safeParse({ ...request, cardImagePaths }).success).toBe(false)
    }
  })

  it('bounds video summaries and persists them with actual source artifact media', () => {
    const value = {
      kind: 'xhs_note',
      mode: 'bundle',
      status: 'passed',
      postFormat: 'video',
      storyboardCheck: { shotCount: 6, durationSeconds: 18, semanticReview: 'unverified' },
      textCheck: {
        exitCode: 0,
        diagnostics: 'OK',
        draftStats: {
          cjk_chars: 2100,
          en_words: 0,
          num_groups: 0,
          punct: 0,
          total_chars: 2100,
          no_space_chars: 2100,
          social_count: 2100
        }
      },
      audits: [],
      artifacts: [
        {
          path: 'outputs/note/reference/material-1.mp4',
          bytes: 100,
          sha256: `sha256:${'a'.repeat(64)}`,
          mediaType: 'video/mp4'
        }
      ],
      inputHashes: {},
      sourceHashes: {}
    }
    expect(easelXhsNoteResultSchema.safeParse(value).success).toBe(true)
    for (const change of [
      { shotCount: 5 },
      { shotCount: 13 },
      { durationSeconds: 14 },
      { durationSeconds: 91 },
      { semanticReview: 'passed' }
    ]) {
      expect(
        easelXhsNoteResultSchema.safeParse({
          ...value,
          storyboardCheck: { ...value.storyboardCheck, ...change }
        }).success
      ).toBe(false)
    }
  })
})
