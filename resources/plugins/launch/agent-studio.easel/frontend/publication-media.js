import { element, content, call, runAction } from './panel-bridge.js'
import {
  isImage,
  isVideo,
  selectMedia
} from '../../../../../src/shared/media/easel-publication-draft-validation.ts'

let directory = 'outputs'
let sequence = 0
function button(label, task) {
  const node = document.createElement('button')
  node.textContent = label
  node.addEventListener(
    'click',
    () => void runAction('publication-media-refresh', 'publication-status', task)
  )
  return node
}
export function renderMedia(draft, change) {
  const list = element('publication-media-selected')
  list.replaceChildren()
  for (const path of draft.media) {
    const row = document.createElement('div')
    const label = document.createElement('span')
    label.textContent = path
    row.append(
      label,
      button('移除', async () => change(draft.media.filter((item) => item !== path)))
    )
    row.append(
      button('预览', async () => {
        if (isVideo(path)) {
          await content('outputs.viewer', { path })
        } else {
          const result = await call('images.info', { inputPath: path })
          if (!result.ok) {
            throw new Error(result.error)
          }
          const image = element('publication-media-preview')
          image.src = result.value.previewDataUrl
          image.hidden = !result.value.previewDataUrl
        }
      })
    )
    list.append(row)
  }
}
export async function browseMedia(getDraft, change, parent = false) {
  if (parent) {
    directory = directory.split('/').slice(0, -1).join('/') || 'outputs'
  }
  const current = ++sequence
  const result = await content('outputs.browse', { path: directory })
  if (current !== sequence) {
    return
  }
  element('publication-media-path').textContent = directory
  element('publication-media-up').disabled = directory === 'outputs'
  const list = element('publication-media-list')
  list.replaceChildren()
  for (const entry of result.entries) {
    if (!entry.path || entry.isSymlink) {
      continue
    }
    if (entry.isDirectory) {
      list.append(
        button(`文件夹 · ${entry.name}`, async () => {
          directory = entry.path
          await browseMedia(getDraft, change)
        })
      )
    } else if (isImage(entry.path) || isVideo(entry.path)) {
      list.append(
        button(`选择 · ${entry.name}`, async () =>
          change(selectMedia(getDraft().media, entry.path))
        )
      )
    }
  }
  if (!list.childElementCount) {
    list.textContent = '当前目录没有图片或视频'
  }
}
