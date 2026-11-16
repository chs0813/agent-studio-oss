import { bindAction, call, element } from './panel-bridge.js'

let generation = 0
function invalidate() {
  generation += 1
  element('enhance-result').hidden = true
  element('enhance-preview').hidden = true
  element('enhance-preview').removeAttribute('src')
}
for (const field of [
  'input',
  'output',
  'scale',
  'auto',
  'denoise',
  'autocontrast',
  'sharpen',
  'contrast',
  'saturation'
]) {
  element(`enhance-${field}`).addEventListener('input', invalidate)
}
bindAction('enhance-render', 'enhance-status', async () => {
  invalidate()
  const current = generation
  const request = {
    inputPath: element('enhance-input').value.trim(),
    outputPath: element('enhance-output').value.trim(),
    scale: Number(element('enhance-scale').value),
    auto: element('enhance-auto').value === 'true',
    denoise: element('enhance-denoise').value === 'true',
    autocontrast: element('enhance-autocontrast').value === 'true'
  }
  for (const field of ['sharpen', 'contrast', 'saturation']) {
    const value = element(`enhance-${field}`).value
    if (value) {
      request[field] = Number(value)
    }
  }
  const response = await call('images.enhance', request)
  if (!response.ok) {
    throw new Error(response.error || 'Image enhancement failed')
  }
  if (current !== generation) {
    return
  }
  const result = response.value
  element('enhance-report').textContent = result.enhancement.report
  element('enhance-diagnostics').textContent = result.enhancement.diagnostics
  element('enhance-files').textContent =
    `${result.path} · ${result.mediaType} · ${result.width}×${result.height} · ${Math.ceil(result.byteLength / 1024)} KB`
  element('enhance-result').hidden = false
  if (result.previewDataUrl) {
    element('enhance-preview').src = result.previewDataUrl
    element('enhance-preview').hidden = false
  }
})
