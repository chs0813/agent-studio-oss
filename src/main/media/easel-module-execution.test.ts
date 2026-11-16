import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { executeEaselModule } from './easel-module-execution'

vi.mock('../../shared/child-process/run-process', () => ({ runProcess: vi.fn() }))
const options = { bundleRoot: '/bundle', resolveContext: async () => null }
const context = { path: '/workspace', executionHostId: 'local' as const }

beforeEach(() => {
  vi.mocked(runProcess).mockReset().mockResolvedValue({
    code: 0,
    signal: null,
    stdout: '{}',
    stderr: '',
    timedOut: false
  })
})

describe('Easel module execution deadline', () => {
  it('clears inherited and provider-supplied SFX policy without an owner-approved request', async () => {
    vi.stubEnv('ORCA_EASEL_APPROVED_SFX_POLICY', 'inherited-policy')
    try {
      await executeEaselModule(
        {
          ...options,
          resolveEnvironment: async () => ({ ORCA_EASEL_APPROVED_SFX_POLICY: 'provider-policy' })
        },
        context,
        'content_bridge.py',
        {
          operation: 'videogates.run',
          manifestPath: 'project.json',
          outputPath: 'outputs/check.json'
        }
      )
      expect(runProcess).toHaveBeenCalledWith(
        expect.objectContaining({
          env: expect.objectContaining({ ORCA_EASEL_APPROVED_SFX_POLICY: '' })
        })
      )
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('points modules at the managed Remotion project when the factory runtime has one', async () => {
    await executeEaselModule(
      { ...options, remotionRoot: () => '/user-data/factory-python/abc/remotion' },
      context,
      'content_bridge.py',
      { operation: 'motion.render' }
    )
    expect(runProcess).toHaveBeenCalledWith(
      expect.objectContaining({
        env: expect.objectContaining({
          ORCA_EASEL_REMOTION_ROOT: '/user-data/factory-python/abc/remotion'
        })
      })
    )
  })

  it('does not launch a gate when the original approval owner cannot be read', async () => {
    await expect(
      executeEaselModule(
        options,
        context,
        'content_bridge.py',
        {
          operation: 'videogates.run',
          manifestPath: 'project.json',
          outputPath: 'outputs/check.json',
          designApproval: { workflowRunId: 'run', nodeId: 'verify' }
        },
        'existing'
      )
    ).rejects.toThrow('owner_unavailable')
    expect(runProcess).not.toHaveBeenCalled()
  })

  it.each(['collage', 'pad', 'resize', 'enhance', 'meme'])(
    'allows original image %s to finish within a bounded image budget',
    async (operation) => {
      await executeEaselModule(options, context, 'image_bridge.py', { operation })
      expect(runProcess).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 180_000 }))
    }
  )
  it.each(['assets.scan', 'assets.organize'])(
    'gives %s the existing streaming-content deadline',
    async (operation) => {
      await executeEaselModule(options, context, 'content_bridge.py', { operation })
      expect(runProcess).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 90_000 }))
    }
  )

  it('covers original comment-model startup and analysis while preserving short ROI deadlines', async () => {
    await executeEaselModule(options, context, 'content_bridge.py', {
      operation: 'attribution.run',
      mode: 'comments'
    })
    expect(runProcess).toHaveBeenLastCalledWith(expect.objectContaining({ timeoutMs: 90_000 }))
    await executeEaselModule(options, context, 'content_bridge.py', {
      operation: 'attribution.run',
      mode: 'roi'
    })
    expect(runProcess).toHaveBeenLastCalledWith(expect.objectContaining({ timeoutMs: 30_000 }))
  })
  it.each([
    [{ operation: 'shortvideo.run', mode: 'assemble' }, 300_000],
    [{ operation: 'paperslides.run', mode: 'render' }, 300_000],
    [{ operation: 'paperslides.run', mode: 'audit' }, 90_000],
    [{ operation: 'image.generate', mode: 'text2img' }, 395_000],
    [{ operation: 'image.generate', mode: 'text2img', parameters: { count: 4 } }, 1_230_000],
    [
      {
        operation: 'image.generate',
        mode: 'text2img',
        parameters: {
          count: 4,
          timeout: 900,
          pollInterval: 900
        }
      },
      2_370_000
    ],
    [{ operation: 'image.generate', mode: 'check' }, 30_000],
    [{ operation: 'aivideo.generate', mode: 'text2video', provider: 'minimax' }, 1_420_000],
    [{ operation: 'aivideo.generate', mode: 'check', provider: 'minimax' }, 30_000],
    [{ operation: 'script.run', mode: 'prepare' }, 30_000]
  ])(
    'allows production requests to finish within the declared upstream bounds',
    async (request, timeoutMs) => {
      await executeEaselModule(options, context, 'content_bridge.py', request)
      expect(runProcess).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs }))
    }
  )
  it('keeps the host deadline above the original 300s speech synthesis limit', async () => {
    await executeEaselModule(options, context, 'content_bridge.py', {
      operation: 'tts.run',
      mode: 'speak'
    })
    expect(runProcess).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 360_000 }))
  })

  it('allows the bounded music provider request and cleanup to finish', async () => {
    await executeEaselModule(options, context, 'content_bridge.py', {
      operation: 'music.run',
      mode: 'generate'
    })
    expect(runProcess).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 240_000 }))
  })

  it('uses the existing long deadline for original intro/outro normalization and composition', async () => {
    await executeEaselModule(options, context, 'content_bridge.py', {
      operation: 'introoutro.run',
      mode: 'attach'
    })
    expect(runProcess).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 180_000 }))
  })

  it('uses the existing long deadline for original reframe', async () => {
    await executeEaselModule(options, context, 'content_bridge.py', {
      operation: 'reframe.run',
      mode: 'reframe'
    })
    expect(runProcess).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 90_000 }))
  })

  it('uses the existing long deadline for original chromakey compositing', async () => {
    await executeEaselModule(options, context, 'content_bridge.py', {
      operation: 'chromakey.run',
      mode: 'key'
    })
    expect(runProcess).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 90_000 }))
  })

  it('uses the existing long deadline for original slideshow rendering', async () => {
    await executeEaselModule(options, context, 'content_bridge.py', {
      operation: 'slideshow.run',
      mode: 'build'
    })
    expect(runProcess).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 180_000 }))
  })

  it('uses the existing long deadline for original beat detection and rendering', async () => {
    await executeEaselModule(options, context, 'content_bridge.py', {
      operation: 'beatsync.run',
      mode: 'build'
    })
    expect(runProcess).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 90_000 }))
  })

  it.each(['render', 'audit'])(
    'keeps original card %s within the existing long deadline',
    async (mode) => {
      await executeEaselModule(options, context, 'content_bridge.py', {
        operation: 'cards.run',
        mode
      })
      expect(runProcess).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 90_000 }))
    }
  )
  it('allows original report PNG conversion and cleanup to finish', async () => {
    await executeEaselModule(options, context, 'content_bridge.py', {
      operation: 'data-report.run',
      mode: 'report',
      png: true
    })
    expect(runProcess).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 90_000 }))
  })
  it('allows the original remote chart request and image retrieval to finish', async () => {
    await executeEaselModule(options, context, 'content_bridge.py', { operation: 'charts.render' })
    expect(runProcess).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 90_000 }))
  })

  it.each(['static', 'gif'])(
    'allows the bounded %s infographic converter to finish',
    async (mode) => {
      await executeEaselModule(options, context, 'content_bridge.py', {
        operation: 'infographic.render',
        mode
      })
      expect(runProcess).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 180_000 }))
    }
  )

  it.each([
    { module: 'image_bridge.py' as const, request: { operation: 'infographic.render' } },
    { module: 'content_bridge.py' as const, request: { operation: 'mindmap.render' } },
    { module: 'content_bridge.py' as const, request: null }
  ])('keeps the default deadline for other operations', async ({ module, request }) => {
    await executeEaselModule(options, context, module, request)
    expect(runProcess).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 30_000 }))
  })

  it('still reports a timed out export as a failure', async () => {
    vi.mocked(runProcess).mockResolvedValue({
      code: null,
      signal: 'SIGTERM',
      stdout: '',
      stderr: '',
      timedOut: true
    })
    await expect(
      executeEaselModule(options, context, 'content_bridge.py', {
        operation: 'infographic.render',
        mode: 'gif'
      })
    ).rejects.toThrow('Easel operation timed out')
  })
})
