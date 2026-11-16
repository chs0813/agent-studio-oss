// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const calls = vi.hoisted(() => ({ call: vi.fn() }))
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    element: (id: string) => document.getElementById(id),
    call: calls.call
  })
)
afterEach(() => {
  document.body.replaceChildren()
  calls.call.mockReset()
})

describe('original material intake workshop', () => {
  it('submits only real workspace source paths without unrelated draft/card fields', async () => {
    const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
    document.body.innerHTML = readFileSync(join(root, 'workshop-panel.html'), 'utf8')
    const mode = document.getElementById('xh-mode')
    const sources = document.getElementById('xh-material-paths')
    if (!(mode instanceof HTMLSelectElement && sources instanceof HTMLTextAreaElement)) {
      throw new Error('Intake fields missing')
    }
    mode.value = 'materials'
    sources.value = 'inputs/photo.png\ninputs/clip.mp4\ninputs/voice.wav\ninputs/source.md'
    const { xhsNoteRequest } = await import(join(root, 'xhs-note-request.js'))
    expect(xhsNoteRequest()).toEqual({
      operation: 'xhs.run',
      mode: 'materials',
      framesPerVideo: 6,
      materialPaths: ['inputs/photo.png', 'inputs/clip.mp4', 'inputs/voice.wav', 'inputs/source.md']
    })
    const frames = document.getElementById('xh-frames')
    if (!(frames instanceof HTMLInputElement)) {
      throw new Error('Sampling field missing')
    }
    frames.value = '12'
    expect(xhsNoteRequest().framesPerVideo).toBe(12)
    frames.value = '0'
    expect(xhsNoteRequest().framesPerVideo).toBe(0)
    frames.value = '301'
    expect(() => xhsNoteRequest()).toThrow()
    frames.value = '6'
    sources.value = '../outside.png'
    expect(() => xhsNoteRequest()).toThrow()
    sources.value = ''
    expect(() => xhsNoteRequest()).toThrow()
  })

  it('shows incomplete analysis and partial failures safely without eager frame thumbnail calls', async () => {
    const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
    document.body.innerHTML = readFileSync(join(root, 'workshop-panel.html'), 'utf8')
    const { showProductionResult } = await import(join(root, 'production-results.js'))
    await showProductionResult({
      kind: 'material_inventory',
      status: 'partial',
      analysisStatus: 'unverified',
      materials: [
        {
          id: 'm001',
          kind: 'unknown',
          path: 'inputs/source.bin',
          error: '<img src=x onerror=alert(1)>'
        }
      ],
      artifacts: [
        { path: 'outputs/intake/frames/m001/frame.jpg', bytes: 100, mediaType: 'image/jpeg' }
      ],
      recordPath: `outputs/production-records/${'a'.repeat(32)}.json`
    })
    const result = document.getElementById('production-result')
    expect(result?.textContent).toContain('素材清点部分完成')
    expect(result?.textContent).toContain('内容分析未完成')
    expect(result?.querySelector('img')).toBeNull()
    expect(calls.call).not.toHaveBeenCalled()
    expect(result?.textContent).toContain('打开产物')
    await showProductionResult({
      kind: 'material_inventory',
      status: 'prepared',
      analysisStatus: 'unverified',
      framesPerVideo: 0,
      materials: [],
      artifacts: []
    })
    expect(result?.textContent).toContain('未抽帧')
  })
})
