import { element, content, bindAction, runAction } from './panel-bridge.js'
import { easelPublicationDraftSchema } from '../../../../../src/shared/media/easel-publication.ts'
import { localDate } from './planning-calendar.js'
import { emptyDraft, platforms } from './publication-draft.js'
import { browseMedia, renderMedia } from './publication-media.js'
import { renderPublicationEditor, renderPublicationRules } from './publication-editor.js'
import { validateBrowserUiSnapshot } from './browser-ui-snapshot.js'

let draft = emptyDraft()
let loaded = false
let dirty = false
let saveTimer = null
let saves = Promise.resolve()
let prepared = null
let result = null
let restoring = null
let confirmation = null
function confirmAction(action) {
  confirmation = action
  element('publication-confirmation-text').textContent =
    action === 'clear'
      ? '清空当前发布草稿？已准备的任务输入文件仍保留。'
      : '恢复保存的草稿会放弃当前未保存的修改。继续？'
  element('publication-confirmation').hidden = false
}
function ready() {
  if (!loaded || element('publication-editor').disabled) {
    throw new Error('先成功读取现有草稿，避免覆盖未读内容')
  }
}
function changed() {
  dirty = true
  clearTimeout(saveTimer)
  saveTimer = setTimeout(
    () =>
      void save().catch((error) => {
        element('publication-status').textContent = `草稿未保存：${error.message}`
      }),
    500
  )
  renderPublicationRules(draft)
}
function changeMedia(media) {
  ready()
  draft.media = media
  renderMedia(draft, changeMedia)
  changed()
}
function render() {
  renderPublicationEditor(draft, changed, changeMedia, ready)
  element('publication-editor').disabled = !loaded
}
async function save() {
  ready()
  clearTimeout(saveTimer)
  const snapshot = JSON.stringify(easelPublicationDraftSchema.parse(draft))
  const pending = saves
    .catch(() => {})
    .then(() => content('publication.save', { draft: JSON.parse(snapshot) }))
  saves = pending
  await pending
  if (JSON.stringify(draft) === snapshot) {
    dirty = false
  }
}
export async function refreshPublication(force = false, confirmed = false) {
  if (restoring) {
    return restoring
  }
  if (loaded && !force) {
    return
  }
  if (dirty && !confirmed) {
    confirmAction('restore')
    return
  }
  restoring = (async () => {
    clearTimeout(saveTimer)
    element('publication-editor').disabled = true
    try {
      await saves.catch(() => {})
      const value = await content('publication.load')
      draft = easelPublicationDraftSchema.parse(value.draft)
      loaded = true
      dirty = false
      render()
    } finally {
      element('publication-editor').disabled = !loaded
    }
  })()
  try {
    await restoring
  } finally {
    restoring = null
  }
}
export async function importPublicationDraft(text) {
  ready()
  if (new TextEncoder().encode(text).byteLength > 16 * 1024 * 1024) {
    throw new Error('浏览器快照上限为16 MiB；保留原文件')
  }
  const value = JSON.parse(text)
  let original = value
  if (value?.format === 'easel-browser-ui') {
    const { storage } = validateBrowserUiSnapshot(value)
    original = storage.easel_publish_draft ?? storage.postcraft_publish_draft
    if (!original) {
      throw new Error('快照没有发布草稿；当前草稿保持不变')
    }
    original = { ...emptyDraft(), ...original }
  } else if (new TextEncoder().encode(text).byteLength > 1024 * 1024) {
    throw new Error('导入草稿上限为1 MiB；较大文件请保留在工作区')
  }
  const imported = easelPublicationDraftSchema.parse(original)
  clearTimeout(saveTimer)
  element('publication-editor').disabled = true
  try {
    await saves.catch(() => {})
    await content('publication.save', { draft: imported })
    draft = imported
    dirty = false
    render()
  } finally {
    element('publication-editor').disabled = !loaded
  }
}
async function prepare(mode) {
  ready()
  const snapshot = JSON.stringify(draft)
  await save()
  const value = await content('publication.prepare', { mode, draft: JSON.parse(snapshot) })
  const input = JSON.parse(value.input)
  prepared = { snapshot, input }
  result = null
  element('publication-result').textContent = ''
  element('publication-result-read').disabled = false
  element('publication-result-apply').disabled = true
  element('publication-task-path').textContent =
    value.kind === 'workflow_task'
      ? `已准备发布工作流，请从车间工作流入口启动；确认完整稿件后才会发布。完成后读取：${input.resultPath}`
      : `已准备岗位会话草稿，请检查后发送。完成后读取：${input.resultPath}`
}
for (const key of ['title', 'body', 'tags']) {
  element(`publication-${key}`).addEventListener('input', () => {
    ready()
    draft[key] = element(`publication-${key}`).value
    if (key === 'body') {
      for (const platform of platforms) {
        const field = element(`publication-version-${platform.key}`)
        if (field && !(platform.key in draft.overrides)) {
          field.value = draft.body
        }
      }
    }
    changed()
  })
}
element('publication-date').value = localDate()
bindAction('publication-refresh', 'publication-status', () => refreshPublication(true))
bindAction('publication-save', 'publication-status', save)
bindAction('publication-clear', 'publication-status', async () => {
  ready()
  confirmAction('clear')
})
bindAction('publication-cancel', 'publication-status', async () => {
  confirmation = null
  element('publication-confirmation').hidden = true
})
bindAction('publication-confirm', 'publication-status', async () => {
  const action = confirmation
  confirmation = null
  element('publication-confirmation').hidden = true
  if (action === 'restore') {
    return refreshPublication(true, true)
  }
  if (action !== 'clear') {
    return
  }
  ready()
  draft = emptyDraft()
  render()
  changed()
  await save()
})
bindAction('publication-adapt', 'publication-status', () => prepare('adapt'))
bindAction('publication-check', 'publication-status', () => prepare('check'))
bindAction('publication-publish', 'publication-status', () => prepare('publish'))
bindAction('publication-readback', 'publication-status', () => prepare('readback'))
bindAction('publication-media-refresh', 'publication-status', () =>
  browseMedia(() => draft, changeMedia)
)
bindAction('publication-media-up', 'publication-status', () =>
  browseMedia(() => draft, changeMedia, true)
)
bindAction('publication-result-read', 'publication-status', async () => {
  if (!prepared) {
    throw new Error('先准备并完成岗位任务')
  }
  const current = prepared
  const value = await content('publication.result', { snapshotPath: current.input.snapshotPath })
  if (prepared !== current) {
    return
  }
  result = value
  element('publication-result').textContent =
    value.mode === 'adapt'
      ? platforms
          .filter((p) => p.key in value.overrides)
          .map((p) => `===${p.label}===\n${value.overrides[p.key]}`)
          .join('\n\n')
      : value.report
  element('publication-result-apply').disabled = value.mode !== 'adapt'
})
bindAction('publication-result-apply', 'publication-status', async () => {
  ready()
  if (!result || result.mode !== 'adapt') {
    throw new Error('先读取实际改写结果')
  }
  if (JSON.stringify(draft) !== prepared.snapshot) {
    throw new Error('内容已修改，请查看结果并手动复制，或重新准备任务')
  }
  draft.overrides = { ...draft.overrides, ...result.overrides }
  render()
  changed()
  await save()
})
element('publication-import').addEventListener(
  'change',
  () =>
    void runAction('publication-save', 'publication-status', async () => {
      const file = element('publication-import').files?.[0]
      if (!file) {
        return
      }
      if (file.size > 16 * 1024 * 1024) {
        throw new Error('浏览器快照上限为16 MiB；较大文件请保留在工作区')
      }
      await importPublicationDraft(await file.text())
    })
)
