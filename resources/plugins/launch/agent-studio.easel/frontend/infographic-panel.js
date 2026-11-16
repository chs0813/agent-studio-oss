import { bindAction, call, content, element } from './panel-bridge.js'

let generation = 0
function invalidate() {
  generation += 1
  element('infographic-result').hidden = true
  element('infographic-preview').hidden = true
  element('infographic-preview').removeAttribute('src')
}
function selectMode() {
  const gif = element('infographic-mode').value === 'gif'
  element('infographic-gif-options').hidden = !gif
  element('infographic-static-options').hidden = gif
  const width = element('infographic-width')
  if (['900', '1200'].includes(width.value)) {
    width.value = gif ? '900' : '1200'
  }
}
for (const id of [
  'mode',
  'input',
  'output',
  'title',
  'width',
  'height',
  'svg',
  'chart',
  'style',
  'fps',
  'duration',
  'top-n'
]) {
  element(`infographic-${id}`).addEventListener('input', invalidate)
}
element('infographic-mode').addEventListener('change', selectMode)
selectMode()
bindAction('infographic-render', 'infographic-status', async () => {
  invalidate()
  const current = generation
  const mode = element('infographic-mode').value
  const fields = {
    mode,
    inputPath: element('infographic-input').value.trim(),
    outputPath: element('infographic-output').value.trim(),
    width: Number(element('infographic-width').value)
  }
  const height = element('infographic-height').value.trim()
  if (height) {
    fields.height = Number(height)
  }
  const title = element('infographic-title').value.trim()
  if (title) {
    fields.title = title
  }
  if (mode === 'static') {
    fields.svg = element('infographic-svg').value === 'true'
  } else {
    fields.chart = element('infographic-chart').value
    fields.style = element('infographic-style').value
    fields.fps = Number(element('infographic-fps').value)
    fields.duration = Number(element('infographic-duration').value)
    fields.topN = Number(element('infographic-top-n').value)
  }
  const result = await content('infographic.render', fields)
  if (current !== generation) {
    return
  }
  element('infographic-files').textContent =
    result.files
      .map((file) => `${file.path} · ${file.mediaType} · ${Math.ceil(file.byteLength / 1024)} KB`)
      .join('\n') +
    (result.animation
      ? `\n${result.animation.width}×${result.animation.height} · ${result.animation.frames} 帧 · ${result.animation.durationMs} ms`
      : '')
  element('infographic-result').hidden = false
  const image = result.files.find((file) => file.mediaType === 'image/gif')
  if (image) {
    const preview = await call('images.info', { inputPath: image.path })
    if (current === generation && preview.ok && preview.value.previewDataUrl) {
      element('infographic-preview').src = preview.value.previewDataUrl
      element('infographic-preview').hidden = false
    }
  }
})
