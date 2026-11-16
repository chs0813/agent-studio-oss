// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ content: vi.fn(), call: vi.fn() }))
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    content: mocks.content,
    call: mocks.call,
    element: (id: string) => document.getElementById(id),
    option: (value: string, label: string) => {
      const node = document.createElement('option')
      node.value = value
      node.textContent = label
      return node
    },
    bindAction: vi.fn(),
    runAction: (_id: string, _status: string, handler: () => Promise<void>) => handler()
  })
)

afterEach(() => {
  document.body.replaceChildren()
  mocks.content.mockReset()
  vi.resetModules()
})

async function loadProductionPanel() {
  const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
  document.body.innerHTML = readFileSync(join(root, 'workshop-panel.html'), 'utf8')
  await import(join(root, 'production-panel.js'))
}

function fire(id: string, value: string) {
  const node = document.querySelector(`#${id}`)
  if (
    !(
      node instanceof HTMLInputElement ||
      node instanceof HTMLTextAreaElement ||
      node instanceof HTMLSelectElement
    )
  ) {
    throw new Error(`Missing ${id}`)
  }
  node.value = value
  node.dispatchEvent(new Event('input', { bubbles: true }))
  node.dispatchEvent(new Event('change', { bubbles: true }))
}

describe('Easel production entry', () => {
  it.each([
    ['im', 'text2img', '提示词'],
    ['av', 'text2video', '镜头描述'],
    ['sc', 'prepare', '目标时长']
  ])(
    'explains incomplete %s input without exposing schema errors',
    async (prefix, mode, guidance) => {
      await loadProductionPanel()
      fire(`${prefix}-mode`, mode)
      expect(document.querySelector<HTMLButtonElement>(`#${prefix}-submit`)?.disabled).toBe(true)
      expect(document.querySelector(`#${prefix}-message`)?.textContent).toContain(guidance)
    }
  )
  it('calls the public exact-frame operation and rejects malformed or negative cut windows', async () => {
    await loadProductionPanel()
    fire('hf-mode', 'frames')
    fire('hf-project', 'react-project')
    fire('hf-composition', 'Exact')
    fire('hf-fps', '15')
    fire('hf-frames-output', 'outputs/review.json')
    fire('hf-frame-indices', '0,,15')
    expect(document.querySelector<HTMLButtonElement>('#hf-submit')?.disabled).toBe(true)
    fire('hf-frame-indices', '')
    fire('hf-cuts', '3')
    expect(document.querySelector<HTMLButtonElement>('#hf-submit')?.disabled).toBe(true)
    fire('hf-cuts', '15')
    expect(document.querySelector<HTMLElement>('#hf-frames-fields')?.hidden).toBe(false)
    expect(document.querySelector<HTMLElement>('#hf-renderer-choice')?.hidden).toBe(true)
    mocks.content.mockImplementation(async (operation: string) =>
      operation === 'production.list'
        ? { items: [], total: 0, nextOffset: null }
        : { kind: 'motion_frames', status: 'passed', artifacts: [] }
    )
    document.querySelector<HTMLButtonElement>('#hf-submit')?.click()
    await vi.waitFor(() =>
      expect(mocks.content).toHaveBeenCalledWith('motion.frames', {
        renderer: 'remotion',
        projectPath: 'react-project',
        entryPoint: 'src/index.tsx',
        compositionId: 'Exact',
        outputPath: 'outputs/review.json',
        frames: undefined,
        cuts: [15],
        span: 4
      })
    )
    await vi.waitFor(() =>
      expect(document.querySelector<HTMLButtonElement>('#hf-submit')?.disabled).toBe(false)
    )
    fire('hf-mode', 'render')
    expect(document.querySelector<HTMLElement>('#hf-frames-fields')?.hidden).toBe(true)
    expect(document.querySelector<HTMLElement>('#hf-video-output')?.hidden).toBe(false)
  })
  it('switches renderers and requires a real Remotion composition selection', async () => {
    await loadProductionPanel()
    fire('hf-project', 'react-project')
    fire('hf-output', 'outputs/react.mp4')
    fire('hf-renderer', 'remotion')
    expect(document.querySelector<HTMLButtonElement>('#hf-submit')?.disabled).toBe(true)
    expect(document.querySelector<HTMLElement>('#hf-remotion-fields')?.hidden).toBe(false)
    fire('hf-composition', 'CardA')
    mocks.content.mockImplementation(async (operation: string) =>
      operation === 'production.list'
        ? { items: [], total: 0, nextOffset: null }
        : { kind: 'motion_video', renderer: 'remotion', status: 'passed', artifacts: [] }
    )
    document.querySelector<HTMLButtonElement>('#hf-submit')?.click()
    await vi.waitFor(() =>
      expect(mocks.content).toHaveBeenCalledWith('motion.render', {
        renderer: 'remotion',
        projectPath: 'react-project',
        entryPoint: 'src/index.tsx',
        compositionId: 'CardA',
        outputPath: 'outputs/react.mp4',
        fps: 30,
        quality: 'standard'
      })
    )
  })
  it('validates motion fields and submits through the existing content owner', async () => {
    await loadProductionPanel()
    const button = document.querySelector<HTMLButtonElement>('#hf-submit')
    expect(button?.disabled).toBe(true)
    expect(document.querySelector('#hf-message')?.textContent).toContain('工程目录')
    expect(document.querySelector('#hf-message')?.textContent).not.toMatch(
      /projectPath|Too small|regex/
    )
    fire('hf-project', 'motion-project')
    fire('hf-output', 'outputs/motion.mp4')
    fire('hf-fps', '0')
    expect(button?.disabled).toBe(true)
    expect(mocks.content).not.toHaveBeenCalled()
    fire('hf-fps', '30')
    expect(button?.disabled).toBe(false)
    mocks.content.mockImplementation(async (operation: string) =>
      operation === 'production.list'
        ? { items: [], total: 0, nextOffset: null }
        : { kind: 'motion_video', status: 'passed', artifacts: [] }
    )
    button?.click()
    await vi.waitFor(() =>
      expect(mocks.content).toHaveBeenCalledWith('motion.render', {
        renderer: 'hyperframes',
        projectPath: 'motion-project',
        outputPath: 'outputs/motion.mp4',
        fps: 30,
        quality: 'standard'
      })
    )
    await vi.waitFor(() =>
      expect(document.querySelector('#production-result')?.textContent).toContain('渲染完成')
    )
  })
  it('submits ordered photo cards without HTML and keeps semantic review visibly unverified', async () => {
    await loadProductionPanel()
    fire('xh-mode', 'bundle')
    fire('xh-meta', 'inputs/meta.json')
    fire('xh-draft', 'inputs/draft.md')
    fire('xh-topic', '照片笔记')
    fire('xh-card-images', 'inputs/a.jpg\ninputs/b.png\ninputs/c.webp')
    mocks.content.mockImplementation(async (operation: string) =>
      operation === 'production.list'
        ? { items: [], total: 0, nextOffset: null }
        : {
            kind: 'xhs_note',
            mode: 'bundle',
            status: 'passed',
            artifacts: [],
            photoChecks: [{ semanticReview: 'unverified' }]
          }
    )
    const button = document.querySelector<HTMLButtonElement>('#xh-submit')
    expect(button?.disabled).toBe(false)
    button?.click()
    await vi.waitFor(() =>
      expect(mocks.content).toHaveBeenCalledWith('xhs.run', {
        mode: 'bundle',
        metaPath: 'inputs/meta.json',
        draftPath: 'inputs/draft.md',
        topic: '照片笔记',
        cardImagePaths: ['inputs/a.jpg', 'inputs/b.png', 'inputs/c.webp'],
        scale: 2
      })
    )
    expect(document.querySelector('#production-result')?.textContent).toContain('内容审核未核验')
  })

  it('keeps mixed slot order, requires HTML and refuses blank interior slots', async () => {
    await loadProductionPanel()
    fire('xh-mode', 'bundle')
    fire('xh-meta', 'inputs/meta.json')
    fire('xh-draft', 'inputs/draft.md')
    fire('xh-topic', '混合笔记')
    fire('xh-card-images', 'inputs/a.jpg\nHTML\ninputs/c.webp')
    const button = document.querySelector<HTMLButtonElement>('#xh-submit')
    expect(button?.disabled).toBe(true)
    fire('xh-html', 'inputs/cards.html')
    expect(button?.disabled).toBe(false)
    mocks.content.mockResolvedValue({
      kind: 'xhs_note',
      mode: 'bundle',
      status: 'passed',
      artifacts: []
    })
    button?.click()
    await vi.waitFor(() =>
      expect(mocks.content).toHaveBeenCalledWith(
        'xhs.run',
        expect.objectContaining({
          cardImagePaths: ['inputs/a.jpg', null, 'inputs/c.webp'],
          inputPath: 'inputs/cards.html',
          style: 'swiss'
        })
      )
    )
    fire('xh-card-images', 'inputs/a.jpg\n\ninputs/c.webp')
    expect(button?.disabled).toBe(true)
  })

  it('shows a rejected image note as unpublished and sends the supplied files through the shared entry', async () => {
    await loadProductionPanel()
    fire('xh-mode', 'bundle')
    fire('xh-meta', 'inputs/meta.json')
    fire('xh-draft', 'inputs/draft.md')
    fire('xh-html', 'inputs/cards.html')
    fire('xh-topic', '工作方法')
    mocks.content.mockImplementation(async (operation: string) =>
      operation === 'production.list'
        ? { items: [], total: 0, nextOffset: null }
        : { kind: 'xhs_note', mode: 'bundle', status: 'rejected', artifacts: [] }
    )
    document.querySelector<HTMLButtonElement>('#xh-submit')?.click()
    await vi.waitFor(() =>
      expect(mocks.content).toHaveBeenCalledWith('xhs.run', {
        mode: 'bundle',
        metaPath: 'inputs/meta.json',
        draftPath: 'inputs/draft.md',
        inputPath: 'inputs/cards.html',
        topic: '工作方法',
        style: 'swiss',
        scale: 2
      })
    )
    expect(document.querySelector('#production-result')?.textContent).toContain('未生成笔记包')
    expect(document.querySelector('#production-result')?.textContent).not.toContain('制作完成')
  })
  it('runs a real batch request and describes partial results truthfully', async () => {
    await loadProductionPanel()
    fire('ba-input', 'inputs')
    fire('ba-output', 'outputs/resized')
    fire('ba-parameters', '{"width":160}')
    fire('ba-mode', 'run')
    mocks.content.mockImplementation(async (operation: string) =>
      operation === 'production.list'
        ? { items: [], total: 0, nextOffset: null }
        : {
            kind: 'batch',
            mode: 'run',
            status: 'partial',
            succeeded: 1,
            failed: 1,
            failures: [{ inputPath: 'inputs/a.png', error: 'Invalid image' }],
            artifacts: []
          }
    )
    document.querySelector<HTMLButtonElement>('#ba-submit')?.click()
    await vi.waitFor(() =>
      expect(mocks.content).toHaveBeenCalledWith('batch.run', {
        mode: 'run',
        media: 'image',
        action: 'resize',
        inputDirectory: 'inputs',
        outputDirectory: 'outputs/resized',
        parameters: { width: 160 }
      })
    )
    expect(document.querySelector('#production-result')?.textContent).toContain('部分完成')
    expect(document.querySelector('#production-result')?.textContent).toContain('inputs/a.png')
    expect(document.querySelector('#production-result')?.textContent).not.toContain('制作完成')
  })
  it('checks AI video configuration without presenting it as generated media', async () => {
    await loadProductionPanel()
    fire('av-mode', 'check')
    fire('av-provider', 'agnes')
    mocks.content.mockImplementation(async (operation: string) =>
      operation === 'production.list'
        ? { items: [], total: 0, nextOffset: null }
        : {
            kind: 'video_generation',
            mode: 'check',
            provider: { configured: true },
            accessVerified: false,
            artifacts: []
          }
    )
    document.querySelector<HTMLButtonElement>('#av-submit')?.click()
    await vi.waitFor(() =>
      expect(mocks.content).toHaveBeenCalledWith('aivideo.generate', {
        mode: 'check',
        provider: 'agnes'
      })
    )
    expect(document.querySelector('#production-result')?.textContent).toContain(
      'access not yet verified'
    )
  })

  it('requires a local image for image-to-video and sends the explicit generation options', async () => {
    await loadProductionPanel()
    fire('av-mode', 'image2video')
    fire('av-provider', 'agnes')
    fire('av-prompt', '阳光缓慢移动，无对白')
    fire('av-ratio', '16:9')
    fire('av-duration', '5')
    const button = document.querySelector<HTMLButtonElement>('#av-submit')
    expect(button?.disabled).toBe(true)
    fire('av-image-path', 'inputs/cup.png')
    expect(button?.disabled).toBe(false)
    mocks.content.mockImplementation(async (operation: string) =>
      operation === 'production.list'
        ? { items: [], total: 0, nextOffset: null }
        : { kind: 'video_generation', mode: 'image2video', status: 'passed', artifacts: [] }
    )
    button?.click()
    await vi.waitFor(() =>
      expect(mocks.content).toHaveBeenCalledWith('aivideo.generate', {
        mode: 'image2video',
        provider: 'agnes',
        prompt: '阳光缓慢移动，无对白',
        imagePath: 'inputs/cup.png',
        parameters: { ratio: '16:9', duration: 5, audio: 'auto' }
      })
    )
  })

  it('prepares a topic video for the selected role without pretending to produce the video', async () => {
    await loadProductionPanel()
    fire('sv-mode', 'prepare')
    fire('sv-topic', '早晨如何开始深度工作')
    fire('sv-size', '720x1280')
    fire('sv-seconds', '20')
    fire('sv-key-points', '关掉通知、只做一件事、设定计时器')
    mocks.content.mockImplementation(async (operation: string) =>
      operation === 'production.list'
        ? { items: [], total: 0, nextOffset: null }
        : { kind: 'skill_task', prompt: 'Real prepared task', artifacts: [] }
    )
    const button = document.querySelector<HTMLButtonElement>('#sv-submit')
    expect(button?.disabled).toBe(false)
    button?.click()
    await vi.waitFor(() =>
      expect(mocks.content).toHaveBeenCalledWith('skills.prepare', {
        name: 'auto-short-video',
        input: expect.stringContaining('720x1280')
      })
    )
    const input = mocks.content.mock.calls[0]?.[1].input
    expect(input).toContain('20')
    expect(input).toContain('关掉通知')
    expect(document.querySelector('#production-result')?.textContent).toContain('Task prepared')
    expect(document.querySelector<HTMLTextAreaElement>('#production-prompt')?.value).toBe(
      'Real prepared task'
    )
    await vi.waitFor(() =>
      expect(document.querySelector('#sv-message')?.textContent).toContain('Task prepared')
    )
  })

  it('requires an explicit even frame and valid duration before preparing a topic video', async () => {
    await loadProductionPanel()
    fire('sv-mode', 'prepare')
    fire('sv-topic', '课程介绍')
    fire('sv-seconds', '20')
    expect(document.querySelector<HTMLButtonElement>('#sv-submit')?.disabled).toBe(true)
    fire('sv-size', '721x1280')
    expect(document.querySelector<HTMLButtonElement>('#sv-submit')?.disabled).toBe(true)
    fire('sv-size', '720x1280')
    fire('sv-seconds', '0')
    expect(document.querySelector<HTMLButtonElement>('#sv-submit')?.disabled).toBe(true)
    expect(mocks.content).not.toHaveBeenCalled()
  })
  it('rejects invalid JSON, null shots and missing subtitle tracks before dispatch', async () => {
    await loadProductionPanel()
    fire('sv-size', '64x64')
    fire('sv-shots', 'null')
    expect(document.querySelector<HTMLButtonElement>('#sv-submit')?.disabled).toBe(true)
    fire('sv-shots', '[{"imagePath":"inputs/a.png","duration":0.4}]')
    fire('sv-subtitle-delivery', 'track')
    expect(document.querySelector<HTMLButtonElement>('#sv-submit')?.disabled).toBe(true)
    expect(mocks.content).not.toHaveBeenCalled()
  })
  it('dispatches the validated request, shows the real artifact and prevents duplicate clicks', async () => {
    await loadProductionPanel()
    fire('sv-size', '64x64')
    fire('sv-shots', '[{"imagePath":"inputs/a.png","duration":0.4}]')
    fire('sv-subtitle-delivery', 'burn')
    mocks.content.mockImplementation(async (operation: string) =>
      operation === 'production.list'
        ? { items: [], total: 0, nextOffset: null }
        : {
            kind: 'short_video',
            status: 'passed',
            artifacts: [{ path: 'outputs/test/final.mp4' }],
            recordPath: `outputs/production-records/${'a'.repeat(32)}.json`
          }
    )
    const button = document.querySelector<HTMLButtonElement>('#sv-submit')
    expect(button?.disabled).toBe(false)
    button?.click()
    button?.click()
    await vi.waitFor(() =>
      expect(document.querySelector('#production-result')?.textContent).toContain(
        'outputs/test/final.mp4'
      )
    )
    expect(
      mocks.content.mock.calls.filter(([operation]) => operation === 'shortvideo.run')
    ).toHaveLength(1)
    expect(mocks.content).toHaveBeenCalledWith(
      'shortvideo.run',
      expect.objectContaining({ mode: 'assemble', size: '64x64' })
    )
  })
  it('keeps a provider failure visible and does not fabricate a success or artifact', async () => {
    await loadProductionPanel()
    fire('im-mode', 'text2img')
    fire('im-prompt', 'A test image')
    mocks.content.mockRejectedValue(new Error('Provider unavailable'))
    document.querySelector<HTMLButtonElement>('#im-submit')?.click()
    await vi.waitFor(() =>
      expect(document.querySelector('#im-message')?.textContent).toContain('Provider unavailable')
    )
    expect(document.querySelector('#production-result')?.textContent).not.toContain('outputs/')
  })
  it('restores a completed result from workspace receipts after reopening the panel', async () => {
    const id = 'b'.repeat(32)
    mocks.content.mockImplementation(async (operation: string) =>
      operation === 'production.list'
        ? {
            items: [
              {
                id,
                title: 'Saved script',
                operation: 'script.run',
                createdAt: '2026-10-07T00:00:00Z'
              }
            ],
            total: 1,
            nextOffset: null
          }
        : {
            record: {
              value: {
                kind: 'script_task',
                prompt: 'Original saved task',
                recordPath: `outputs/production-records/${id}.json`
              }
            }
          }
    )
    await loadProductionPanel()
    document.querySelector<HTMLButtonElement>('#production-history-refresh')?.click()
    await vi.waitFor(() =>
      expect(document.querySelector('#production-history')?.textContent).toContain('Saved script')
    )
    document.querySelector<HTMLButtonElement>('#production-history button')?.click()
    await vi.waitFor(() =>
      expect(document.querySelector<HTMLTextAreaElement>('#production-prompt')?.value).toBe(
        'Original saved task'
      )
    )
    expect(mocks.content).toHaveBeenCalledWith('production.get', { id })
  })
})
