import { describe, expect, it } from 'vitest'
import { easelContentResultSchema } from './easel-content-results'

const result = {
  module: 'easel.content',
  workspace: { name: 'fixture' },
  value: {
    kind: 'video_generation',
    mode: 'check',
    status: 'passed',
    sourceAuthority: 'shared/scripts/ai_video.py',
    authoritySha256: 'a'.repeat(64),
    provider: {
      id: 'openai-compatible',
      model: 'auto',
      configured: true,
      host: 'localhost',
      missing: [],
      nativeAudioDeclared: false,
      dialogueFaithfulDeclared: false
    },
    backend: {
      id: 'easel-ai-video',
      capability: 'aivideo.generate',
      sourceHashes: { 'shared/scripts/ai_video.py': 'a'.repeat(64) }
    },
    accessVerified: false,
    inputHashes: {},
    runtimeTools: {},
    artifacts: []
  }
}
const anchors = { 'persona.py': 'a'.repeat(64), 'templates.py': 'b'.repeat(64) }

describe('shared Easel source provenance', () => {
  it.each([
    'shared/scripts/ai_video.py',
    'shared/scripts/model_registry.py',
    'shared/scripts/output_paths.py',
    'shared/scripts/audio_ops.py'
  ])('accepts actual registered media provenance %s without a second fixed list', (source) => {
    const sourceHashes = { ...anchors, [source]: 'c'.repeat(64) }
    expect(easelContentResultSchema.parse({ ...result, sourceHashes }).sourceHashes).toEqual(
      sourceHashes
    )
  })
  it('retains digest validation and required source anchors', () => {
    expect(() =>
      easelContentResultSchema.parse({
        ...result,
        sourceHashes: { ...anchors, 'providers/adapter.py': 'invalid' }
      })
    ).toThrow()
    expect(() =>
      easelContentResultSchema.parse({
        ...result,
        sourceHashes: { 'persona.py': anchors['persona.py'] }
      })
    ).toThrow()
  })
})
