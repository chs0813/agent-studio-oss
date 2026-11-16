import { getEaselOutputViewerFormat } from '../../../../../src/shared/media/easel-output-viewer.ts'
import { element, content, bindAction, runAction } from './panel-bridge.js'
import { showProject } from './asset-panel.js'
import { isProtectedEaselOutputPath } from '../../../../../src/shared/media/easel-output-delete.ts'

let currentPath = 'outputs'
let currentProject = null
let currentFilePath = null
let reading = false
let currentOwner = null
let pendingDelete = null

function cancelDelete() {
  pendingDelete = null
  element('output-delete-confirmation').hidden = true
  element('output-delete-target').textContent = ''
}

function setReading(value) {
  reading = value
  element('output-list').setAttribute('aria-busy', String(value))
  for (const button of element('output-list').querySelectorAll('button')) {
    button.disabled = value
  }
  element('output-up').disabled = value || currentPath === 'outputs'
  element('output-viewer').disabled = value
  element('output-delete-confirm').disabled = value || !pendingDelete
  element('output-delete-cancel').disabled = value
}

async function previewOutput(path) {
  currentFilePath = path
  const format = getEaselOutputViewerFormat(path)
  element('output-viewer').hidden = !format
  const nativeView = format === 'audio' || format === 'video' || format === 'text'
  const result = nativeView ? null : await content('outputs.preview', { path })
  const detail = element('asset-detail')
  const image = element('asset-preview')
  image.hidden = true
  detail.textContent = path
  try {
    await showProject(currentProject)
  } catch (error) {
    detail.textContent += `\n项目详情不可用：${error.message}`
  }
  if (nativeView) {
    await content('outputs.viewer', { path })
  } else if (!result.isBinary) {
    detail.textContent += `\n\n${result.content}`
  } else if (result.mimeType?.startsWith('image/')) {
    image.src = `data:${result.mimeType};base64,${result.content}`
    image.hidden = false
  } else {
    detail.textContent += `\n此类文件暂无内嵌预览：${result.mimeType ?? 'binary'}`
  }
}

export async function refreshOutputs(path = currentPath) {
  if (reading) {
    return
  }
  setReading(true)
  try {
    const result = await content('outputs.browse', { path })
    currentPath = result.path
    currentOwner = result.worktreeId ?? null
    cancelDelete()
    currentFilePath = null
    element('output-viewer').hidden = true
    currentProject = result.project
    element('output-path').textContent = currentPath
    element('output-up').disabled = reading || currentPath === 'outputs'
    const list = element('output-list')
    list.replaceChildren()
    for (const entry of result.entries) {
      const button = document.createElement('button')
      button.disabled = reading
      const details = []
      if (entry.isDirectory && entry.fileCount !== undefined) {
        details.push(`${entry.fileCount} 个文件`)
      } else if (entry.size !== undefined) {
        details.push(`${entry.size.toLocaleString()} 字节`)
      }
      if (entry.mtime !== undefined) {
        details.push(new Date(entry.mtime * 1000).toLocaleString())
      }
      button.textContent = `${entry.isDirectory ? '📁 ' : ''}${entry.name}${details.length ? ` · ${details.join(' · ')}` : ''}`
      const target = `${currentPath}/${entry.name}`
      button.dataset.outputOpen = target
      button.addEventListener(
        'click',
        () =>
          void runAction('output-refresh', 'output-status', async () => {
            if (entry.isDirectory) {
              await refreshOutputs(target)
            } else if (!reading) {
              setReading(true)
              try {
                await previewOutput(target)
              } finally {
                setReading(false)
              }
            }
          })
      )
      const row = document.createElement('div')
      row.className = 'actions'
      row.append(button)
      if (currentOwner && !isProtectedEaselOutputPath(target)) {
        const remove = document.createElement('button')
        remove.textContent = '删除'
        remove.dataset.outputDelete = target
        remove.setAttribute('aria-label', `永久删除 ${target}`)
        remove.disabled = reading
        remove.addEventListener('click', () => {
          if (reading) {
            return
          }
          pendingDelete = { path: target, expectedWorktreeId: currentOwner }
          element('output-delete-target').textContent =
            `确定删除 ${target}${entry.isDirectory ? ' 及其全部内容' : ''}？此操作不可恢复。`
          element('output-delete-confirmation').hidden = false
          element('output-delete-confirm').disabled = false
          element('output-delete-cancel').focus()
        })
        row.append(remove)
      }
      list.append(row)
    }
    element('asset-preview').hidden = true
    element('asset-detail').textContent = currentPath
    await showProject(result.project)
    element('output-status').textContent = result.entries.length
      ? `${result.entries.length} 个项目或文件`
      : '目录为空'
  } finally {
    setReading(false)
  }
}

bindAction('output-refresh', 'output-status', () => refreshOutputs())
bindAction('output-up', 'output-status', () =>
  refreshOutputs(currentPath.split('/').slice(0, -1).join('/'))
)

bindAction('output-viewer', 'output-status', async () => {
  if (currentFilePath) {
    await content('outputs.viewer', { path: currentFilePath })
  }
})

bindAction('output-delete-cancel', 'output-status', async () => {
  cancelDelete()
  element('output-status').textContent = '已取消删除'
  element('output-refresh').focus()
})
bindAction('output-delete-confirm', 'output-status', async () => {
  if (!pendingDelete || reading) {
    return
  }
  const target = pendingDelete
  setReading(true)
  try {
    const result = await content('outputs.delete', target)
    if (result.kind !== 'output_deleted' || result.deleted !== target.path) {
      throw new Error('删除结果不可核验，请刷新目录核对。')
    }
    cancelDelete()
    setReading(false)
    try {
      await refreshOutputs()
    } catch (error) {
      throw new Error(`已删除，但目录刷新失败：${error.message}`)
    }
  } finally {
    cancelDelete()
    setReading(false)
    element('output-refresh').focus()
  }
})
