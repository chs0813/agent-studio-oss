import { element, call, content, bindAction, option } from './panel-bridge.js'
import { emptyDraft, platforms } from './publication-draft.js'

let sequence = 0
function text(root, tag, value) {
  const node = document.createElement(tag)
  node.textContent = value
  root.append(node)
  return node
}
async function accounts(current) {
  const count = element('dashboard-accounts-count')
  try {
    const result = await call('easel.accounts.read', { operation: 'accounts.list' })
    if (!result.ok) {
      throw new Error('Account owner unavailable')
    }
    const observations = await Promise.all(
      result.value.items.map(async (account) => {
        if (account.owner !== 'studio_browser') {
          return 'unverifiable'
        }
        try {
          const checked = await call('easel.accounts.read', {
            operation: 'accounts.browser.check',
            platform: account.platform
          })
          return checked.ok ? checked.value.status : 'unverifiable'
        } catch {
          return 'unverifiable'
        }
      })
    )
    if (current === sequence) {
      count.textContent = `${observations.filter((value) => value === 'logged_in').length} 已核实登录 · ${observations.filter((value) => value !== 'logged_in' && value !== 'logged_out').length} 未知；小红书以共享认证岗位报告为准`
    }
  } catch {
    if (current === sequence) {
      count.textContent = '身份未知，请到账号页检查'
    }
  }
}
async function reports(current) {
  const root = element('dashboard-platform-reports')
  root.replaceChildren()
  try {
    const result = await content('publication.reports')
    if (current !== sequence) {
      return
    }
    if (result.truncated || result.unreadable) {
      text(root, 'p', '部分目录超出扫描范围或报告无法读取，请到产物页核对；下方不代表全部历史。')
    }
    if (!result.items.length) {
      text(root, 'p', '暂无已完成平台回读。先准备并执行岗位任务，再读取报告；缺失指标保持未知。')
    }
    for (const item of result.items) {
      const row = document.createElement('article')
      const names = item.platforms.map((key) => platforms.find((p) => p.key === key)?.label || key)
      text(row, 'h4', names.join(' / '))
      text(row, 'p', `报告写入：${item.recordedAt} · ${item.resultPath}`)
      text(row, 'pre', item.preview)
      const open = text(row, 'button', '查看完整报告文件')
      open.type = 'button'
      open.addEventListener('click', () => {
        void content('outputs.viewer', { path: item.resultPath }).catch((error) => {
          element('dashboard-status').textContent = error.message
        })
      })
      root.append(row)
    }
  } catch {
    if (current === sequence) {
      text(root, 'p', '回读报告读取失败，请到产物页核对。')
    }
  }
}
export async function refreshPlatformData() {
  const current = ++sequence
  await Promise.all([accounts(current), reports(current)])
}
for (const platform of platforms) {
  element('dashboard-platform-choice').append(option(platform.key, platform.label))
}
bindAction('dashboard-platform-collect', 'dashboard-status', async () => {
  await content('publication.prepare', {
    mode: 'readback',
    draft: { ...emptyDraft(), platforms: [element('dashboard-platform-choice').value] }
  })
  element('dashboard-status').textContent =
    '已准备只读平台采集岗位草稿，请检查后执行；完成后读取回读报告。'
})
bindAction('dashboard-platform-refresh', 'dashboard-status', refreshPlatformData)
