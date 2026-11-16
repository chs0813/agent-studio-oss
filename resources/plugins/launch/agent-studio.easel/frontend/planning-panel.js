import { element, content, call, option, bindAction, runAction } from './panel-bridge.js'
import { calendar, localDate, monthWindow, moveMonth } from './planning-calendar.js'

let items = []
let nextOffset = null
let editing = null
let actionSequence = 0
let refreshSequence = 0
const labels = {
  pending: '待做 · Pending',
  doing: '进行中 · Doing',
  done: '完成 · Done',
  idea: '选题 · Idea',
  draft: '草稿 · Draft',
  scheduled: '待发 · Scheduled',
  published: '已发 · Published'
}
const states = {
  ideas: ['pending', 'doing', 'done'],
  schedule: ['idea', 'draft', 'scheduled', 'published']
}
const mode = () => element('planning-mode').value
element('planning-month').value = localDate().slice(0, 7)
function editor(item = null, date = localDate()) {
  editing = item
  const category = mode()
  element('planning-editor').hidden = false
  element('planning-editor-title').textContent = item ? '编辑 · Edit' : '新建 · New'
  element('planning-schedule-fields').hidden = category !== 'schedule'
  element('planning-state').replaceChildren(
    ...states[category].map((state) => option(state, labels[state]))
  )
  for (const key of ['title', 'note', 'source']) {
    element(`planning-${key}`).value = item?.[key] ?? ''
  }
  element('planning-state').value = item?.status ?? states[category][0]
  if (category === 'schedule') {
    element('planning-source').value = item?.source ?? 'manual'
    for (const key of ['date', 'platform', 'time', 'url']) {
      element(`planning-${key}`).value = item?.[key] ?? (key === 'date' ? date : '')
    }
    element('planning-item-kind').value = item?.kind ?? 'content'
    element('planning-event-type').value = item?.event_type ?? ''
    element('planning-end-date').value = item?.end_date ?? ''
  }
  element('planning-editor').scrollIntoView({ block: 'nearest' })
}
function action(root, name, task) {
  const button = document.createElement('button')
  button.id = `planning-action-${++actionSequence}`
  button.textContent = name
  button.addEventListener('click', () => void runAction(button.id, 'planning-status', task))
  root.append(button)
}
function ideaParams(item, status = item.status) {
  return {
    id: item.id,
    title: item.title,
    note: item.note ?? '',
    source: item.source ?? '',
    status
  }
}
function render() {
  const root = element('planning-items')
  root.replaceChildren()
  const category = mode()
  const columns = category === 'ideas' ? states.ideas : ['schedule']
  for (const status of columns) {
    const column = document.createElement('div')
    const heading = document.createElement('h3')
    heading.textContent = labels[status] ?? '日历条目 · Calendar entries'
    column.append(heading)
    for (const item of items.filter(
      (entry) =>
        category !== 'ideas' ||
        (states.ideas.includes(entry.status) ? entry.status : 'pending') === status
    )) {
      const row = document.createElement('div')
      row.className = 'planning-row'
      row.dataset.planningDate = item.date ?? ''
      const title = document.createElement('h4')
      title.textContent = item.title
      const details = document.createElement('p')
      details.textContent =
        category === 'ideas'
          ? `${item.note ?? ''}\n${item.source ?? ''}`
          : `${item.date} ${item.time ?? ''} · ${item.platform ?? ''} · ${item.status}\n${item.note ?? ''}\n${item.url ?? ''}\n${item.event_type ?? ''} ${item.end_date ?? ''} · ${item.source ?? 'manual'}`
      row.append(title, details)
      action(row, '编辑 · Edit', async () => editor(item))
      if (category === 'ideas') {
        action(row, '推进状态 · Advance', async () => {
          const index = states.ideas.indexOf(item.status)
          await content('ideas.update', ideaParams(item, states.ideas[(index + 1) % 3]))
          await refreshPlanning()
        })
        action(row, '加入日历 · Schedule', async () => {
          await content('schedule.create', {
            title: item.title,
            date: localDate(),
            note: `${item.note ?? ''}\n选题 Idea: ${item.id}\n来源 Source: ${item.source ?? ''}`
          })
          await refreshPlanning()
        })
        action(row, '交给岗位制作 · Prepare role draft', async () => {
          await content('ideas.prepare', { id: item.id })
          element('planning-status').textContent =
            '岗位草稿已准备，请检查后发送 · Review and send the role draft'
        })
      }
      action(row, '删除 · Delete', async () => {
        await content(`${category}.delete`, { id: item.id })
        if (editing?.id === item.id) {
          element('planning-editor').hidden = true
        }
        await refreshPlanning()
      })
      action(row, '发布前检查 · Check', async () => {
        const result = await call('content.write', {
          operation: `${category}.check`,
          id: item.id
        })
        if (!result.ok) {
          throw new Error(result.error || '检查失败 · Check failed')
        }
        const value = result.value.value
        element('planning-status').textContent =
          value.verdict === 'ok'
            ? '检查通过 · Check passed'
            : `需要处理 · Needs attention: ${value.items
                .filter((rule) => !rule.ok)
                .map((rule) => rule.detail)
                .join('；')}`
        await refreshChecks()
      })
      column.append(row)
    }
    root.append(column)
  }
  if (category === 'schedule') {
    calendar(items, editor, (date) => editor(null, date))
  }
}
export async function refreshChecks() {
  const result = await content(`${mode()}.checks`, {})
  const root = element('planning-checks')
  root.replaceChildren()
  element('planning-checks-empty').hidden = result.items.length > 0
  for (const record of result.items) {
    const row = document.createElement('div')
    row.className = 'planning-row'
    const title = document.createElement('h4')
    title.textContent = `${record.title} · ${record.verdict === 'ok' ? '通过 · OK' : '需关注 · Attention'}`
    const details = document.createElement('p')
    details.textContent = `${record.category} · ${new Date(record.created * 1000).toLocaleString()}\n${record.items
      .map((rule) => `${rule.ok ? '✓' : '✗'} ${rule.key}: ${rule.detail}`)
      .join('\n')}`
    row.append(title, details)
    root.append(row)
  }
}
bindAction('planning-checks-refresh', 'planning-status', () => refreshChecks())
export async function refreshPlanning(offset = 0) {
  const sequence = ++refreshSequence
  const category = mode()
  if (!offset) {
    items = []
    element('planning-items').replaceChildren()
    element('planning-calendar').replaceChildren()
  }
  const filters =
    category === 'schedule'
      ? {
          ...monthWindow(),
          itemKind: element('planning-kind').value || undefined,
          platform: element('planning-platform-filter').value || undefined
        }
      : {}
  const result = await content(`${category}.list`, { ...filters, offset })
  if (sequence !== refreshSequence || category !== mode()) {
    return
  }
  items = offset ? [...items, ...result.items] : result.items
  nextOffset = result.nextOffset
  element('planning-count').textContent = `${items.length} / ${result.total}`
  element('planning-more').hidden = nextOffset === null
  element('planning-calendar').hidden = category !== 'schedule'
  element('planning-calendar-controls').hidden = category !== 'schedule'
  element('planning-items').classList.toggle('planning-board', category === 'ideas')
  render()
}
bindAction('planning-refresh', 'planning-status', () => refreshPlanning())
bindAction('planning-more', 'planning-status', () => refreshPlanning(nextOffset))
bindAction('planning-save', 'planning-status', async () => {
  const category = mode()
  const params = {
    title: element('planning-title').value,
    note: element('planning-note').value,
    source: element('planning-source').value,
    status: element('planning-state').value
  }
  if (category === 'schedule') {
    for (const key of ['date', 'platform', 'time', 'url']) {
      params[key] = element(`planning-${key}`).value
    }
    params.kind = element('planning-item-kind').value
    params.event_type = element('planning-event-type').value
    params.end_date = element('planning-end-date').value
  }
  await content(`${category}.${editing ? 'update' : 'create'}`, {
    ...params,
    ...(editing ? { id: editing.id } : {})
  })
  element('planning-editor').hidden = true
  await refreshPlanning()
})
bindAction('planning-context', 'planning-status', async () => {
  const result = await content('schedule.context')
  const summary = result.summary
  element('planning-context-output').textContent = [
    `${summary.today} · ${summary.window_days} 天 / days`,
    `近期已发布 Recent published: ${summary.published_recent}`,
    ...summary.per_platform.map(
      (entry) =>
        `${entry.platform}: ${entry.recent_count} 条 / posts · 距上次 ${entry.days_since_last} 天 / days since last`
    ),
    '建议 · Suggestions',
    ...summary.suggestions,
    '近期排期 · Upcoming content',
    ...summary.upcoming_schedules.map(
      (entry) => `${entry.date} ${entry.time ?? ''} ${entry.platform ?? ''} · ${entry.title}`
    ),
    '近期活动 · Upcoming events',
    ...summary.upcoming_events.map(
      (entry) => `${entry.date} ${entry.end_date ?? ''} · ${entry.title}`
    ),
    `未完成选题 Open ideas: ${result.ideas.total}`
  ].join('\n')
})
element('planning-new').addEventListener('click', () => editor())
element('planning-cancel').addEventListener('click', () => {
  element('planning-editor').hidden = true
})
for (const id of ['planning-mode', 'planning-month', 'planning-kind', 'planning-platform-filter']) {
  element(id).addEventListener('change', () => {
    element('planning-editor').hidden = true
    void runAction('planning-refresh', 'planning-status', async () => {
      await refreshPlanning()
    })
  })
}
for (const [id, step] of [
  ['prev', -1],
  ['next', 1]
]) {
  bindAction(`planning-month-${id}`, 'planning-status', async () => {
    moveMonth(step)
    await refreshPlanning()
  })
}
