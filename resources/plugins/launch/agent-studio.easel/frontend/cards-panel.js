import { bindAction, call, content, element } from './panel-bridge.js'

let generation = 0
function invalidate() {
  generation += 1
  for (const name of ['report', 'files', 'preview']) {
    element(`cards-${name}`).hidden = true
  }
  element('cards-preview').removeAttribute('src')
}
for (const name of ['input', 'output', 'variant', 'style', 'scale', 'size', 'audit-input']) {
  element(`cards-${name}`).addEventListener('input', invalidate)
}
element('cards-variant').addEventListener('change', () => {
  element('cards-size-row').hidden = element('cards-variant').value !== 'comparison'
})
async function run(request) {
  invalidate()
  const current = generation
  const result = await content('cards.run', request)
  if (current !== generation) {
    return
  }
  element('cards-report').textContent = JSON.stringify(result.audits, null, 2)
  element('cards-report').hidden = false
  if (result.status === 'rejected') {
    throw new Error(
      '审计未通过，请按报告修改 HTML 后重渲 · Audit rejected; revise HTML and render again'
    )
  }
  element('cards-files').textContent = result.artifacts
    .map((file) => `${file.path} · ${file.mediaType} · ${Math.ceil(file.bytes / 1024)} KB`)
    .join('\n')
  element('cards-files').hidden = !result.artifacts.length
  const image = result.artifacts.find((file) => file.mediaType === 'image/png')
  if (image) {
    const preview = await call('images.info', { inputPath: image.path })
    if (current === generation && preview.ok && preview.value.previewDataUrl) {
      element('cards-preview').src = preview.value.previewDataUrl
      element('cards-preview').hidden = false
    }
  }
}
bindAction('cards-render', 'cards-status', () =>
  run({
    mode: 'render',
    variant: element('cards-variant').value,
    ...(element('cards-variant').value === 'comparison'
      ? { size: element('cards-size').value }
      : {}),
    style: element('cards-style').value,
    inputPath: element('cards-input').value.trim(),
    outputDirectory: element('cards-output').value.trim(),
    scale: Number(element('cards-scale').value)
  })
)
bindAction('cards-audit', 'cards-status', () =>
  run({
    mode: 'audit',
    inputPaths: element('cards-audit-input')
      .value.split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
  })
)
