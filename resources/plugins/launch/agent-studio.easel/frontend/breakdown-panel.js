import { bindAction, content, element } from './panel-bridge.js'

let previewSequence = 0
function clearPreview() {
  previewSequence += 1
  element('breakdown-report').textContent = ''
  element('breakdown-report').hidden = true
}
element('breakdown-report-path').addEventListener('input', clearPreview)
bindAction('breakdown-prepare', 'breakdown-status', async () => {
  await content('breakdown.prepare', { input: element('breakdown-input').value.trim() })
  element('breakdown-status').textContent =
    '任务已准备，请在岗位任务入口检查后启动 · Review and start the prepared role task'
})
bindAction('breakdown-read', 'breakdown-status', async () => {
  clearPreview()
  const sequence = previewSequence
  const result = await content('outputs.preview', {
    path: element('breakdown-report-path').value.trim()
  })
  if (sequence !== previewSequence) {
    return
  }
  if (result.isBinary || result.isImage || !result.content.trim()) {
    throw new Error('请选择非空的正文报告 · Select a nonempty text report')
  }
  element('breakdown-report').textContent = result.content
  element('breakdown-report').hidden = false
})
bindAction('breakdown-save', 'breakdown-status', async () => {
  const sequence = ++previewSequence
  const result = await content('breakdown.saveIdea', {
    input: element('breakdown-input').value.trim(),
    reportPath: element('breakdown-report-path').value.trim()
  })
  if (sequence !== previewSequence) {
    return
  }
  element('breakdown-report').textContent = result.entry.note
  element('breakdown-report').hidden = false
  element('breakdown-status').textContent = '已存入选题库 · Saved to ideas'
})
bindAction('breakdown-clear', 'breakdown-status', () => {
  element('breakdown-input').value = ''
  element('breakdown-report-path').value = ''
  clearPreview()
  element('breakdown-status').textContent = '已清空输入与预览 · Cleared input and preview'
})
