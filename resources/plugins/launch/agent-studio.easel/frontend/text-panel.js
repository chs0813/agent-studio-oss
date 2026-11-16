import { bindAction, content, element } from './panel-bridge.js'

let generation = 0
function invalidate() {
  generation += 1
  element('text-result').hidden = true
}
for (const id of ['text-draft', 'text-path', 'text-target', 'text-tolerance', 'text-metric']) {
  element(id).addEventListener('input', invalidate)
}
element('text-input-mode').addEventListener('change', () => {
  const file = element('text-input-mode').value === 'file'
  element('text-draft-field').hidden = file
  element('text-path-field').hidden = !file
  invalidate()
})
async function measure(operation) {
  const current = ++generation
  const input =
    element('text-input-mode').value === 'file'
      ? { path: element('text-path').value.trim() }
      : { text: element('text-draft').value }
  const check = operation === 'text.check'
  if (check && (!element('text-target').value.trim() || !element('text-tolerance').value.trim())) {
    throw new Error('请输入目标和容差 · Enter target and tolerance')
  }
  const result = await content(operation, {
    ...input,
    ...(check
      ? {
          target: Number(element('text-target').value),
          tolerance: Number(element('text-tolerance').value) / 100,
          metric: element('text-metric').value
        }
      : {})
  })
  if (current !== generation) {
    return
  }
  const stats = check ? result.check.stats : result.stats
  element('text-count').textContent = String(stats.social_count)
  element('text-cjk').textContent = String(stats.cjk_chars)
  element('text-words').textContent = String(stats.en_words)
  element('text-numbers').textContent = String(stats.num_groups)
  element('text-punctuation').textContent = String(stats.punct)
  element('text-characters').textContent = String(stats.total_chars)
  element('text-no-space').textContent = String(stats.no_space_chars)
  element('text-lines').textContent = String(result.lines)
  element('text-advice').textContent = check ? result.check.advice : ''
  element('text-result').hidden = false
}
bindAction('text-measure', 'text-status', () => measure('text.count'))
bindAction('text-validate', 'text-status', () => measure('text.check'))
