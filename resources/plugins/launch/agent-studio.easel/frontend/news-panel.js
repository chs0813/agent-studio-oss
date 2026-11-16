import { element, content, call, bindAction, runAction, option } from './panel-bridge.js'

const profiles = {
  creator: '创作者日报',
  tech_digital: '科技数码',
  business: '商业财经',
  ai: 'AI 资讯',
  topics: '话题素材'
}
let sequence = 0
let actionSequence = 0
let catalogLoaded = false
const saved = new Set()
function text(root, tag, value) {
  const node = document.createElement(tag)
  node.textContent = value
  root.append(node)
  return node
}
function action(root, label, handler) {
  const button = text(root, 'button', label)
  button.id = `news-action-${++actionSequence}`
  button.addEventListener('click', () => void runAction(button.id, 'news-status', handler))
  return button
}
function link(root, item, which, label) {
  const raw = which === 'story' ? item.data.url : item.sourceUrl
  if (typeof raw !== 'string' || !raw) {
    return
  }
  try {
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      text(root, 'p', `${label}: ${raw}`)
      return
    }
    const node = action(root, `${label}: ${raw}`, async () => {
      const result = await call('content.openNewsSource', { id: item.id, which })
      if (!result.ok) {
        throw new Error(result.error || 'Source link is unavailable')
      }
    })
    node.setAttribute('role', 'link')
    node.className = 'trends-source-link'
  } catch {
    text(root, 'p', `${label}: ${raw}`)
  }
}
function mode() {
  const briefing = element('news-mode').value === 'briefing'
  element('news-profile').disabled = !briefing
  element('news-selection').hidden = briefing
  for (const id of ['news-limit', 'news-keyword', 'news-deep']) {
    element(id).disabled = briefing
  }
}
function render(value) {
  element('news-groups').replaceChildren()
  element('news-sources').replaceChildren()
  element('news-updated').textContent =
    value.updated === null
      ? '尚未读取资讯 · No research yet'
      : `采集时间 · Collected: ${new Date(value.updated * 1000).toLocaleString()}`
  for (const source of value.sources) {
    text(
      element('news-sources'),
      'p',
      `${source.sourceKey} · 匹配 ${source.matchedItems} · ${source.error || '已读取响应 · Response read'}`
    )
  }
  for (const group of value.groups) {
    const section = document.createElement('section')
    text(section, 'h3', group.name)
    const list = document.createElement('div')
    list.className = 'grid'
    for (const item of group.items) {
      const row = document.createElement('article')
      row.dataset.newsId = item.id
      text(row, 'h4', item.data.title)
      text(
        row,
        'p',
        `${item.data.source} · 原发布时间 · Published: ${item.data.time || '未知 · Unknown'}`
      )
      if (item.data.smart_fill) {
        text(row, 'p', '补充内容：未命中关键词 · Smart fill: outside the keyword filter')
      }
      if (item.data.summary) {
        text(row, 'p', item.data.summary)
      }
      if (item.data.content) {
        const details = document.createElement('details')
        text(details, 'summary', '提取页面文本 · Extracted page text')
        text(
          details,
          'p',
          `采集时间 · Collected: ${item.bodyFetchedAt === null ? '未知 · Unknown' : new Date(item.bodyFetchedAt * 1000).toLocaleString()}`
        )
        text(details, 'p', item.bodySourceUrl)
        text(details, 'p', item.data.content)
        row.append(details)
      }
      text(
        row,
        'p',
        item.bodyStatus === 'live'
          ? '页面文本已提取，尚未独立核实 · Page text extracted, not independently verified'
          : item.bodyStatus === 'stale'
            ? `本次不可用，显示上次页面文本 · Source unavailable, showing prior text: ${item.bodyError}`
            : item.bodyStatus === 'unavailable'
              ? `正文不可用 · Body unavailable: ${item.bodyError}`
              : '尚未读取正文 · Body not requested'
      )
      link(row, item, 'story', '原文 · Story')
      link(row, item, 'source', '来源 · Source')
      const actions = document.createElement('div')
      actions.className = 'actions'
      const save = action(
        actions,
        saved.has(item.id) ? '已保存 · Saved' : '保存选题 · Save idea',
        async () => {
          await content('news.saveIdea', { id: item.id })
          saved.add(item.id)
          save.textContent = '已保存 · Saved'
        }
      )
      action(actions, '补充正文 · Read body', async () => {
        const request = ++sequence
        const result = await content('news.enrich', { ids: [item.id] })
        if (request === sequence) {
          render(result)
        }
      })
      action(actions, '做内容 · Make content', () => content('news.prepare', { id: item.id }))
      row.append(actions)
      list.append(row)
    }
    section.append(list)
    element('news-groups').append(section)
  }
}
export async function refreshNews() {
  const request = ++sequence
  if (!catalogLoaded) {
    const catalog = await content('news.catalog')
    if (request !== sequence) {
      return
    }
    element('news-selection').replaceChildren()
    for (const source of catalog.sources) {
      const label = document.createElement('label')
      const input = document.createElement('input')
      input.type = 'checkbox'
      input.value = source.key
      input.checked = true
      label.append(input, document.createTextNode(`${source.name} · ${source.domain}`))
      element('news-selection').append(label)
    }
    element('news-profile').replaceChildren(
      ...catalog.profiles.map((profile) =>
        option(profile.key, `${profiles[profile.key]} · ${profile.key}`)
      )
    )
    catalogLoaded = true
    mode()
  }
  const result = await content('news.latest')
  if (request === sequence) {
    render(result)
  }
}
element('news-mode').addEventListener('change', mode)
bindAction('news-refresh', 'news-status', refreshNews)
bindAction('news-fetch', 'news-status', async () => {
  const request = ++sequence
  const briefing = element('news-mode').value === 'briefing'
  const selected = [...element('news-selection').querySelectorAll('input:checked')].map(
    (input) => input.value
  )
  if (!briefing && !selected.length) {
    throw new Error('请选择资讯来源 · Select sources')
  }
  let value = await content(
    'news.fetch',
    briefing
      ? { mode: 'briefing', briefingProfile: element('news-profile').value }
      : {
          sources: selected.join(','),
          keyword: element('news-keyword').value,
          limit: Number(element('news-limit').value),
          deep: element('news-deep').checked
        }
  )
  if (request !== sequence) {
    return
  }
  render(value)
  const ids = [
    ...new Set(
      value.groups
        .filter((group) => group.enrich)
        .flatMap((group) => group.items.map((item) => item.id))
    )
  ]
  for (let offset = 0; offset < ids.length; offset += 20) {
    value = await content('news.enrich', { ids: ids.slice(offset, offset + 20) })
    if (request !== sequence) {
      return
    }
    render(value)
  }
})
bindAction('news-export', 'news-status', async () => {
  const value = await content('news.export')
  element('news-export-path').textContent =
    `已导出 · Exported: ${value.files.map((file) => file.path).join(' · ')}`
})
