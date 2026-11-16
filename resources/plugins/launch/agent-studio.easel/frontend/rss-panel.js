import { element, content, call, bindAction, runAction } from './panel-bridge.js'

let sequence = 0
let revision = 0
let actionSequence = 0
const saved = new Set()
function text(root, tag, value) {
  const node = document.createElement(tag)
  node.textContent = value
  root.append(node)
  return node
}
function action(root, label, handler) {
  const button = text(root, 'button', label)
  button.id = `rss-action-${++actionSequence}`
  button.addEventListener('click', () => void runAction(button.id, 'rss-status', handler))
  return button
}
function source(root, item, which, label) {
  const raw = which === 'story' ? item.link : item.sourceUrl
  if (!raw) {
    return
  }
  try {
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      text(root, 'p', `${label}: ${raw}`)
      return
    }
    const button = action(root, `${label}: ${raw}`, async () => {
      const result = await call('content.openRssSource', { id: item.id, which })
      if (!result.ok) {
        throw new Error(result.error || 'Source link is unavailable')
      }
    })
    button.setAttribute('role', 'link')
    button.className = 'trends-source-link'
  } catch {
    text(root, 'p', `${label}: ${raw}`)
  }
}
function fields() {
  return {
    urls: element('rss-urls')
      .value.split('\n')
      .map((url) => url.trim())
      .filter((url) => url && !url.startsWith('#')),
    feedFile: element('rss-feed-file').value.trim(),
    keyword: element('rss-keyword').value,
    since: Number(element('rss-since').value),
    limit: Number(element('rss-limit').value)
  }
}
function fill(settings) {
  element('rss-urls').value = settings.urls.join('\n')
  element('rss-feed-file').value = settings.feedFile
  element('rss-keyword').value = settings.keyword
  element('rss-since').value = String(settings.since)
  element('rss-limit').value = String(settings.limit)
}
function render(value) {
  const root = element('rss-items')
  const sources = element('rss-sources')
  root.replaceChildren()
  sources.replaceChildren()
  element('rss-updated').textContent =
    value.updated === null
      ? '尚未读取订阅 · No digest yet'
      : `${value.count} 条 · Items · 采集时间 · Collected: ${new Date(value.updated * 1000).toLocaleString()}`
  for (const source of value.sources) {
    text(
      sources,
      'p',
      `${source.title || source.url} · ${source.count} · ${source.error || '已读取 · Read'}`
    )
  }
  for (const item of value.items) {
    const row = document.createElement('article')
    row.dataset.rssId = item.id
    text(row, 'h3', item.title)
    text(row, 'p', item.summary)
    text(row, 'p', `${item.feed} · 原发布时间 · Published: ${item.published || '未知 · Unknown'}`)
    source(row, item, 'story', '原文 · Story')
    source(row, item, 'feed', '订阅来源 · Feed')
    const actions = document.createElement('div')
    actions.className = 'actions'
    const save = action(
      actions,
      saved.has(item.id) ? '已保存 · Saved' : '保存选题 · Save idea',
      async () => {
        await content('rss.saveIdea', { id: item.id })
        saved.add(item.id)
        save.textContent = '已保存 · Saved'
      }
    )
    action(actions, '做内容 · Make content', () => content('rss.prepare', { id: item.id }))
    row.append(actions)
    root.append(row)
  }
}
export async function refreshRss() {
  const request = ++sequence
  const edited = revision
  const [configuration, latest] = await Promise.all([
    content('rss.settings'),
    content('rss.latest')
  ])
  if (request !== sequence) {
    return
  }
  if (revision === edited) {
    fill(configuration.settings)
  }
  render(latest)
}
for (const id of ['rss-urls', 'rss-feed-file', 'rss-keyword', 'rss-since', 'rss-limit']) {
  element(id).addEventListener('input', () => {
    revision++
  })
}
bindAction('rss-refresh', 'rss-status', refreshRss)
bindAction('rss-save', 'rss-status', () => content('rss.configure', fields()))
bindAction('rss-fetch', 'rss-status', async () => {
  const request = ++sequence
  const settings = fields()
  await content('rss.configure', settings)
  const result = await content('rss.fetch', settings)
  if (request === sequence) {
    render(result)
  }
})
for (const format of ['md', 'json']) {
  bindAction(`rss-export-${format}`, 'rss-status', async () => {
    const result = await content('rss.export', { format })
    element('rss-export-path').textContent = `已导出 · Exported: ${result.path}`
  })
}
