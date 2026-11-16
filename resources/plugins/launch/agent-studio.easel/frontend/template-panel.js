import { element, content, bindAction, runAction, option } from './panel-bridge.js'

let editingName = null
let nextOffset = null
async function loadTemplate() {
  const name = element('template-list').value
  if (!name) {
    return
  }
  const result = await content('templates.get', { name })
  element('template-list').selectedOptions[0].textContent =
    `${name} · ${result.entry.usage_count} 次`
  editingName = name
  element('template-name').value = name
  element('template-name').readOnly = true
  element('template-category').value = result.entry.category
  element('template-description').value = result.entry.description
  element('template-content').value = result.content
}
export async function refreshTemplates(offset = 0, selectName) {
  const list = element('template-list')
  const current = selectName || list.value
  const result = await content('templates.list', { offset })
  if (!offset) {
    list.replaceChildren()
  }
  for (const entry of result.items) {
    if (![...list.options].some((item) => item.value === entry.name)) {
      list.append(option(entry.name, `${entry.name} · ${entry.usage_count} 次`))
    }
  }
  if (selectName && ![...list.options].some((item) => item.value === selectName)) {
    list.append(option(selectName, selectName))
  }
  if ([...list.options].some((item) => item.value === current)) {
    list.value = current
  }
  nextOffset = result.nextOffset
  element('template-more').hidden = nextOffset === null
  await loadTemplate()
}
bindAction('template-refresh', 'template-status', () => refreshTemplates())
bindAction('template-more', 'template-status', () => refreshTemplates(nextOffset))
bindAction('template-new', 'template-status', async () => {
  editingName = null
  element('template-name').readOnly = false
  for (const id of ['name', 'description', 'content']) {
    element(`template-${id}`).value = ''
  }
  element('template-category').value = 'general'
  element('template-warning').textContent = ''
  element('template-result').textContent = ''
})
bindAction('template-save', 'template-status', async () => {
  const name = element('template-name').value.trim()
  await content(editingName ? 'templates.edit' : 'templates.save', {
    name,
    category: element('template-category').value,
    description: element('template-description').value,
    content: element('template-content').value
  })
  await refreshTemplates(0, name)
})
bindAction('template-delete', 'template-status', async () => {
  await content('templates.delete', { name: editingName || element('template-name').value.trim() })
  editingName = null
  element('template-name').readOnly = false
  for (const id of ['name', 'description', 'content']) {
    element(`template-${id}`).value = ''
  }
  await refreshTemplates()
})
bindAction('template-use', 'template-status', async () => {
  const outputPath = element('template-output').value.trim()
  const result = await content('templates.use', {
    name: editingName || element('template-name').value.trim(),
    values: JSON.parse(element('template-values').value),
    ...(outputPath ? { outputPath } : {})
  })
  element('template-warning').textContent = result.warning
  element('template-result').textContent =
    `${result.content}${result.output ? `\n\n已保存：${result.output.path}` : ''}`
  const entry = [...element('template-list').options].find(
    (item) => item.value === result.entry.name
  )
  if (entry) {
    entry.textContent = `${result.entry.name} · ${result.entry.usage_count} 次`
  }
})
element('template-list').addEventListener(
  'change',
  () => void runAction('template-refresh', 'template-status', loadTemplate)
)
