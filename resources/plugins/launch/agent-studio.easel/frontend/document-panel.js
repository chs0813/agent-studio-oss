import { bindAction, call, content, element } from './panel-bridge.js'

let generation = 0
function invalidate() {
  generation += 1
  element('document-result').hidden = true
  element('document-preview').hidden = true
  element('document-preview').removeAttribute('src')
}
for (const id of [
  'document-input',
  'document-output',
  'document-format',
  'document-title',
  'document-width',
  'document-page-width'
]) {
  element(id).addEventListener('input', invalidate)
}
bindAction('document-convert', 'document-status', async () => {
  invalidate()
  const current = generation
  const result = await content('documents.convert', {
    inputPath: element('document-input').value.trim(),
    outputPath: element('document-output').value.trim(),
    format: element('document-format').value,
    title: element('document-title').value.trim(),
    width: Number(element('document-width').value),
    pageWidth: Number(element('document-page-width').value)
  })
  if (current !== generation) {
    return
  }
  element('document-file').textContent =
    `${result.file.path} · ${result.file.mediaType} · ${Math.ceil(result.file.byteLength / 1024)} KB`
  element('document-details').textContent =
    result.format === 'png'
      ? `${result.width} CSS px · ${result.deviceScaleFactor}× pixels`
      : `${result.pageWidth} CSS px · ${result.format === 'pdf' ? 'A4' : 'HTML'}`
  element('document-result').hidden = false
  if (result.format === 'png') {
    const preview = await call('images.info', { inputPath: result.file.path })
    if (current === generation && preview.ok && preview.value.previewDataUrl) {
      element('document-preview').src = preview.value.previewDataUrl
      element('document-preview').hidden = false
    }
  }
})
