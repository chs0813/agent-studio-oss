import { element, content, call, option, bindAction, runAction } from './panel-bridge.js'
import { easelBrowserUiExportScript } from './browser-ui-snapshot.js'
import { copyClipboardTextViaExecCommand } from '../../../../../src/renderer/src/web/web-clipboard-copy-fallback.ts'

let selected = null
let nextOffset = null
let receiptsOffset = null
function receiptOption(entry) {
  return option(entry.id, `${entry.state} · ${entry.source} · ${entry.id.slice(0, 8)}`)
}
function appendReceipts(result, reset = false) {
  const list = element('migration-list')
  if (reset) {
    list.replaceChildren()
  }
  const ids = new Set(Array.from(list.options, (entry) => entry.value))
  for (const entry of result.items) {
    if (!ids.has(entry.id)) {
      list.append(receiptOption(entry))
    }
  }
  receiptsOffset = result.nextOffset
  element('migration-receipts-more').hidden = receiptsOffset === null
}
function buttons() {
  element('migration-apply').disabled =
    !selected || !['prepared', 'applying'].includes(selected.state) || selected.counts.conflict > 0
  element('migration-rollback').disabled =
    !selected || !['applied', 'applying', 'rolling_back'].includes(selected.state)
}
function show(result, append = false) {
  selected = result.entry
  nextOffset = result.nextOffset
  element('migration-detail').textContent =
    `${selected.source}\n${selected.state} · 新增 New ${selected.counts.new} · 复用 Reuse ${selected.counts.reuse} · 冲突 Conflicts ${selected.counts.conflict}`
  buttons()
  element('migration-more').hidden = nextOffset === null
  const rows = result.items
    .map(
      (item) =>
        `${item.action} · ${item.category} · ${item.name}\n${item.sourcePaths.join('\n')} → ${item.targetPath}${item.reason ? `\n${item.reason}` : ''}`
    )
    .join('\n\n')
  element('migration-items').textContent = append
    ? `${element('migration-items').textContent}\n\n${rows}`
    : rows
}
async function load(id) {
  show(await content('migrations.get', { id }))
}
export async function refreshMigrations() {
  const result = await content('migrations.list')
  appendReceipts(result, true)
  if (selected) {
    if (!result.items.some((entry) => entry.id === selected.id)) {
      element('migration-list').append(receiptOption(selected))
    }
    element('migration-list').value = selected.id
  }
  if (element('migration-list').value) {
    await load(element('migration-list').value)
  } else {
    selected = null
    element('migration-detail').textContent = ''
    element('migration-items').textContent = ''
    element('migration-apply').disabled = true
    element('migration-rollback').disabled = true
    element('migration-more').hidden = true
  }
}
bindAction('migration-refresh', 'migration-status', refreshMigrations)
bindAction('migration-browser-export', 'migration-status', async () => {
  if (!copyClipboardTextViaExecCommand(easelBrowserUiExportScript)) {
    throw new Error('无法复制导出脚本 · Could not copy export script')
  }
  element('migration-status').textContent =
    '已复制。请在原 Easel 已打开的浏览器页控制台运行，并将文件保存至原目录。'
})
bindAction('migration-receipts-more', 'migration-status', async () => {
  if (receiptsOffset !== null) {
    appendReceipts(await content('migrations.list', { offset: receiptsOffset }))
  }
})
bindAction('migration-choose', 'migration-status', async () => {
  const result = await call('content.importLegacy', {})
  if (!result.ok) {
    throw new Error(result.error || '无法预览 · Preview failed')
  }
  if (result.value.value.kind === 'migration') {
    selected = result.value.value.entry
  }
  await refreshMigrations()
})
for (const action of ['apply', 'rollback']) {
  element(`migration-${action}`).addEventListener('click', async () => {
    await runAction(`migration-${action}`, 'migration-status', async () => {
      if (!selected) {
        throw new Error('先选择导入记录 · Select an import receipt')
      }
      const id = selected.id
      try {
        await content(`migrations.${action}`, { id })
      } finally {
        await refreshMigrations()
      }
    })
    buttons()
  })
}
bindAction('migration-more', 'migration-status', async () => {
  if (selected && nextOffset !== null) {
    show(await content('migrations.get', { id: selected.id, offset: nextOffset }), true)
  }
})
element('migration-list').addEventListener(
  'change',
  () =>
    void runAction('migration-refresh', 'migration-status', () =>
      load(element('migration-list').value)
    )
)
