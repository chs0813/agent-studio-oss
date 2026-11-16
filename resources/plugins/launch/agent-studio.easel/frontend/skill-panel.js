import { element, content, call, bindAction, runAction, option } from './panel-bridge.js'
import './text-panel.js'
import './document-panel.js'
import './mindmap-panel.js'
import './infographic-panel.js'
import './data-report-panel.js'
import './chart-panel.js'
import './image-enhance-panel.js'
import './cards-panel.js'

let nextOffset = null
let filters = {}
let taskReady = false
let configuration = null
let detailSequence = 0
let catalogueSequence = 0
async function loadSkill() {
  const sequence = ++detailSequence
  const name = element('skill-list').value
  element('document-export-panel').hidden = name !== 'doc-convert'
  element('mindmap-export-panel').hidden = name !== 'mindmap'
  element('infographic-export-panel').hidden = name !== 'infographic'
  element('data-report-panel').hidden = name !== 'data-report'
  element('chart-panel').hidden = name !== 'chart-visualization'
  element('image-enhance-panel').hidden = name !== 'image-enhance'
  element('cards-panel').hidden = ![
    'card-design',
    'card-quote',
    'card-xiaohongshu',
    'poster-hero',
    'comparison-card'
  ].includes(name)
  element('cards-variant').value =
    name === 'comparison-card'
      ? 'comparison'
      : name === 'poster-hero'
        ? 'poster'
        : name === 'card-quote'
          ? 'quote'
          : 'xiaohongshu'
  element('cards-size-row').hidden = name !== 'comparison-card'
  taskReady = false
  element('skill-task').hidden = true
  element('skill-description').textContent = ''
  element('skill-content').textContent = ''
  element('skill-api-status').textContent = ''
  element('skill-api-configure').hidden = true
  if (!name) {
    return
  }
  let result
  try {
    result = await content('skills.get', { name })
  } catch (error) {
    if (sequence !== detailSequence || name !== element('skill-list').value) {
      return
    }
    throw error
  }
  if (sequence !== detailSequence || name !== element('skill-list').value) {
    return
  }
  taskReady = result.entry.taskReady
  element('skill-task').hidden = !taskReady
  element('skill-description').textContent = result.entry.description
  element('skill-content').textContent = result.content
  const group = configuration?.groups.find((entry) => entry.skill === name)
  const unavailable = name === 'ai-music' && !taskReady
  element('skill-api-status').textContent = unavailable
    ? ''
    : !configuration
      ? '服务配置状态读取失败，请刷新或打开外部服务配置 · Configuration unavailable'
      : group
        ? `${group.label} · ${group.configured ? 'API 必填项齐全 · Required fields complete' : 'API 缺少必填项 · Missing required fields'} · 连通性未检测 · Connection not checked`
        : '无必填 API 配置；其他依赖按任务检查 · No required API configuration; check task dependencies separately'
  element('skill-api-configure').hidden = !group || unavailable
}
export async function refreshSkills(offset = 0) {
  const sequence = ++catalogueSequence
  const list = element('skill-list')
  if (!offset) {
    nextOffset = null
    element('skill-more').hidden = true
    const nextConfiguration = await call('easel.services.read')
      .then((result) => (result.ok ? result.value : null))
      .catch(() => null)
    if (sequence !== catalogueSequence) {
      return
    }
    configuration = nextConfiguration
    filters = { query: element('skill-query').value.trim() }
    const layer = element('skill-layer').value
    if (layer) {
      filters.layer = layer
    }
  }
  let result
  try {
    result = await content('skills.list', { ...filters, offset })
  } catch (error) {
    if (sequence !== catalogueSequence) {
      return
    }
    throw error
  }
  if (sequence !== catalogueSequence) {
    return
  }
  const current = list.value
  if (!offset) {
    list.replaceChildren()
  }
  for (const entry of result.items) {
    if (![...list.options].some((item) => item.value === entry.name)) {
      const group = configuration?.groups.find((item) => item.skill === entry.name)
      const status = !configuration
        ? ' · 配置状态未知'
        : group
          ? group.configured
            ? ' · API 已填写'
            : ' · API 需配置'
          : ''
      const label =
        entry.displayName && entry.displayName !== entry.name
          ? `${entry.displayName} · ${entry.name}`
          : entry.name
      list.append(
        option(
          entry.name,
          `${label} · ${entry.layer}${entry.name === 'ai-music' && !entry.taskReady ? ' · 不可用 / Unavailable' : status}`
        )
      )
    }
  }
  if ([...list.options].some((item) => item.value === current)) {
    list.value = current
  }
  nextOffset = result.nextOffset
  element('skill-more').hidden = nextOffset === null
  element('skill-count').textContent = `${list.options.length} / ${result.total}`
  await loadSkill()
}
bindAction('skill-refresh', 'skill-status', () => refreshSkills())
bindAction('skill-more', 'skill-status', () => refreshSkills(nextOffset))
bindAction('skill-api-configure', 'skill-status', async () => {
  element('service-group').dataset.requestedSkill = element('skill-list').value
  document.querySelector('[data-tab="services"]').click()
  element('service-group').focus()
})
element('skill-list').addEventListener(
  'change',
  () => void runAction('skill-refresh', 'skill-status', loadSkill)
)
bindAction('skill-prepare', 'skill-status', async () => {
  if (!taskReady) {
    throw new Error('请选择可执行的技能 · Select an available task skill')
  }
  const input = element('skill-input').value.trim()
  if (!input) {
    throw new Error('请输入待处理内容 · Enter task input')
  }
  await content('skills.prepare', { name: element('skill-list').value, input })
  element('skill-status').textContent =
    '已准备岗位会话草稿，请检查后发送 · Review and send the draft in the role chat'
})
