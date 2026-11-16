import { bindAction, content, element } from './panel-bridge.js'

let generation = 0
function invalidate() {
  generation += 1
  element('chart-result').hidden = true
  element('chart-preview').hidden = true
  element('chart-preview').removeAttribute('src')
}
for (const field of ['input', 'output']) {
  element(`chart-${field}`).addEventListener('input', invalidate)
}
bindAction('chart-render', 'chart-status', async () => {
  invalidate()
  const current = generation
  const inputPath = element('chart-input').value.trim()
  const outputPath = element('chart-output').value.trim()
  if (!inputPath || !outputPath) {
    throw new Error('请填写 JSON 和 PNG 路径 · Enter JSON and PNG paths')
  }
  const result = await content('charts.render', { inputPath, outputPath })
  if (current !== generation) {
    return
  }
  element('chart-details').textContent = `${result.chartType} · ${result.width} × ${result.height}`
  element('chart-files').textContent = result.files
    .map((file) => `${file.path} · ${file.mediaType} · ${file.byteLength} bytes · ${file.sha256}`)
    .join('\n')
  element('chart-result').hidden = false
  if (result.previewDataUrl) {
    element('chart-preview').src = result.previewDataUrl
    element('chart-preview').hidden = false
  }
})
