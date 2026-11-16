import { element, content, call, bindAction, runAction } from './panel-bridge.js'

const platforms = {
  weibo: '微博',
  douyin: '抖音',
  zhihu: '知乎',
  bilibili: 'B站',
  baidu: '百度',
  toutiao: '头条'
}
const availability = {
  live: '已采集 · Collected',
  cached: '五分钟内缓存 · Recent cache',
  stale: '来源不可用，显示过期缓存 · Source unavailable, showing stale cache',
  unavailable: '来源暂无可用数据 · No source data available'
}
const saved = new Set()
let sequence = 0
let actionSequence = 0
function text(root, tag, value) {
  const node = document.createElement(tag)
  node.textContent = value
  root.append(node)
  return node
}
function link(root, value, label, selection, which) {
  if (!value) {
    return
  }
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol)) {
      text(root, 'p', label)
      return
    }
    const node = text(root, 'button', label)
    node.type = 'button'
    node.setAttribute('role', 'link')
    node.className = 'trends-source-link'
    node.id = `trends-source-${++actionSequence}`
    node.addEventListener('click', (event) => {
      event.preventDefault()
      void runAction(node.id, 'trends-status', async () => {
        const result = await call('content.openTrendSource', { ...selection, which })
        if (!result.ok) {
          throw new Error(result.error || 'Source link is unavailable')
        }
      })
    })
  } catch {
    text(root, 'p', label)
  }
}
function action(root, label, handler) {
  const button = text(root, 'button', label)
  button.id = `trends-action-${++actionSequence}`
  button.addEventListener('click', () => void runAction(button.id, 'trends-status', handler))
  return button
}
function render(groups) {
  const root = element('trends-groups')
  root.replaceChildren()
  for (const group of groups) {
    const section = document.createElement('section')
    section.dataset.platform = group.platform
    text(section, 'h3', `${group.label} · ${group.items.length}`)
    text(section, 'p', availability[group.availability])
    if (group.fetchedAt !== null) {
      text(
        section,
        'p',
        `采集时间 · Collected: ${new Date(group.fetchedAt * 1000).toLocaleString()}`
      )
    }
    if (group.items.length) {
      link(
        section,
        group.sourceUrl,
        `热榜来源 · Hot-list source: ${group.sourceUrl ?? ''}`,
        { platform: group.platform, title: group.items[0].title },
        'hotlist'
      )
    }
    for (const error of group.errors) {
      text(section, 'p', `${error.sourceUrl}: ${error.message}`)
    }
    for (const [index, item] of group.items.entries()) {
      const row = document.createElement('article')
      text(row, 'h4', `${index + 1}. ${item.title}`)
      if (item.hot) {
        text(row, 'p', `热度 · Heat: ${item.hot}`)
      }
      link(row, item.url, item.url, { platform: group.platform, title: item.title }, 'story')
      const actions = document.createElement('div')
      actions.className = 'actions'
      const key = `${group.platform}:${item.title}`
      const save = action(
        actions,
        saved.has(key) ? '已保存 · Saved' : '保存选题 · Save idea',
        async () => {
          await content('trends.saveIdea', { platform: group.platform, title: item.title })
          saved.add(key)
          save.textContent = '已保存 · Saved'
        }
      )
      action(actions, '做内容 · Make content', () =>
        content('trends.prepare', { platform: group.platform, title: item.title })
      )
      row.append(actions)
      section.append(row)
    }
    root.append(section)
  }
}
export async function refreshTrends() {
  const request = ++sequence
  const selected = [...element('trends-platforms').querySelectorAll('input:checked')].map(
    (input) => input.value
  )
  if (!selected.length) {
    render([])
    element('trends-updated').textContent = ''
    return
  }
  const limit = Number(element('trends-limit').value)
  element('trends-groups').replaceChildren()
  const result = await content('trends.list', { platforms: selected.join(','), limit })
  if (request !== sequence) {
    return
  }
  render(result.trends)
  element('trends-updated').textContent =
    `查询时间 · Checked: ${new Date(result.updated * 1000).toLocaleString()}`
}
for (const [platform, label] of Object.entries(platforms)) {
  const wrapper = document.createElement('label')
  const input = document.createElement('input')
  input.type = 'checkbox'
  input.value = platform
  input.id = `trends-${platform}`
  input.checked = ['weibo', 'douyin', 'zhihu'].includes(platform)
  wrapper.append(input, document.createTextNode(label))
  input.addEventListener(
    'change',
    () => void runAction('trends-refresh', 'trends-status', refreshTrends)
  )
  element('trends-platforms').append(wrapper)
}
bindAction('trends-refresh', 'trends-status', refreshTrends)
