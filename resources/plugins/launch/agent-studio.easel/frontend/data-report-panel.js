import { bindAction, call, content, element } from './panel-bridge.js'

let generation = 0
function invalidate() {
  generation += 1
  element('data-report-result').hidden = true
  element('data-report-preview').hidden = true
  element('data-report-preview').removeAttribute('src')
}
element('data-report-input').addEventListener('input', () => {
  invalidate()
  element('data-report-overview').hidden = true
})
for (const field of ['output', 'title', 'png', 'kpi', 'color', 'insights']) {
  element(`data-report-${field}`).addEventListener('input', invalidate)
}
function lines(field) {
  return element(`data-report-${field}`)
    .value.split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}
async function run(mode) {
  invalidate()
  const current = generation
  const request = { mode, inputPath: element('data-report-input').value.trim() }
  if (mode === 'report') {
    Object.assign(request, {
      outputPath: element('data-report-output').value.trim(),
      title: element('data-report-title').value.trim() || '数据报告',
      png: element('data-report-png').value === 'true'
    })
    for (const field of ['kpi', 'insights']) {
      const values = lines(field)
      if (values.length) {
        request[field] = values
      }
    }
    const color = element('data-report-color').value.trim()
    if (color) {
      request.mainColor = color
    }
  }
  const result = await content('data-report.run', request)
  if (current !== generation) {
    return
  }
  element('data-report-overview').textContent = JSON.stringify(result.overview, null, 2)
  element('data-report-overview').hidden = false
  if (!result.files.length) {
    return
  }
  element('data-report-files').textContent = result.files
    .map((file) => `${file.path} · ${file.mediaType} · ${Math.ceil(file.byteLength / 1024)} KB`)
    .join('\n')
  element('data-report-result').hidden = false
  const image = result.files.find((file) => file.mediaType === 'image/png')
  if (image) {
    const preview = await call('images.info', { inputPath: image.path })
    if (current === generation && preview.ok && preview.value.previewDataUrl) {
      element('data-report-preview').src = preview.value.previewDataUrl
      element('data-report-preview').hidden = false
    }
  }
}
bindAction('data-report-analyze', 'data-report-status', () => run('analyze'))
bindAction('data-report-render', 'data-report-status', () => run('report'))
