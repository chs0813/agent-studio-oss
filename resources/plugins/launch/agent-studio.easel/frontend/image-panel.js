import { call } from './panel-bridge.js'
import { imageEditingRequest } from './image-editing-request.js'

const panel = document.getElementById('images-panel')
const buttons = ['info', 'resize'].map((id) => document.getElementById(id))
const operationStatus = document.getElementById('status')
const preview = document.getElementById('preview')
const value = (id) => document.getElementById(id).value
let generation = 0
let busy = false

function request() {
  const operation = value('image-operation')
  return imageEditingRequest({
    operation,
    photoText: value('image-photo-text'),
    photoTextPosition: value('image-photo-text-position'),
    photoTextSize: value('image-photo-text-size'),
    photoTextPadding: value('image-photo-text-padding'),
    photoTextColor: value('image-photo-text-color'),
    photoTextBackground: value('image-photo-text-background'),
    photoTextFit: value('image-photo-text-fit'),
    photoTextFontPath: value('image-photo-text-font'),
    inputPath: value('input'),
    outputPath: value('output'),
    width: value(operation === 'photo-collage' ? 'image-photo-width' : 'width'),
    height: value(operation === 'photo-collage' ? 'image-photo-height' : 'height'),
    keepRatio: document.getElementById('ratio').checked,
    percent: value('image-percent'),
    quality: value('image-quality'),
    memeLayout: value('image-meme-layout'),
    memeTop: value('image-meme-top'),
    memeBottom: value('image-meme-bottom'),
    memeCaption: value('image-meme-caption'),
    memeStroke: value('image-meme-stroke'),
    memeBarColor: value('image-meme-bar-color'),
    memeTextColor: value('image-meme-text-color'),
    memeFontPath: value('image-meme-font'),
    memeNoUpper: document.getElementById('image-meme-no-upper').checked,
    cropBox: value('image-crop-box'),
    padRatio: value('image-pad-ratio'),
    format: value('image-format'),
    maxKb: value('image-max-kb'),
    text: value('image-watermark-text'),
    imagePath: value('image-watermark-image'),
    fontPath: value('image-watermark-font'),
    position: value('image-watermark-position'),
    opacity: value('image-watermark-opacity'),
    margin: value('image-watermark-margin'),
    scale: value('image-watermark-scale'),
    color: value('image-watermark-color'),
    size: value(operation === 'watermark' ? 'image-watermark-size' : 'image-thumbnail-size'),
    radius: value('image-radius'),
    radiusPercent: value('image-radius-percent'),
    additionalInputs: value(
      operation === 'photo-collage' ? 'image-photo-inputs' : 'image-collage-inputs'
    ),
    photoLayout: value('image-photo-layout'),
    mode: value('image-collage-mode'),
    grid: value('image-collage-grid'),
    gap: value(operation === 'photo-collage' ? 'image-photo-gap' : 'image-collage-gap'),
    cellWidth: value('image-cell-width'),
    cellHeight: value('image-cell-height'),
    background: value(
      operation === 'photo-collage'
        ? 'image-photo-background'
        : operation === 'collage'
          ? 'image-collage-background'
          : 'image-pad-background'
    )
  })
}

function refresh() {
  const operation = value('image-operation')
  for (const group of panel.querySelectorAll('[data-image-operations]')) {
    group.hidden = !group.dataset.imageOperations.split(' ').includes(operation)
  }
  const prepared = request()
  document.getElementById('resize').disabled = busy || !prepared.success
  document.getElementById('info').disabled = busy || !value('input').trim()
  document.getElementById('image-validation').textContent = prepared.success
    ? ''
    : '请补齐图片路径、新文件路径，并按当前操作的说明填写有效参数。'
}

function invalidate() {
  generation += 1
  preview.hidden = true
  preview.removeAttribute('src')
  operationStatus.textContent = ''
  refresh()
}

async function execute(inspect) {
  if (busy) {
    return
  }
  const prepared = inspect
    ? { success: true, data: { operation: 'info', inputPath: value('input').trim() } }
    : request()
  if (!prepared.success) {
    refresh()
    return
  }
  const current = generation
  busy = true
  refresh()
  operationStatus.setAttribute('role', 'status')
  operationStatus.textContent = '处理中… Processing…'
  preview.hidden = true
  try {
    const result = await call('images.process', prepared.data)
    if (current !== generation) {
      return
    }
    if (!result.ok) {
      throw new Error(result.error || '图片处理失败 · Image processing failed')
    }
    const image = result.value
    operationStatus.textContent = `${image.path}\n${image.width} × ${image.height} · ${image.format} · ${Math.ceil(image.byteLength / 1024)} KB`
    if (image.previewDataUrl) {
      preview.src = image.previewDataUrl
      preview.hidden = false
    }
  } catch (error) {
    if (current === generation) {
      operationStatus.setAttribute('role', 'alert')
      operationStatus.textContent = error instanceof Error ? error.message : '图片处理失败'
    }
  } finally {
    busy = false
    refresh()
  }
}

panel.addEventListener('input', invalidate)
panel.addEventListener('change', invalidate)
buttons.forEach((button) =>
  button.addEventListener('click', () => void execute(button.id === 'info'))
)
refresh()
