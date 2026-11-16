import { element, call, option, runAction, bindAction } from './panel-bridge.js'

const observations = new Map()
function node(tag, text) {
  const item = document.createElement(tag)
  if (text) {
    item.textContent = text
  }
  return item
}
async function request(operation, params = {}, write = false) {
  const result = await call(write ? 'easel.accounts.write' : 'easel.accounts.read', {
    operation,
    ...params
  })
  if (!result.ok) {
    throw new Error(result.error || '账号操作失败 · Account operation failed')
  }
  return result.value
}
function action(id, text, handler) {
  const button = node('button', text)
  button.id = id
  button.addEventListener('click', () => void runAction(id, 'account-status', handler))
  return button
}
export async function refreshAccounts() {
  const result = await request('accounts.list')
  const list = element('account-list')
  list.replaceChildren()
  for (const account of result.items) {
    const row = node('section')
    row.dataset.accountPlatform = account.platform
    row.append(node('h3', account.name))
    const status = node('p', '登录状态未检查 · Session not checked')
    status.dataset.accountSession = account.platform
    status.setAttribute('role', 'status')
    const observation = observations.get(account.platform)
    if (observation?.profileId === account.profileId) {
      status.textContent = observation.text
    }
    if (account.owner === 'shared_xhs_auth') {
      row.append(
        node(
          'p',
          '使用共享 xhs-auth，认证过程在岗位会话中完成 · Shared XHS authentication runs in the role chat'
        )
      )
      for (const [intent, label] of [
        ['login', '准备登录 · Prepare login'],
        ['check', '准备身份检查 · Prepare identity check'],
        ['logout', '准备退出登录 · Prepare logout']
      ]) {
        row.append(
          action(`account-xhs-${intent}`, label, async () => {
            await request('accounts.auth.prepare', { platform: account.platform, intent })
            status.textContent =
              '认证任务草稿已准备，请在岗位会话检查后发送 · Review and send the authentication draft'
          })
        )
      }
    } else {
      const label = node('label', '浏览器会话（选中后绑定）· Browser profile')
      const selection = node('select')
      selection.id = `account-${account.platform}-profile`
      selection.append(option('', '新建隔离会话 · Create isolated profile'))
      for (const profile of result.profiles) {
        selection.append(option(profile.id, profile.label))
      }
      if (account.profileAvailable) {
        selection.value = account.profileId
      }
      label.append(selection)
      const bind = action(
        `account-${account.platform}-bind`,
        '使用所选会话 · Bind profile',
        async () => {
          await request(
            'accounts.browser.bind',
            { platform: account.platform, profileId: selection.value || null },
            true
          )
          observations.delete(account.platform)
          await refreshAccounts()
        }
      )
      const open = action(
        `account-${account.platform}-open`,
        '打开/继续登录 · Open login',
        async () => {
          await request('accounts.browser.open', { platform: account.platform }, true)
          await refreshAccounts()
          element('account-status').textContent =
            '登录页面已打开；完成后检查身份 · Complete login, then check identity'
        }
      )
      const check = action(
        `account-${account.platform}-check`,
        '检查当前身份 · Check identity',
        async () => {
          const value = await request('accounts.browser.check', { platform: account.platform })
          const text = [value.message, value.name, value.checkedAt].filter(Boolean).join('\n')
          observations.set(account.platform, { profileId: account.profileId, text })
          status.textContent = text
          status.setAttribute('role', value.status === 'unverifiable' ? 'alert' : 'status')
          row.querySelector('[data-account-avatar]')?.remove()
          if (value.status === 'logged_in' && value.avatar) {
            const image = node('img')
            image.dataset.accountAvatar = account.platform
            image.src = value.avatar
            image.alt = value.name || account.name
            image.width = 40
            image.height = 40
            row.append(image)
          }
        }
      )
      const logout = action(
        `account-${account.platform}-logout`,
        '在平台页退出登录 · Sign out on platform',
        async () => {
          await request('accounts.browser.open', { platform: account.platform }, true)
          observations.delete(account.platform)
          status.textContent =
            '请在平台账号菜单退出登录；完成后检查身份。打开页面不会自动清除登录。'
        }
      )
      row.append(label, bind, open, check, logout)
      if (account.profileId && !account.profileAvailable) {
        status.textContent =
          '原会话已移除，请选择并绑定已有或新建会话 · Choose an existing or new profile'
      }
    }
    if (account.platform === 'wechat-oa') {
      row.append(
        action('account-wechat-api', '配置/检查 API 凭证 · Configure API credentials', async () => {
          element('service-group').dataset.requestedSkill = 'skill-wechat-publisher'
          document.querySelector('[data-tab="services"]')?.click()
        })
      )
      row.append(
        node(
          'p',
          '公众号 API 凭证与后台浏览器登录分别检查 · API credentials and browser session are checked separately'
        )
      )
    }
    row.append(status)
    list.append(row)
  }
}
bindAction('account-refresh', 'account-status', refreshAccounts)
