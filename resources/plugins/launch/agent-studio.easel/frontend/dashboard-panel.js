import { element, content, bindAction, runAction } from './panel-bridge.js'
import { localDate } from './planning-calendar.js'
import { refreshOutputs } from './outputs-panel.js'
import { refreshPlatformData } from './dashboard-platform-data.js'

let overviewSequence = 0
let trendsSequence = 0
const statusLabels = { idea: '选题', draft: '草稿', scheduled: '待发', published: '已发' }
const availability = {
  live: '已采集',
  cached: '五分钟内缓存',
  stale: '来源不可用，显示过期缓存',
  unavailable: '来源不可用'
}
function text(root, tag, value) {
  const node = document.createElement(tag)
  node.textContent = value
  root.append(node)
  return node
}
function navigate(tab) {
  document.querySelector(`[data-tab="${tab}"]`)?.click()
}
function shortcut(root, label, handler) {
  const button = text(root, 'button', label)
  button.type = 'button'
  button.addEventListener('click', () => {
    if (button.disabled) {
      return
    }
    button.disabled = true
    void runAction('dashboard-refresh', 'dashboard-status', handler).finally(() => {
      button.disabled = false
    })
  })
}
async function prepare(operation, params) {
  await content(operation, params)
  element('dashboard-status').textContent =
    '岗位草稿已准备，请检查后发送 · Review and send the role draft'
}
async function section(sequence, name, read, render) {
  const root = element(`dashboard-${name}`)
  const count = element(`dashboard-${name === 'schedules' ? 'schedule' : name}-count`)
  root.replaceChildren()
  text(root, 'p', '读取中 · Loading')
  if (count) {
    count.textContent = '读取中'
  }
  try {
    const result = await read()
    if (sequence !== overviewSequence) {
      return
    }
    root.replaceChildren()
    render(root, count, result)
  } catch {
    if (sequence !== overviewSequence) {
      return
    }
    root.replaceChildren()
    text(root, 'p', '读取失败，请刷新或到对应页面核对 · Read failed')
    if (count) {
      count.textContent = '未知'
    }
  }
}
async function schedules(sequence) {
  const today = localDate()
  const items = []
  let offset = 0
  do {
    const result = await content('schedule.list', { since: today, offset })
    if (sequence !== overviewSequence) {
      return []
    }
    items.push(...result.items.filter((item) => item.date >= today && item.status !== 'published'))
    offset = result.nextOffset
  } while (offset !== null)
  return items.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
}
async function outputs(sequence) {
  const result = await content('outputs.browse', { path: 'outputs' })
  if (sequence !== overviewSequence) {
    return null
  }
  const recent = [...result.entries].sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0)).slice(0, 5)
  const entries = await Promise.all(
    recent.map(async (entry) => {
      if (!entry.path) {
        return { ...entry, detailUnavailable: true }
      }
      try {
        const metadata = await content('outputs.project', { path: entry.path })
        return { ...entry, project: metadata.project }
      } catch {
        return { ...entry, detailUnavailable: true }
      }
    })
  )
  return { total: result.entries.length, entries }
}
export async function refreshDashboard() {
  const sequence = ++overviewSequence
  element('dashboard-panel').setAttribute('aria-busy', 'true')
  await Promise.all([
    refreshPlatformData(),
    section(
      sequence,
      'profile',
      () => content('profiles.list', { offset: 0 }),
      (root, _count, result) => {
        root.textContent = `内容任务当前画像：${result.selected || '未选择'}`
      }
    ),
    section(
      sequence,
      'ideas',
      () => content('ideas.list', { status: 'pending', offset: 0 }),
      (root, count, result) => {
        count.textContent = String(result.total)
        if (!result.items.length) {
          text(root, 'p', '暂无待做选题')
        }
        for (const idea of result.items.slice(0, 5)) {
          shortcut(root, `${idea.title}${idea.source ? ` · ${idea.source}` : ''}`, () =>
            prepare('ideas.prepare', { id: idea.id })
          )
        }
      }
    ),
    section(
      sequence,
      'schedules',
      () => schedules(sequence),
      (root, count, items) => {
        count.textContent = String(items.length)
        if (!items.length) {
          text(root, 'p', '暂无待发排期')
        }
        for (const item of items.slice(0, 5)) {
          shortcut(
            root,
            `${item.date} ${item.time ?? ''} · ${item.platform || ''} · ${item.title} · ${statusLabels[item.status] ?? item.status}`,
            () => navigate('planning')
          )
        }
      }
    ),
    section(
      sequence,
      'outputs',
      () => outputs(sequence),
      (root, count, result) => {
        count.textContent = String(result.total)
        if (!result.entries.length) {
          text(root, 'p', '暂无产物')
        }
        for (const entry of result.entries) {
          const title = entry.project?.title || entry.name
          const details =
            entry.project?.platform ||
            (entry.fileCount !== undefined ? `${entry.fileCount} 文件` : '单文件')
          shortcut(
            root,
            `${title} · ${details}${entry.detailUnavailable ? ' · 详情不可用' : ''}`,
            async () => {
              navigate('assets')
              await refreshOutputs(entry.isDirectory && entry.path ? entry.path : 'outputs')
            }
          )
        }
      }
    )
  ])
  if (sequence === overviewSequence) {
    element('dashboard-panel').setAttribute('aria-busy', 'false')
  }
}
async function refreshTrends() {
  const sequence = ++trendsSequence
  const root = element('dashboard-trends')
  root.replaceChildren()
  text(root, 'p', '读取中 · Loading')
  try {
    const result = await content('trends.list', { platforms: 'weibo,douyin', limit: 6 })
    if (sequence !== trendsSequence) {
      return
    }
    root.replaceChildren()
    for (const group of result.trends) {
      text(root, 'h4', `${group.label} · ${availability[group.availability]}`)
      if (group.fetchedAt !== null) {
        text(root, 'p', `采集时间：${new Date(group.fetchedAt * 1000).toLocaleString()}`)
      }
      for (const item of group.items.slice(0, 3)) {
        shortcut(root, item.title, () =>
          prepare('trends.prepare', { platform: group.platform, title: item.title })
        )
      }
    }
  } catch (error) {
    if (sequence !== trendsSequence) {
      return
    }
    root.replaceChildren()
    text(root, 'p', '热点读取失败，请重试或到热点雷达核对 · Read failed')
    throw error
  }
}
for (const button of element('dashboard-panel').querySelectorAll('[data-dashboard-tab]')) {
  button.addEventListener('click', () => navigate(button.dataset.dashboardTab))
}
bindAction('dashboard-refresh', 'dashboard-status', refreshDashboard)
bindAction('dashboard-trends-refresh', 'dashboard-status', refreshTrends)
