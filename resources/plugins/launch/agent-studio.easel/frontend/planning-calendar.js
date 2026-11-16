import { element } from './panel-bridge.js'

export function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
export function monthWindow() {
  const month = element('planning-month').value
  const [year, number] = month.split('-').map(Number)
  const last = new Date(year, number, 0).getDate()
  return { since: `${month}-01`, until: `${month}-${last}` }
}
export function moveMonth(step) {
  const [year, number] = element('planning-month').value.split('-').map(Number)
  element('planning-month').value = localDate(new Date(year, number - 1 + step, 1)).slice(0, 7)
}
export function calendar(items, edit, create) {
  const states = {
    idea: '选题 Idea',
    draft: '草稿 Draft',
    scheduled: '待发 Scheduled',
    published: '已发 Published'
  }
  const root = element('planning-calendar')
  root.replaceChildren()
  const [year, month] = element('planning-month').value.split('-').map(Number)
  for (const day of ['一 Mon', '二 Tue', '三 Wed', '四 Thu', '五 Fri', '六 Sat', '日 Sun']) {
    const label = document.createElement('span')
    label.textContent = day
    root.append(label)
  }
  const start = (new Date(year, month - 1, 1).getDay() + 6) % 7
  for (let slot = 0; slot < start; slot++) {
    root.append(document.createElement('span'))
  }
  for (let day = 1; day <= new Date(year, month, 0).getDate(); day++) {
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    const cell = document.createElement('div')
    const add = document.createElement('button')
    add.textContent = String(day)
    add.setAttribute('aria-label', `${date} 新建 · New`)
    add.addEventListener('click', () => create(date))
    cell.append(add)
    const dayItems = items.filter((entry) => entry.date === date)
    for (const item of dayItems.slice(0, 3)) {
      const button = document.createElement('button')
      button.textContent = `${item.kind === 'event' ? '活动 Event' : (states[item.status] ?? item.status)} · ${item.title}`
      button.title = `${date} · ${item.title}`
      button.addEventListener('click', () => edit(item))
      cell.append(button)
    }
    if (dayItems.length > 3) {
      const more = document.createElement('button')
      more.textContent = `+${dayItems.length - 3} 更多 · More`
      more.addEventListener('click', () =>
        element('planning-items')
          .querySelector(`[data-planning-date="${date}"]`)
          ?.scrollIntoView({ block: 'start' })
      )
      cell.append(more)
    }
    root.append(cell)
  }
}
