import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { videoarticleScenario } from './easel-videoarticle-workflow-scenario.mjs'
import { getObservationTimeoutMs } from './n8n-easel-live-scenario-input'
import { easelRecipeScenarioEvidenceSchema } from './easel-scenario-artifact-evidence'

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
let directory = ''
const originalSource = process.env.ORCA_EASEL_ARTICLE_SOURCE_FIXTURE
afterEach(() => {
  if (originalSource === undefined) {
    delete process.env.ORCA_EASEL_ARTICLE_SOURCE_FIXTURE
  } else {
    process.env.ORCA_EASEL_ARTICLE_SOURCE_FIXTURE = originalSource
  }
  if (directory) {
    rmSync(directory, { recursive: true, force: true })
  }
})
it('checks actual source frames and rejects forged transcript bytes, calls or source changes', () => {
  directory = mkdtempSync(join(tmpdir(), 'easel-videoarticle-scenario-'))
  const fixture = join(directory, 'fixture')
  const workspace = join(directory, 'work')
  mkdirSync(fixture)
  mkdirSync(workspace)
  execFileSync(
    process.env.ORCA_EASEL_VIDEO_FFMPEG ?? 'ffmpeg',
    [
      '-hide_banner',
      '-f',
      'lavfi',
      '-i',
      'color=c=red:s=320x180:d=1',
      '-f',
      'lavfi',
      '-i',
      'color=c=green:s=320x180:d=1',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=320x180:d=1',
      '-filter_complex',
      '[0:v][1:v][2:v]concat=n=3:v=1:a=0[out]',
      '-map',
      '[out]',
      '-c:v',
      'libx264',
      join(fixture, 'source.mp4')
    ],
    { stdio: 'ignore' }
  )
  writeFileSync(
    join(fixture, 'source.json'),
    JSON.stringify({
      syntheticInput: true,
      videoSha256: sha(readFileSync(join(fixture, 'source.mp4'))),
      sceneIntervals: [1, 2, 3].map((index) => ({ index, start: index - 1, end: index }))
    })
  )
  process.env.ORCA_EASEL_ARTICLE_SOURCE_FIXTURE = fixture
  videoarticleScenario.prepare(workspace)
  const output = join(workspace, 'outputs/厨房收纳')
  mkdirSync(join(output, 'assets'), { recursive: true })
  // Explicit synthetic ASR/dispatch fixtures; actual native ASR is a separate live gate.
  const texts = ['按频率挑出工具', '挂钩留空隙', '核对墙面与承重']
  const segments = texts.map((text, i) => ({ index: i + 1, start: i, end: i + 1, text }))
  writeFileSync(
    join(output, 'assets/transcript.json'),
    JSON.stringify({
      source: join(workspace, 'inputs/source.mp4'),
      segments
    })
  )
  writeFileSync(join(output, 'assets/transcript.txt'), texts.join('\n'))
  const sourceSha256 = sha(readFileSync(join(workspace, 'inputs/source.mp4')))
  const asrResults = ['json', 'txt'].map((format) => {
    const path = `outputs/厨房收纳/assets/transcript.${format}`
    const bytes = readFileSync(join(workspace, path))
    return {
      kind: 'asr',
      status: 'passed',
      speechDetected: true,
      format,
      sources: [{ sha256: sourceSha256 }],
      runtimeModel: { localFilesOnly: true, requestedModel: 'base' },
      artifacts: [{ path, sha256: `sha256:${sha(bytes)}`, bytes: bytes.length }]
    }
  })
  const calls = asrResults
    .map((asrResult) =>
      JSON.stringify({
        operation: 'asr.run',
        syntheticAsrFixture: true,
        asrRequest: { inputPath: 'inputs/source.mp4', format: asrResult.format },
        asrResult
      })
    )
    .join('\n')
  writeFileSync(join(workspace, 'easel-host-tools.jsonl'), calls)
  for (const index of [1, 2, 3]) {
    execFileSync(process.env.ORCA_MEDIA_PYTHON ?? 'python3', [
      '-B',
      join(workspace, 'video-article-frames.py'),
      String(index),
      String(index - 0.5)
    ])
  }
  const frames = readFileSync(join(workspace, 'video-frame-calls.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  writeFileSync(
    join(output, 'module-result.json'),
    JSON.stringify({
      asrResults,
      frameResults: frames.map((f) => f.result)
    })
  )
  writeFileSync(
    join(output, 'article.md'),
    '# 原视频复用\n## 工具\n配图1\n## 挂钩\n配图2\n## 墙面承重\n配图3\n'
  )
  writeFileSync(join(output, 'preparation.md'), '合成验收素材，未对外发布。')
  const evidence = easelRecipeScenarioEvidenceSchema.parse(videoarticleScenario.verify(workspace))
  expect(evidence.artifacts).toHaveLength(8)
  expect(videoarticleScenario.readPersisted(workspace)).toEqual({
    freshMediaInfoReads: 4,
    artifactsUnchanged: true,
    transcriptionOrFramesReplayed: false
  })
  writeFileSync(join(output, 'assets/transcript.txt'), '伪造识别结果')
  expect(() => videoarticleScenario.verify(workspace)).toThrow()
  writeFileSync(join(output, 'assets/transcript.txt'), texts.join('\n'))
  writeFileSync(join(workspace, 'easel-host-tools.jsonl'), '')
  expect(() => videoarticleScenario.verify(workspace)).toThrow()
  writeFileSync(join(workspace, 'easel-host-tools.jsonl'), calls)
  writeFileSync(join(workspace, 'inputs/source.mp4'), 'source changed')
  expect(() => videoarticleScenario.verify(workspace)).toThrow()
  expect(getObservationTimeoutMs('videoarticle')).toBeNull()
})
