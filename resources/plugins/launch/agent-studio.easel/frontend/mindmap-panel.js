import { bindAction, call, content, element } from './panel-bridge.js'

let generation = 0
function invalidate() {
  generation += 1
  element('mindmap-result').hidden = true
  element('mindmap-preview').hidden = true
  element('mindmap-preview').removeAttribute('src')
}
for (const id of [
  'mindmap-input',
  'mindmap-output',
  'mindmap-title',
  'mindmap-background',
  'mindmap-png'
]) {
  element(id).addEventListener('input', invalidate)
}
bindAction('mindmap-render', 'mindmap-status', async () => {
  invalidate()
  const current = generation
  const result = await content('mindmap.render', {
    inputPath: element('mindmap-input').value.trim(),
    outputPath: element('mindmap-output').value.trim(),
    title: element('mindmap-title').value.trim(),
    background: element('mindmap-background').value.trim(),
    png: element('mindmap-png').value === 'true'
  })
  if (current !== generation) {
    return
  }
  element('mindmap-files').textContent = result.files
    .map((file) => `${file.path} · ${file.mediaType} · ${Math.ceil(file.byteLength / 1024)} KB`)
    .join('\n')
  element('mindmap-result').hidden = false
  const image = result.files.find((file) => file.mediaType === 'image/png')
  if (image) {
    const preview = await call('images.info', { inputPath: image.path })
    if (current === generation && preview.ok && preview.value.previewDataUrl) {
      element('mindmap-preview').src = preview.value.previewDataUrl
      element('mindmap-preview').hidden = false
    }
  }
})
