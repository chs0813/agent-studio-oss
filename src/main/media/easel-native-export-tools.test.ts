import { fixture } from './easel-native-export-tools.fixture'
import { tmpdir } from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { EaselNativeExportTools } from './easel-native-export-tools'

describe('Easel native content export ownership', () => {
  it('routes AI video through the bound owner and rejects credential or incomplete image inputs', async () => {
    const f = fixture()
    const fields = {
      mode: 'text2video',
      provider: 'minimax',
      prompt: 'A calm ocean',
      parameters: { ratio: '16:9', duration: 6, audio: 'auto' }
    }
    expect(
      (await f.tools.execute({ ...f.call, tool: 'easel_ai_video', arguments: fields })).success
    ).toBe(true)
    expect(f.convert).toHaveBeenCalledWith(
      { ...fields, operation: 'aivideo.generate' },
      `path:${f.root}`
    )
    f.convert.mockClear()
    for (const arguments_ of [
      { ...fields, apiKey: 'override' },
      { ...fields, mode: 'image2video' }
    ]) {
      expect(
        (await f.tools.execute({ ...f.call, tool: 'easel_ai_video', arguments: arguments_ }))
          .success
      ).toBe(false)
    }
    expect(f.convert).not.toHaveBeenCalled()
  })
  it('routes speech through the same consent, session and workspace owner', async () => {
    const f = fixture()
    const call = {
      ...f.call,
      tool: 'easel_speech',
      arguments: { mode: 'voices', parameters: { all: true } }
    }
    expect((await f.tools.execute(call)).success).toBe(true)
    expect(f.convert).toHaveBeenCalledWith(
      { operation: 'tts.run', mode: 'voices', parameters: { all: true } },
      `path:${f.root}`
    )
    f.convert.mockClear()
    f.available.mockReturnValue(false)
    expect((await f.tools.execute(call)).success).toBe(false)
    f.available.mockReturnValue(true)
    expect((await f.tools.execute({ ...call, isCurrent: () => false })).success).toBe(false)
    expect(
      (await f.tools.execute({ ...call, binding: { ...f.binding, sessionId: 'stale' } })).success
    ).toBe(false)
    f.agent.codexSandboxMode = 'read-only'
    expect((await f.tools.execute(call)).success).toBe(false)
    expect(f.convert).not.toHaveBeenCalled()
    for (const agent of ['claude', 'grok', 'hermes', 'openclaw', 'opencode'] as const) {
      expect(f.factory.resolve({ ...f.binding, agent })).toBeUndefined()
    }
  })

  it('advertises and routes both infographic modes through the existing owner', async () => {
    const f = fixture()
    expect(f.tools.definitions.some((tool) => tool.name === 'easel_infographic_render')).toBe(true)
    const fields = {
      mode: 'gif',
      chart: 'progress',
      inputPath: 'data.json',
      outputPath: 'outputs/topic/chart.gif'
    }
    expect(
      (await f.tools.execute({ ...f.call, tool: 'easel_infographic_render', arguments: fields }))
        .success
    ).toBe(true)
    expect(f.convert).toHaveBeenCalledWith(
      expect.objectContaining({ ...fields, operation: 'infographic.render' }),
      `path:${f.root}`
    )
    f.convert.mockClear()
    for (const invalid of [
      { ...fields, mode: 'static' },
      { ...fields, fps: 0 },
      { ...fields, workspacePath: '/other' }
    ]) {
      expect(
        (await f.tools.execute({ ...f.call, tool: 'easel_infographic_render', arguments: invalid }))
          .success
      ).toBe(false)
    }
    expect(f.convert).not.toHaveBeenCalled()
    expect(
      (
        await f.tools.execute({
          ...f.call,
          tool: 'easel_infographic_render',
          arguments: {
            mode: 'static',
            inputPath: 'diagram.dsl',
            outputPath: 'outputs/topic/diagram.html',
            svg: true
          }
        })
      ).success
    ).toBe(true)
  })

  it('routes original image enhancement through the existing bound owner', async () => {
    const f = fixture()
    const fields = {
      inputPath: 'input.png',
      outputPath: 'out/enhanced.png',
      scale: 2,
      auto: true,
      denoise: true
    }
    expect(
      (await f.tools.execute({ ...f.call, tool: 'easel_image_enhance', arguments: fields })).success
    ).toBe(true)
    expect(f.convert).toHaveBeenCalledWith(
      expect.objectContaining({ ...fields, operation: 'enhance' }),
      expect.stringContaining('path:')
    )
    f.convert.mockClear()
    for (const invalid of [
      { ...fields, scale: 0 },
      { ...fields, workspace: '/other' },
      { ...fields, sharpen: -1 }
    ]) {
      expect(
        (await f.tools.execute({ ...f.call, tool: 'easel_image_enhance', arguments: invalid }))
          .success
      ).toBe(false)
    }
    expect(f.convert).not.toHaveBeenCalled()
  })

  it('routes original card render and audit through the existing bound owner', async () => {
    const f = fixture()
    for (const fields of [
      {
        mode: 'render',
        variant: 'quote',
        inputPath: 'quote.html',
        outputDirectory: 'out/cards',
        style: 'swiss'
      },
      {
        mode: 'render',
        variant: 'poster',
        inputPath: 'poster.html',
        outputDirectory: 'out/poster',
        style: 'swiss'
      },
      {
        mode: 'render',
        variant: 'comparison',
        size: 'weibo',
        inputPath: 'comparison.html',
        outputDirectory: 'out/comparison',
        style: 'swiss'
      },
      { mode: 'audit', inputPaths: ['out/cards/quote.png'] }
    ]) {
      expect(
        (await f.tools.execute({ ...f.call, tool: 'easel_cards', arguments: fields })).success
      ).toBe(true)
      expect(f.convert).toHaveBeenLastCalledWith(
        expect.objectContaining({ ...fields, operation: 'cards.run' }),
        expect.stringContaining('path:')
      )
    }
  })

  it('rejects forged card scope, style and invalid media modes before execution', async () => {
    const f = fixture()
    for (const fields of [
      { mode: 'audit', inputPaths: [], workspace: '/other' },
      {
        mode: 'render',
        variant: 'quote',
        size: 'weibo',
        inputPath: 'a.html',
        outputDirectory: 'out',
        style: 'swiss'
      },
      {
        mode: 'render',
        variant: 'quote',
        inputPath: 'a.html',
        outputDirectory: 'out',
        style: 'invented'
      },
      {
        mode: 'render',
        variant: 'unsupported-poster',
        inputPath: 'a.html',
        outputDirectory: 'out',
        style: 'swiss'
      }
    ]) {
      expect(
        (await f.tools.execute({ ...f.call, tool: 'easel_cards', arguments: fields })).success
      ).toBe(false)
    }
    expect(f.convert).not.toHaveBeenCalled()
  })

  it('routes dataset analysis and offline reports through the existing bound owner', async () => {
    const f = fixture()
    for (const fields of [
      { mode: 'analyze', inputPath: 'sales.xlsx' },
      { mode: 'report', inputPath: 'sales.csv', outputPath: 'out/report.html', png: true }
    ]) {
      expect(
        (await f.tools.execute({ ...f.call, tool: 'easel_data_report', arguments: fields })).success
      ).toBe(true)
      expect(f.convert).toHaveBeenCalledWith(
        expect.objectContaining({ ...fields, operation: 'data-report.run' }),
        expect.stringContaining('path:')
      )
    }
    f.convert.mockClear()
    for (const fields of [
      { mode: 'report', inputPath: 'sales.csv' },
      { mode: 'analyze', inputPath: 'sales.csv', workspace: '/other' },
      { mode: 'report', inputPath: 'sales.csv', outputPath: 'r.html', insights: ['one'] }
    ]) {
      expect(
        (await f.tools.execute({ ...f.call, tool: 'easel_data_report', arguments: fields })).success
      ).toBe(false)
    }
    expect(f.convert).not.toHaveBeenCalled()
  })

  it('keeps sync checks within the existing six-provider admission boundary', async () => {
    const f = fixture()
    const call = {
      ...f.call,
      tool: 'easel_video_check',
      arguments: {
        audioSync: { referencePath: 'source.mp4', testPath: 'movie.mp4', windows: [[8, 14]] },
        outputPath: 'outputs/sync.json'
      }
    }
    expect((await f.tools.execute(call)).success).toBe(true)
    expect(f.convert).toHaveBeenCalledWith(
      { ...call.arguments, operation: 'videogates.run' },
      `path:${f.root}`
    )
    f.convert.mockClear()
    for (const agent of ['claude', 'grok', 'hermes', 'openclaw', 'opencode'] as const) {
      expect(f.factory.resolve({ ...f.binding, agent })).toBeUndefined()
      expect((await f.tools.execute({ ...call, binding: { ...f.binding, agent } })).success).toBe(
        false
      )
    }
    expect(f.convert).not.toHaveBeenCalled()
  })

  it('routes mindmaps through the same bound owner and strict facade fields', async () => {
    const f = fixture()
    expect(f.tools.definitions.map((entry) => entry.name)).toEqual([
      'easel_rss',
      'easel_news',
      'easel_trends',
      'easel_calendar',
      'easel_publish_log',
      'easel_profiles',
      'easel_assets',
      'easel_video_check',
      'easel_motion',
      'easel_motion_frames',
      'easel_clipify',
      'easel_xhs_note',
      'easel_batch',
      'easel_attribution',
      'easel_tracking',
      'easel_publish_analysis',
      'easel_chart_render',
      'easel_paper_slides',
      'easel_voice_clone',
      'easel_dubbing',
      'easel_chapters',
      'easel_subtitles',
      'easel_asr',
      'easel_highlights',
      'easel_reframe',
      'easel_intro_outro',
      'easel_chromakey',
      'easel_slideshow',
      'easel_beatsync',
      'easel_music',
      'easel_speech',
      'easel_cards',
      'easel_image_edit',
      'easel_image_enhance',
      'easel_data_report',
      'easel_documents_convert',
      'easel_mindmap_render',
      'easel_infographic_render',
      'easel_short_video',
      'easel_ai_image',
      'easel_remove_background',
      'easel_ai_video'
    ])
    await f.tools.execute({
      ...f.call,
      tool: 'easel_mindmap_render',
      arguments: { inputPath: 'outline.md', outputPath: 'outputs/map.html', png: true }
    })
    expect(f.convert).toHaveBeenCalledWith(
      {
        operation: 'mindmap.render',
        inputPath: 'outline.md',
        outputPath: 'outputs/map.html',
        png: true,
        background: '#ffffff'
      },
      expect.stringContaining('path:')
    )
    f.convert.mockClear()
    const forged = await f.tools.execute({
      ...f.call,
      tool: 'easel_mindmap_render',
      arguments: { inputPath: 'outline.md', outputPath: 'map.html', workspace: '/another' }
    })
    expect(forged.success).toBe(false)
    expect(f.convert).not.toHaveBeenCalled()
  })
  it('reuses registration and sends a host-owned selector through the existing facade', async () => {
    const f = fixture()
    expect(f.factory.resolve(f.binding)).toBe(f.tools)
    expect(await f.tools.execute(f.call)).toEqual({ success: true, text: '{"converted":true}' })
    expect(f.context).toHaveBeenCalledWith(expect.stringContaining('path:'))
    expect(f.convert).toHaveBeenCalledWith(
      {
        operation: 'documents.convert',
        inputPath: 'notes.md',
        outputPath: 'outputs/document.pdf',
        format: 'pdf',
        width: 800,
        pageWidth: 760
      },
      f.context.mock.calls[0][0]
    )
  })

  it('refuses model owner fields before resolving or executing a host action', async () => {
    const f = fixture()
    for (const field of ['workspaceSelector', 'managedAgentId', 'operation']) {
      expect(
        (
          await f.tools.execute({
            ...f.call,
            arguments: {
              inputPath: 'notes.md',
              outputPath: 'outputs/document.pdf',
              [field]: 'forged'
            }
          })
        ).success
      ).toBe(false)
    }
    expect(f.context).not.toHaveBeenCalled()
    expect(f.convert).not.toHaveBeenCalled()
  })

  it('refuses revoked consent, a replaced provider session, and inactive turns', async () => {
    const f = fixture()
    f.available.mockReturnValueOnce(false)
    expect((await f.tools.execute(f.call)).success).toBe(false)
    f.agent.providerSession = { key: 'session_id', id: 'thread-replaced' }
    expect((await f.tools.execute(f.call)).success).toBe(false)
    expect((await f.tools.execute({ ...f.call, isCurrent: () => false })).success).toBe(false)
    expect(f.convert).not.toHaveBeenCalled()
  })

  it('cannot redirect to a different current Agent workspace or execution host', async () => {
    const f = fixture()
    f.agent.workspacePath = tmpdir()
    expect((await f.tools.execute(f.call)).success).toBe(false)
    f.agent.workspacePath = f.root
    f.context.mockResolvedValueOnce({ path: tmpdir(), executionHostId: 'local' })
    expect((await f.tools.execute(f.call)).success).toBe(false)
    const remoteContext = vi.fn(async () => ({
      path: f.root,
      executionHostId: 'ssh:test' as const
    }))
    const remote = new EaselNativeExportTools({
      available: f.available,
      getAgent: () => f.agent,
      resolveContext: remoteContext,
      convert: f.convert
    })
    expect((await remote.resolve(f.binding)?.execute(f.call))?.success).toBe(false)
    expect(f.convert).not.toHaveBeenCalled()
  })

  it('keeps unavailable scopes out of new provider registrations and revokes disposed tools', async () => {
    const f = fixture()
    expect(f.factory.resolve({ ...f.binding, managedAgentId: 'unknown' })).toBeUndefined()
    expect(f.factory.resolve({ ...f.binding, agent: 'grok' })).toBeUndefined()
    f.factory.dispose()
    expect(f.tools.signal?.aborted).toBe(true)
    expect(f.factory.resolve(f.binding)).toBeUndefined()
    expect((await f.tools.execute(f.call)).success).toBe(false)
    expect(f.convert).not.toHaveBeenCalled()
  })

  it('does not turn an explicitly read-only managed Agent into a host file writer', async () => {
    const f = fixture()
    f.agent.codexSandboxMode = 'read-only'
    expect(f.factory.resolve(f.binding)).toBeUndefined()
    expect((await f.tools.execute(f.call)).success).toBe(false)
    expect(f.convert).not.toHaveBeenCalled()
  })

  it('does not certify a host result after its provider turn closes', async () => {
    const f = fixture()
    let active = true
    f.convert.mockImplementation(async () => {
      active = false
      return { ok: true, value: {} }
    })
    expect(await f.tools.execute({ ...f.call, isCurrent: () => active })).toEqual({
      success: false,
      text: 'easel_export_turn_closed'
    })
  })
  it('keeps music checks on the existing bound native export owner', async () => {
    const f = fixture()
    const call = {
      ...f.call,
      tool: 'easel_music',
      arguments: { mode: 'check', provider: 'minimax' }
    }
    expect((await f.tools.execute(call)).success).toBe(true)
    expect(f.convert).toHaveBeenCalledWith(
      { operation: 'music.run', mode: 'check', provider: 'minimax' },
      `path:${f.root}`
    )
    f.convert.mockClear()
    expect(
      (
        await f.tools.execute({
          ...call,
          arguments: { ...call.arguments, apiKey: 'never-forward' }
        })
      ).success
    ).toBe(false)
    for (const agent of ['claude', 'grok', 'hermes', 'openclaw', 'opencode'] as const) {
      expect(f.factory.resolve({ ...f.binding, agent })).toBeUndefined()
      expect((await f.tools.execute({ ...call, binding: { ...f.binding, agent } })).success).toBe(
        false
      )
    }
    f.available.mockReturnValue(false)
    expect((await f.tools.execute(call)).success).toBe(false)
    expect(f.convert).not.toHaveBeenCalled()
  })
  it.each([
    {
      tool: 'easel_highlights',
      operation: 'highlights.run',
      arguments: {
        mode: 'cut',
        inputPath: 'inputs/live.mp4',
        segments: [{ start: 1, end: 3 }],
        outputDir: 'outputs/clips'
      }
    },
    {
      tool: 'easel_reframe',
      operation: 'reframe.run',
      arguments: {
        mode: 'reframe',
        inputPath: 'inputs/prior.mp4',
        ratio: '9:16',
        strategy: 'smart',
        outputPath: 'outputs/reframe.mp4'
      }
    },
    {
      tool: 'easel_chromakey',
      operation: 'chromakey.run',
      arguments: {
        mode: 'key',
        inputPath: 'inputs/green.mp4',
        background: { kind: 'color', color: 'blue' },
        outputPath: 'outputs/key.mp4'
      }
    },
    {
      tool: 'easel_intro_outro',
      operation: 'introoutro.run',
      arguments: {
        mode: 'card',
        title: 'Intro',
        parameters: { size: '320x240', duration: 1 },
        outputPath: 'outputs/intro.mp4'
      }
    },
    {
      tool: 'easel_short_video',
      operation: 'shortvideo.run',
      arguments: {
        mode: 'assemble',
        size: '1080x1920',
        shots: [{ imagePath: 'inputs/one.png' }, { videoPath: 'inputs/two.mp4' }],
        outputPath: 'outputs/short/final.mp4'
      }
    },
    {
      tool: 'easel_xhs_note',
      operation: 'xhs.run',
      arguments: {
        mode: 'bundle',
        metaPath: 'inputs/meta.json',
        draftPath: 'inputs/draft.md',
        topic: '照片笔记',
        cardImagePaths: ['inputs/cover.jpg', 'inputs/collage.png', 'inputs/ending.webp'],
        scale: 2
      }
    },
    {
      tool: 'easel_remove_background',
      operation: 'image.remove-bg',
      arguments: {
        mode: 'remove',
        inputPath: 'inputs/product.jpg',
        outputPath: 'outputs/removed.png',
        model: 'u2netp',
        background: { kind: 'color', color: 'white' }
      }
    },
    {
      tool: 'easel_ai_image',
      operation: 'image.generate',
      arguments: {
        mode: 'text2img',
        prompt: 'A single blue square on white.',
        outputPath: 'outputs/image/cover.png'
      }
    }
  ])('keeps $tool under the current consent, session and local workspace owner', async (spec) => {
    const f = fixture()
    const call = { ...f.call, tool: spec.tool, arguments: spec.arguments }
    expect((await f.tools.execute(call)).success).toBe(true)
    expect(f.convert).toHaveBeenCalledWith(
      { ...call.arguments, operation: spec.operation },
      `path:${f.root}`
    )
    f.convert.mockClear()
    for (const agent of ['claude', 'grok', 'hermes', 'openclaw', 'opencode'] as const) {
      expect((await f.tools.execute({ ...call, binding: { ...f.binding, agent } })).success).toBe(
        false
      )
    }
    expect((await f.tools.execute({ ...call, isCurrent: () => false })).success).toBe(false)
    expect(
      (
        await f.tools.execute({
          ...call,
          arguments: { ...call.arguments, workspacePath: '/other' }
        })
      ).success
    ).toBe(false)
    f.available.mockReturnValue(false)
    expect((await f.tools.execute(call)).success).toBe(false)
    expect(f.convert).not.toHaveBeenCalled()
  })

  it('keeps slideshow under the current consent, session and local workspace owner', async () => {
    const f = fixture()
    const call = {
      ...f.call,
      tool: 'easel_slideshow',
      arguments: {
        mode: 'build',
        inputPaths: ['inputs/image.png'],
        parameters: { size: '320x240' },
        outputPath: 'outputs/beat.mp4'
      }
    }
    expect((await f.tools.execute(call)).success).toBe(true)
    expect(f.convert).toHaveBeenCalledWith(
      { ...call.arguments, operation: 'slideshow.run' },
      `path:${f.root}`
    )
    f.convert.mockClear()
    for (const agent of ['claude', 'grok', 'hermes', 'openclaw', 'opencode'] as const) {
      expect((await f.tools.execute({ ...call, binding: { ...f.binding, agent } })).success).toBe(
        false
      )
    }
    expect((await f.tools.execute({ ...call, isCurrent: () => false })).success).toBe(false)
    expect(
      (
        await f.tools.execute({
          ...call,
          arguments: { ...call.arguments, workspacePath: '/other' }
        })
      ).success
    ).toBe(false)
    f.available.mockReturnValue(false)
    expect((await f.tools.execute(call)).success).toBe(false)
    expect(f.convert).not.toHaveBeenCalled()
  })

  it('keeps beat-sync under the current consent, session and local workspace owner', async () => {
    const f = fixture()
    const call = {
      ...f.call,
      tool: 'easel_beatsync',
      arguments: {
        mode: 'build',
        musicPath: 'inputs/music.wav',
        inputPaths: ['inputs/image.png'],
        parameters: { size: '320x240' },
        outputPath: 'outputs/beat.mp4'
      }
    }
    expect((await f.tools.execute(call)).success).toBe(true)
    expect(f.convert).toHaveBeenCalledWith(
      { ...call.arguments, operation: 'beatsync.run' },
      `path:${f.root}`
    )
    f.convert.mockClear()
    for (const agent of ['claude', 'grok', 'hermes', 'openclaw', 'opencode'] as const) {
      expect((await f.tools.execute({ ...call, binding: { ...f.binding, agent } })).success).toBe(
        false
      )
    }
    expect((await f.tools.execute({ ...call, isCurrent: () => false })).success).toBe(false)
    expect(
      (
        await f.tools.execute({
          ...call,
          arguments: { ...call.arguments, workspacePath: '/other' }
        })
      ).success
    ).toBe(false)
    f.available.mockReturnValue(false)
    expect((await f.tools.execute(call)).success).toBe(false)
    expect(f.convert).not.toHaveBeenCalled()
  })

  it('advertises the original short video assembler with exactly-one-source shots', async () => {
    const f = fixture()
    expect(f.tools.definitions.some((tool) => tool.name === 'easel_short_video')).toBe(true)
    const base = { mode: 'assemble', size: '1080x1920' }
    for (const fields of [
      {
        ...base,
        shots: [{ imagePath: 'inputs/one.png' }],
        outputPath: 'outputs/short/final.mp4'
      },
      {
        ...base,
        shots: [
          { imagePath: 'inputs/one.png', caption: '开场', motion: 'ken-burns' },
          { videoPath: 'inputs/two.mp4', audioMode: 'native' }
        ],
        narrationPath: 'inputs/voice.mp3',
        subtitlePath: 'inputs/captions.srt',
        parameters: { subtitleDelivery: 'track', bgmVolume: 0.5, subFontSize: 48 }
      },
      // The authority lowercases the size before splitting it, so an uppercase X is valid.
      {
        mode: 'assemble',
        size: '1080X1920',
        shots: [{ imagePath: 'inputs/one.png' }],
        topic: 'short-video',
        outputPath: 'outputs/short/final.mp4'
      },
      { mode: 'selftest' }
    ]) {
      const call = { ...f.call, tool: 'easel_short_video', arguments: fields }
      expect((await f.tools.execute(call)).success).toBe(true)
      expect(f.convert).toHaveBeenCalledWith(
        { ...fields, operation: 'shortvideo.run' },
        `path:${f.root}`
      )
      f.convert.mockClear()
    }
    for (const fields of [
      { ...base, shots: [{ imagePath: 'inputs/one.png', videoPath: 'inputs/two.mp4' }] },
      { ...base, shots: [{ duration: 3 }] },
      { ...base, shots: [] },
      { mode: 'assemble', shots: [{ imagePath: 'inputs/one.png' }] },
      { ...base, size: '1081x1920', shots: [{ imagePath: 'inputs/one.png' }] },
      { ...base, shots: [{ imagePath: 'inputs/one.png', scale: 'cover' }] },
      { ...base, shots: [{ imagePath: 'inputs/one.png', caption: 'x'.repeat(2001) }] },
      { ...base, shots: [{ imagePath: 'inputs/one.png', caption: '   ' }] },
      { ...base, shots: [{ imagePath: 'inputs/one.png' }], topic: '   ' },
      { ...base, shots: [{ imagePath: 'inputs/one.png' }], parameters: { subFont: '  ' } },
      { ...base, shots: Array.from({ length: 61 }, () => ({ imagePath: 'inputs/one.png' })) },
      { ...base, shots: [{ imagePath: 'inputs/one.png' }], parameters: { pad: 'auto' } },
      { ...base, shots: [{ imagePath: 'inputs/one.png' }], parameters: { bgmVolume: 9 } },
      { ...base, shots: [{ imagePath: 'inputs/one.png' }], workspacePath: '/other' }
    ]) {
      const refused = await f.tools.execute({
        ...f.call,
        tool: 'easel_short_video',
        arguments: fields
      })
      expect(refused).toEqual({ success: false, text: 'easel_export_request_failed' })
    }
    expect(f.convert).not.toHaveBeenCalled()
  })

  it('advertises original AI image generation without accepting host credentials', async () => {
    const f = fixture()
    expect(f.tools.definitions.some((tool) => tool.name === 'easel_ai_image')).toBe(true)
    for (const fields of [
      { mode: 'check' },
      { mode: 'text2img', prompt: 'A blue square.', outputPath: 'outputs/image/cover.png' },
      {
        mode: 'img2img',
        prompt: 'Warmer light.',
        imagePath: 'inputs/base.png',
        maskPath: 'inputs/mask.png',
        outputPath: 'outputs/image/edited.png'
      },
      {
        mode: 'variations',
        imagePath: 'inputs/base.png',
        outputPath: 'outputs/image/variant.png',
        parameters: { count: 2, format: 'jpeg', resolution: '2k' }
      },
      {
        mode: 'text2img',
        prompt: 'A blue square.',
        topic: 'cover',
        outputPath: 'outputs/cover/image.png',
        parameters: {
          size: '1024x1024',
          count: 1,
          format: 'png',
          quality: 'high',
          resolution: '2k',
          apiMode: 'sync',
          pollInterval: 5,
          timeout: 600
        }
      }
    ]) {
      const call = { ...f.call, tool: 'easel_ai_image', arguments: fields }
      expect((await f.tools.execute(call)).success).toBe(true)
      expect(f.convert).toHaveBeenCalledWith(
        { ...fields, operation: 'image.generate' },
        `path:${f.root}`
      )
      f.convert.mockClear()
    }
    for (const fields of [
      { mode: 'text2img' },
      { mode: 'text2img', prompt: '   ' },
      { mode: 'text2img', prompt: 'x'.repeat(2001) },
      { mode: 'text2img', prompt: 'A blue square.', topic: '   ' },
      { mode: 'text2img', prompt: 'A blue square.', parameters: { size: '  ' } },
      { mode: 'text2img', prompt: 'A blue square.', maskPath: 'inputs/mask.png' },
      { mode: 'img2img', prompt: 'Warmer light.' },
      { mode: 'variations', prompt: 'A blue square.', imagePath: 'inputs/base.png' },
      { mode: 'variations' },
      { mode: 'text2img', prompt: 'A blue square.', parameters: { count: 5 } },
      { mode: 'text2img', prompt: 'A blue square.', parameters: { pollInterval: 901 } },
      { mode: 'text2img', prompt: 'A blue square.', parameters: { format: 'gif' } },
      { mode: 'text2img', prompt: 'A blue square.', apiKey: 'sk-forged' },
      { mode: 'text2img', prompt: 'A blue square.', baseUrl: 'https://forged.example' },
      { mode: 'text2img', prompt: 'A blue square.', workspacePath: '/other' }
    ]) {
      const refused = await f.tools.execute({
        ...f.call,
        tool: 'easel_ai_image',
        arguments: fields
      })
      expect(refused).toEqual({ success: false, text: 'easel_export_request_failed' })
    }
    expect(f.convert).not.toHaveBeenCalled()
  })
})

describe('Easel native exports for Claude department Agents', () => {
  it('offers the same bound tools to a Claude Agent in its own workspace', async () => {
    const f = fixture()
    f.agent.system = 'claude'
    const binding = { ...f.binding, agent: 'claude' } as const
    const tools = f.factory.resolve(binding)
    expect(tools?.definitions.length).toBeGreaterThan(0)
    expect((await tools!.execute({ ...f.call, binding })).success).toBe(true)
    expect(f.factory.resolve({ ...binding, cwd: tmpdir() })).toBeUndefined()
    expect(f.factory.resolve({ ...binding, agent: 'hermes' })).toBeUndefined()
  })
})
