import { element, content, bindAction } from './panel-bridge.js'
import { platforms } from './publication-draft.js'
import {
  effective,
  gaps
} from '../../../../../src/shared/media/easel-publication-draft-validation.ts'
import { renderMedia } from './publication-media.js'
import { copyClipboardTextViaExecCommand } from '../../../../../src/renderer/src/web/web-clipboard-copy-fallback.ts'

export function renderPublicationRules(draft) {
  for (const platform of platforms) {
    const node = element(`publication-rules-${platform.key}`)
    if (node) {
      const issues = gaps(draft, platform)
      node.textContent = `${effective(draft, platform.key).length} / ${platform.body} 字 · ${issues.join('；') || '字段齐全'} · 账号授权未知`
    }
  }
}
export function renderPublicationEditor(draft, changed, changeMedia, ready) {
  const render = () => renderPublicationEditor(draft, changed, changeMedia, ready)
  for (const key of ['title', 'body', 'tags']) {
    element(`publication-${key}`).value = draft[key]
  }
  const selections = element('publication-platforms')
  const versions = element('publication-versions')
  selections.replaceChildren()
  versions.replaceChildren()
  for (const platform of platforms) {
    const label = document.createElement('label')
    label.className = 'check'
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.checked = draft.platforms.includes(platform.key)
    checkbox.addEventListener('change', () => {
      draft.platforms = checkbox.checked
        ? [...draft.platforms, platform.key]
        : draft.platforms.filter((key) => key !== platform.key)
      render()
      changed()
    })
    label.append(checkbox, platform.label)
    selections.append(label)
    if (!draft.platforms.includes(platform.key)) {
      continue
    }
    const card = document.createElement('div')
    card.className = 'stack'
    const heading = document.createElement('h3')
    heading.textContent = platform.label
    const bodyLabel = document.createElement('label')
    bodyLabel.textContent = '平台正文'
    const textarea = document.createElement('textarea')
    textarea.id = `publication-version-${platform.key}`
    textarea.value = effective(draft, platform.key)
    textarea.addEventListener('input', () => {
      draft.overrides[platform.key] = textarea.value
      changed()
    })
    bodyLabel.append(textarea)
    const rules = document.createElement('p')
    rules.id = `publication-rules-${platform.key}`
    card.append(heading, bodyLabel, rules)
    versions.append(card)
    for (const { name, title, task } of [
      {
        name: 'copy',
        title: '复制标题与正文',
        task: async () => {
          if (
            !copyClipboardTextViaExecCommand(
              draft.title
                ? `${draft.title}\n\n${effective(draft, platform.key)}`
                : effective(draft, platform.key)
            )
          ) {
            throw new Error('复制失败，请选中平台正文使用系统复制快捷键')
          }
        }
      },
      {
        name: 'reset',
        title: '恢复母版正文',
        task: async () => {
          delete draft.overrides[platform.key]
          render()
          changed()
        }
      },
      {
        name: 'calendar',
        title: '加入日历草稿',
        task: async () => {
          ready()
          if (!draft.title.trim() && !effective(draft, platform.key).trim()) {
            throw new Error('请输入平台内容')
          }
          await content('schedule.create', {
            title: draft.title.trim() || effective(draft, platform.key).slice(0, 20),
            date: element('publication-date').value,
            time: element('publication-time').value,
            platform: platform.label,
            status: 'draft',
            note: effective(draft, platform.key)
          })
        }
      }
    ]) {
      const button = document.createElement('button')
      button.id = `publication-${name}-${platform.key}`
      button.textContent = title
      card.append(button)
      bindAction(button.id, 'publication-status', task)
    }
  }
  renderPublicationRules(draft)
  renderMedia(draft, changeMedia)
}
