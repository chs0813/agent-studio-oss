import { element, content, bindAction, runAction, option } from './panel-bridge.js'
import { bindProfileOnboarding } from './profile-onboarding.js'

let nextOffset = null
let readerSequence = 0
let catalogueSequence = 0
let loadedFile = null
function clearEditor() {
  loadedFile = null
  element('profile-content').value = ''
  element('profile-content').disabled = true
  element('profile-save').disabled = true
}
async function readFile() {
  const sequence = ++readerSequence
  const name = element('profile-list').value
  const filename = element('profile-file').value
  clearEditor()
  if (!name || !filename) {
    return
  }
  let result
  try {
    result = await content('profiles.readFile', { name, filename })
  } catch (error) {
    if (sequence !== readerSequence) {
      return
    }
    throw error
  }
  if (
    sequence !== readerSequence ||
    name !== element('profile-list').value ||
    filename !== element('profile-file').value
  ) {
    return
  }
  element('profile-content').value = result.content
  loadedFile = { name, filename }
  element('profile-content').disabled = false
  element('profile-save').disabled = false
}
async function files() {
  const sequence = ++readerSequence
  const name = element('profile-list').value
  clearEditor()
  element('profile-file').replaceChildren()
  element('profile-file').disabled = true
  if (!name) {
    return
  }
  let result
  try {
    result = await content('profiles.files', { name })
  } catch (error) {
    if (sequence !== readerSequence) {
      return
    }
    throw error
  }
  if (sequence !== readerSequence || name !== element('profile-list').value) {
    return
  }
  for (const file of result.files) {
    element('profile-file').append(option(file.filename, file.filename))
  }
  element('profile-file').disabled = false
  await readFile()
}
export async function refreshProfiles(offset = 0, selectName) {
  const sequence = ++catalogueSequence
  const list = element('profile-list')
  let result
  try {
    result = await content('profiles.list', { offset })
  } catch (error) {
    if (sequence !== catalogueSequence) {
      return
    }
    throw error
  }
  if (sequence !== catalogueSequence) {
    return
  }
  const current = selectName || list.value
  if (!offset) {
    list.replaceChildren()
  }
  for (const profile of result.items) {
    if (![...list.options].some((item) => item.value === profile.name)) {
      list.append(option(profile.name, profile.name))
    }
  }
  if (selectName && ![...list.options].some((item) => item.value === selectName)) {
    list.append(option(selectName, selectName))
  }
  if ([...list.options].some((item) => item.value === current)) {
    list.value = current
  }
  nextOffset = result.nextOffset
  element('profile-more').hidden = nextOffset === null
  element('profile-selection').textContent = `内容任务当前画像：${result.selected || '未选择'}`
  await files()
}
bindAction('profile-refresh', 'profile-status', () => refreshProfiles())
bindProfileOnboarding(refreshProfiles)
bindAction('profile-more', 'profile-status', () => refreshProfiles(nextOffset))
bindAction('profile-create', 'profile-status', async () => {
  const name = element('profile-name').value.trim()
  await content('profiles.create', { name })
  element('profile-name').value = ''
  await refreshProfiles(0, name)
})
bindAction('profile-select', 'profile-status', async () => {
  catalogueSequence += 1
  const name = element('profile-list').value || null
  const result = await content('profiles.select', { name })
  element('profile-selection').textContent = `内容任务当前画像：${result.selected || '未选择'}`
})
bindAction('profile-delete', 'profile-status', async () => {
  await content('profiles.delete', { name: element('profile-list').value })
  await refreshProfiles()
})
bindAction('profile-save', 'profile-status', async () => {
  const name = element('profile-list').value
  const filename = element('profile-file').value
  if (!loadedFile || loadedFile.name !== name || loadedFile.filename !== filename) {
    throw new Error('画像文件尚未读取完成，请等待后保存 · Wait for the selected profile file')
  }
  await content('profiles.writeFile', {
    name,
    filename,
    content: element('profile-content').value
  })
})
element('profile-list').addEventListener('change', () => {
  catalogueSequence += 1
  void runAction('profile-refresh', 'profile-status', files)
})
element('profile-file').addEventListener('change', () => {
  catalogueSequence += 1
  void runAction('profile-refresh', 'profile-status', readFile)
})
clearEditor()
