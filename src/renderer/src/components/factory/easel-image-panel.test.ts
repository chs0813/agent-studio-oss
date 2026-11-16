// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { call } from '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js'
import { easelImageTimeoutMs } from '../../../../shared/media/easel-image-timeouts'
import { imageEditingRequest } from '../../../../../resources/plugins/launch/agent-studio.easel/frontend/image-editing-request.js'

vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    call: vi.fn()
  })
)

const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
const image = {
  path: 'out/result.png',
  width: 24,
  height: 12,
  format: 'PNG',
  byteLength: 100,
  previewDataUrl: 'data:image/jpeg;base64,AAAA'
}

beforeEach(async () => {
  vi.resetModules()
  vi.mocked(call).mockReset().mockResolvedValue({ ok: true, value: image })
  const template = readFileSync(join(root, 'workshop-panel.html'), 'utf8')
  const fields = readFileSync(join(root, 'image-editing-fields.html'), 'utf8')
  document.body.innerHTML = template.replace('<!-- IMAGE_EDITING_FIELDS -->', fields)
  await import('../../../../../resources/plugins/launch/agent-studio.easel/frontend/image-panel.js')
})

function field(id: string, value: string) {
  const element = document.getElementById(id)
  if (
    !(
      element instanceof HTMLInputElement ||
      element instanceof HTMLSelectElement ||
      element instanceof HTMLTextAreaElement
    )
  ) {
    throw new Error(`Missing image field ${id}`)
  }
  element.value = value
  element.dispatchEvent(new Event('input', { bubbles: true }))
}
function button(id: string) {
  const element = document.getElementById(id)
  if (!(element instanceof HTMLButtonElement)) {
    throw new Error('Missing image button')
  }
  return element
}
async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

it.each([
  ['resize', { width: '24' }],
  ['crop', { cropBox: '0,0,24,12' }],
  ['pad', { padRatio: '1:1' }],
  ['convert', { format: 'png' }],
  ['compress', { outputPath: 'out/result.jpg', maxKb: '20' }],
  ['watermark', { text: 'Studio' }],
  ['round', { radiusPercent: '10' }],
  ['collage', { additionalInputs: 'second.png\nthird.png', mode: 'grid', grid: '2x2' }],
  ['photo-collage', { additionalInputs: 'second.png\nthird.png', photoLayout: '3' }],
  ['photo-text', { photoText: '照片上的文字', photoTextFit: '3:4' }],
  ['thumbnail', { size: '24' }]
])('builds the original %s request from its fields', (operation, fields) => {
  const result = imageEditingRequest({
    operation,
    inputPath: 'input.png',
    outputPath: 'out/result.png',
    ...fields
  })
  expect(result.success).toBe(true)
  if (result.success) {
    expect(result.data.operation).toBe(operation)
  }
})

it('submits photo text with a disabled backdrop and retains empty fit without sending quality', async () => {
  field('image-operation', 'photo-text')
  field('input', 'photo.png')
  field('output', 'outputs/card.png')
  field('image-photo-text', '真实材料\n清楚表达')
  field('image-photo-text-background', '')
  field('image-photo-text-fit', '')
  document.getElementById('resize')?.click()
  await vi.waitFor(() =>
    expect(call).toHaveBeenCalledWith(
      'images.process',
      expect.objectContaining({
        operation: 'photo-text',
        inputPath: 'photo.png',
        outputPath: 'outputs/card.png',
        text: '真实材料\n清楚表达',
        fit: '',
        background: '',
        position: 'bottom'
      })
    )
  )
  expect(vi.mocked(call).mock.calls[0]?.[1]).not.toHaveProperty('quality')
  expect(easelImageTimeoutMs({ operation: 'photo-text' })).toBe(180_000)
})

it('validates photo counts and sends original defaults from the workshop', async () => {
  field('input', 'one.png')
  field('output', 'out/photos.png')
  field('image-operation', 'photo-collage')
  field('image-photo-layout', '3')
  field('image-photo-inputs', 'two.png')
  expect(button('resize').disabled).toBe(true)
  expect(call).not.toHaveBeenCalled()
  field('image-photo-inputs', 'two.png\nthree.png')
  expect(button('resize').disabled).toBe(false)
  field('image-quality', '10')
  button('resize').click()
  await flush()
  expect(call).toHaveBeenCalledWith(
    'images.process',
    expect.objectContaining({
      operation: 'photo-collage',
      inputPaths: ['one.png', 'two.png', 'three.png'],
      layout: '3',
      width: 900,
      height: 1200,
      gap: 12
    })
  )
  expect(easelImageTimeoutMs({ operation: 'photo-collage' })).toBe(180_000)
})

it('calls the actual public method and shows returned image metadata', async () => {
  field('input', 'input.png')
  field('output', 'out/result.png')
  field('image-operation', 'thumbnail')
  field('image-thumbnail-size', '24')
  button('resize').click()
  await flush()
  expect(call).toHaveBeenCalledWith(
    'images.process',
    expect.objectContaining({
      operation: 'thumbnail',
      inputPath: 'input.png',
      outputPath: 'out/result.png',
      size: 24
    })
  )
  expect(document.getElementById('status')?.textContent).toContain('out/result.png')
  expect(document.getElementById('preview')?.hasAttribute('hidden')).toBe(false)
})

it('rejects invalid input without a host call', async () => {
  field('input', 'input.png')
  field('output', 'out/result.png')
  field('image-operation', 'crop')
  field('image-crop-box', '20,0,10,12')
  expect(button('resize').disabled).toBe(true)
  button('resize').click()
  await flush()
  expect(call).not.toHaveBeenCalled()
})

it('inspects the original image without requiring output fields', async () => {
  field('input', 'input.png')
  button('info').click()
  await flush()
  expect(call).toHaveBeenCalledWith('images.process', { operation: 'info', inputPath: 'input.png' })
})

it('uses all collage sources and hides irrelevant controls', async () => {
  field('input', 'one.png')
  field('output', 'out/result.png')
  field('image-operation', 'collage')
  field('image-collage-inputs', 'two.png\nthree.png')
  field('image-collage-mode', 'grid')
  field('image-collage-grid', '2x2')
  button('resize').click()
  await flush()
  expect(call).toHaveBeenCalledWith(
    'images.process',
    expect.objectContaining({
      operation: 'collage',
      inputPaths: ['one.png', 'two.png', 'three.png'],
      grid: '2x2'
    })
  )
  expect(document.getElementById('width')?.parentElement?.hidden).toBe(true)
})

it('restores controls and reports a rejected host call', async () => {
  vi.mocked(call).mockRejectedValueOnce(null)
  field('input', 'input.png')
  field('output', 'out/result.png')
  field('width', '24')
  button('resize').click()
  await flush()
  expect(document.getElementById('status')?.getAttribute('role')).toBe('alert')
  expect(document.getElementById('status')?.textContent).toContain('图片处理失败')
  expect(button('resize').disabled).toBe(false)
})

it('does not show a stale response after fields change', async () => {
  let finish: ((value: unknown) => void) | undefined
  vi.mocked(call).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve
    })
  )
  field('input', 'input.png')
  field('output', 'out/result.png')
  field('width', '24')
  button('resize').click()
  field('input', 'another.png')
  finish?.({ ok: true, value: image })
  await flush()
  expect(document.getElementById('preview')?.hasAttribute('hidden')).toBe(true)
  expect(document.getElementById('status')?.textContent).not.toContain('out/result.png')
})

it.each(['overlay', 'top-bar', 'bottom-bar'])(
  'submits %s memes with font options through images.process',
  async (layout) => {
    field('input', 'input.png')
    field('output', 'out/result.png')
    field('image-operation', 'meme')
    field('image-meme-layout', layout)
    field('image-meme-top', '中文标题')
    field('image-meme-stroke', '0')
    button('resize').click()
    await flush()
    expect(call).toHaveBeenCalledWith(
      'images.process',
      expect.objectContaining({
        operation: 'meme',
        layout,
        top: '中文标题',
        stroke: 0,
        barColor: 'white',
        textColor: 'black'
      })
    )
    expect(document.getElementById('status')?.textContent).toContain('out/result.png')
  }
)
