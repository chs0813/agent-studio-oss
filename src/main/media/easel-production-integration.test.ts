import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import {
  easelContentReadSchema,
  easelContentWriteSchema
} from '../../shared/media/easel-content-requests'
import { createEaselContentOperations } from './easel-content-operations'

const enabled = process.env.ORCA_EASEL_PRODUCTION_SMOKE === '1'
describe.runIf(enabled)('Easel production through the real host facade', () => {
  let workspace = ''
  const python =
    process.env.ORCA_MEDIA_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
  const operations = createEaselContentOperations({
    bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
    python,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
    chooseFiles: async () => []
  })
  beforeAll(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'easel-production-facade-'))
    await mkdir(join(workspace, 'inputs'))
    const image = await runProcess({
      program: python,
      args: [
        '-c',
        'from PIL import Image; import sys; Image.new("RGB", (64,64), "red").save(sys.argv[1])',
        join(workspace, 'inputs/shot.png')
      ],
      cwd: workspace,
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
      timeoutMs: 10_000
    })
    expect(image.code).toBe(0)
    await mkdir(join(workspace, 'outputs'))
    await writeFile(
      join(workspace, 'outputs/script.md'),
      '[0-30s]\n口播：这是测试脚本。\nCTA：查看课程说明。'
    )
  })
  afterAll(async () => {
    if (workspace) {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('prepares the original script and preserves a failed structural check as a result', async () => {
    const prepared = await operations.execute(
      easelContentWriteSchema.parse({
        operation: 'script.run',
        mode: 'prepare',
        topic: '课程介绍',
        targetSeconds: 30,
        keyPoints: '课程安排、费用和报名方式'
      })
    )
    expect(prepared.value).toMatchObject({ kind: 'script_task', targetSeconds: 30 })
    const checked = await operations.execute(
      easelContentWriteSchema.parse({
        operation: 'script.run',
        mode: 'validate',
        scriptPath: 'outputs/script.md',
        targetSeconds: 30
      })
    )
    expect(checked.value).toMatchObject({ kind: 'script_check', status: 'failed', exitCode: 1 })
  })

  it.each([
    {
      name: 'order',
      spans: [
        [3, 8],
        [0, 3],
        [8, 20],
        [20, 30]
      ]
    },
    {
      name: 'missing-start',
      spans: [
        [2, 3],
        [3, 8],
        [8, 20],
        [20, 30]
      ]
    },
    {
      name: 'internal-gap',
      spans: [
        [0, 3],
        [3, 8],
        [12, 20],
        [20, 30]
      ]
    },
    {
      name: 'empty-shot',
      spans: [
        [0, 3],
        [3, 3],
        [3, 20],
        [20, 30]
      ]
    }
  ])('persists a failed $name timeline through the public facade', async ({ name, spans }) => {
    const scriptPath = `outputs/script-${name}.md`
    const text = [
      '# 好奇缺口、模式打断、身份触发',
      'CTA：查看说明。',
      ...spans.map(
        ([start, end], index) => `[${start}-${end}s]\n口播：${'字'.repeat(index === 0 ? 32 : 31)}`
      )
    ].join('\n')
    await writeFile(join(workspace, scriptPath), text)
    const checked = await operations.execute(
      easelContentWriteSchema.parse({
        operation: 'script.run',
        mode: 'validate',
        scriptPath,
        targetSeconds: 30
      })
    )
    expect(checked.value).toMatchObject({
      kind: 'script_check',
      status: 'failed',
      exitCode: 1,
      required: { narration: true, timecodes: false }
    })
    if (checked.value.kind !== 'script_check' || !checked.value.recordPath) {
      throw new Error('Script check receipt missing')
    }
    const saved = await operations.execute(
      easelContentReadSchema.parse({
        operation: 'production.get',
        id: basename(checked.value.recordPath, '.json')
      })
    )
    expect(saved.value).toMatchObject({
      kind: 'production_record',
      record: { operation: 'script.run', value: checked.value }
    })
    expect(await readFile(join(workspace, scriptPath), 'utf8')).toBe(text)
  })

  it('executes the short-video recipe handoff through the existing production owner', async () => {
    const prepared = await operations.execute(
      easelContentReadSchema.parse({
        operation: 'workflows.prepare',
        id: 'short-video-production',
        input: 'Contract fixture: 640x360, four seconds, supplied image, test tone and subtitles.'
      })
    )
    if (prepared.value.kind !== 'workflow_task') {
      throw new Error('Recipe preparation missing')
    }
    const block = [...prepared.value.prompt.matchAll(/```json\n([\s\S]*?)\n```/g)].find((match) =>
      match[1]?.includes('outputs/制作主题/final.mp4')
    )
    if (!block?.[1]) {
      throw new Error('Assembly request example missing')
    }
    const request = easelContentWriteSchema.parse(JSON.parse(block[1]))
    // A generated tone is only a contract fixture, not evidence of real narration.
    const tone = await runProcess({
      program: process.env.ORCA_EASEL_VIDEO_FFMPEG ?? 'ffmpeg',
      args: [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=4',
        '-ar',
        '48000',
        join(workspace, 'inputs/narration.wav')
      ],
      cwd: workspace,
      timeoutMs: 10_000
    })
    expect(tone.code).toBe(0)
    await writeFile(
      join(workspace, 'inputs/subtitles.srt'),
      '1\n00:00:00,000 --> 00:00:04,000\n短视频制作契约测试\n'
    )
    await writeFile(join(workspace, 'outputs/assembly-request.json'), JSON.stringify(request))
    const composed = await operations.execute(request)
    expect(composed.value).toMatchObject({
      kind: 'short_video',
      status: 'passed',
      outputInfo: { width: 640, height: 360, hasAudio: true }
    })
    if (composed.value.kind !== 'short_video' || !composed.value.recordPath) {
      throw new Error('Composed recipe receipt missing')
    }
    const saved = await operations.execute(
      easelContentReadSchema.parse({
        operation: 'production.get',
        id: basename(composed.value.recordPath, '.json')
      })
    )
    expect(saved.value).toMatchObject({
      kind: 'production_record',
      record: { operation: 'shortvideo.run', value: composed.value }
    })
  })

  it('reports image configuration without claiming provider access or output', async () => {
    const result = await operations.execute(
      easelContentWriteSchema.parse({ operation: 'image.generate', mode: 'check' })
    )
    expect(result.value).toMatchObject({
      kind: 'image_generation',
      accessVerified: false,
      artifacts: []
    })
  })

  it('composes and decodes a real clip without changing the source asset', async () => {
    const original = await readFile(join(workspace, 'inputs/shot.png'))
    const request = easelContentWriteSchema.parse({
      operation: 'shortvideo.run',
      mode: 'assemble',
      size: '64x64',
      shots: [{ imagePath: 'inputs/shot.png', duration: 0.4, motion: 'static' }],
      parameters: { imageMotion: 'static' },
      outputPath: 'outputs/final.mp4'
    })
    const result = await operations.execute(request)
    expect(result.value).toMatchObject({ kind: 'short_video', status: 'passed', shotCount: 1 })
    const probe = await runProcess({
      program: process.env.ORCA_EASEL_VIDEO_FFPROBE ?? 'ffprobe',
      args: ['-v', 'error', '-show_streams', '-of', 'json', join(workspace, 'outputs/final.mp4')],
      cwd: workspace,
      timeoutMs: 10_000
    })
    expect(probe.code).toBe(0)
    expect(JSON.parse(probe.stdout).streams[0]).toMatchObject({
      width: 64,
      height: 64,
      codec_type: 'video'
    })
    expect(await readFile(join(workspace, 'inputs/shot.png'))).toEqual(original)
    await expect(operations.execute(request)).rejects.toThrow('already exists')
  }, 60_000)
})
