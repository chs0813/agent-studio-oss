import { element, content, call, bindAction, runAction } from './panel-bridge.js'
import { getEaselOutputViewerFormat } from '../../../../../src/shared/media/easel-output-viewer.ts'

let selected = new Set()
let nextOffset = null
export async function showProject(project) {
  const cover = element('asset-project-cover')
  cover.hidden = true
  cover.removeAttribute('src')
  if (!project) {
    return
  }
  const header = [
    project.title && `项目：${project.title}`,
    project.summary,
    project.platform && `平台：${project.platform}`,
    project.kind && `类型：${project.kind}`,
    project.status && `状态：${project.status}`,
    project.tags?.length && `标签：${project.tags.join('、')}`,
    project.cover && `封面：${project.cover}`,
    project.deliverablePaths?.length && `成品：${project.deliverablePaths.join('、')}`
  ].filter(Boolean)
  element('asset-detail').textContent += `\n\n${header.join('\n')}`
  if (/\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(project.cover ?? '')) {
    const preview = await call('images.info', { inputPath: project.cover })
    if (!preview.ok) {
      throw new Error(preview.error)
    }
    if (preview.value.previewDataUrl) {
      cover.src = preview.value.previewDataUrl
      cover.hidden = false
    }
  }
}
async function preview(entry) {
  element('output-viewer').hidden = true
  const image = element('asset-preview')
  image.hidden = true
  const cover = element('asset-project-cover')
  cover.hidden = true
  cover.removeAttribute('src')
  element('asset-detail').textContent = `${entry.name}\n${entry.path}\n${entry.sha256}`
  try {
    const result = await content('assets.project', { id: entry.id })
    await showProject(result.project)
  } catch (error) {
    element('asset-detail').textContent += `\n项目详情不可用：${error.message}`
  }
  const format = getEaselOutputViewerFormat(entry.path)
  if (format === 'audio' || format === 'video' || format === 'pdf' || format === 'text') {
    await content('outputs.viewer', { path: entry.path })
  } else if (entry.kind === 'text') {
    const result = await content('assets.readText', { id: entry.id })
    element('asset-detail').textContent += `\n\n${result.content}`
  } else if (entry.kind === 'image') {
    const result = await call('images.info', { inputPath: entry.path })
    if (!result.ok) {
      throw new Error(result.error)
    }
    if (result.value.previewDataUrl) {
      image.src = result.value.previewDataUrl
      image.hidden = false
    }
  }
}
function row(entry) {
  const container = document.createElement('div')
  container.className = 'asset-row'
  const label = document.createElement('label')
  label.className = 'check'
  const check = document.createElement('input')
  check.type = 'checkbox'
  check.checked = selected.has(entry.id)
  check.disabled = entry.archived
  check.addEventListener(
    'change',
    () =>
      void runAction('asset-refresh', 'asset-status', async () => {
        const ids = new Set(selected)
        if (check.checked) {
          ids.add(entry.id)
        } else {
          ids.delete(entry.id)
        }
        try {
          await content('assets.select', { ids: [...ids] })
          selected = ids
        } catch (error) {
          check.checked = selected.has(entry.id)
          throw error
        }
      })
  )
  label.append(check, document.createTextNode(entry.name))
  const details = document.createElement('p')
  details.textContent = `${entry.kind} · ${Math.ceil(entry.byteLength / 1024)} KB · ${entry.path}`
  const actions = document.createElement('div')
  actions.className = 'actions'
  for (const [title, handler] of [
    ['查看', () => preview(entry)],
    [
      entry.archived ? '恢复' : '归档',
      async () => {
        await content('assets.archive', { id: entry.id, archived: !entry.archived })
        await refreshAssets()
      }
    ]
  ]) {
    const button = document.createElement('button')
    button.textContent = title
    button.addEventListener('click', () => void runAction('asset-refresh', 'asset-status', handler))
    actions.append(button)
  }
  container.append(label, details, actions)
  return container
}
export async function refreshAssets(offset = 0) {
  const result = await content('assets.list', {
    archived: element('asset-archived').checked,
    offset
  })
  selected = new Set(result.selected)
  const list = element('asset-list')
  if (!offset) {
    list.replaceChildren()
  }
  for (const entry of result.items) {
    list.append(row(entry))
  }
  nextOffset = result.nextOffset
  element('asset-more').hidden = nextOffset === null
}
async function imported(result) {
  await refreshAssets()
  element('asset-detail').textContent = `已导入 ${result.items.length} 个素材${
    result.failures?.length
      ? `\n${result.failures.map((item) => `${item.name}：${item.reason}`).join('\n')}`
      : ''
  }`
}
bindAction('asset-refresh', 'asset-status', () => refreshAssets())
bindAction('asset-more', 'asset-status', () => refreshAssets(nextOffset))
bindAction('asset-import', 'asset-status', async () => {
  const paths = element('asset-paths')
    .value.split('\n')
    .map((value) => value.trim())
    .filter(Boolean)
  await imported(await content('assets.import', { paths }))
})
bindAction('asset-pick', 'asset-status', async () => {
  const result = await call('content.importFiles', {})
  if (!result.ok) {
    throw new Error(result.error)
  }
  await imported(result.value.value)
})
element('asset-archived').addEventListener(
  'change',
  () => void runAction('asset-refresh', 'asset-status', () => refreshAssets())
)
