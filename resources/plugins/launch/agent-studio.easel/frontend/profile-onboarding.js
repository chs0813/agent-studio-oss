import { element, content, bindAction } from './panel-bridge.js'

const fields = ['accountStage', 'direction', 'reason', 'goal', 'formats', 'likes', 'tone', 'avoid']
function form() {
  return {
    ...Object.fromEntries(
      fields.map((name) => [name, element(`profile-build-${name}`).value.trim()])
    ),
    platforms: [...document.querySelectorAll('[data-profile-platform]')]
      .filter((field) => field.checked)
      .map((field) => field.dataset.profilePlatform),
    links: Object.fromEntries(
      [...document.querySelectorAll('[data-profile-link]')]
        .filter((field) => field.value.trim())
        .map((field) => [field.dataset.profileLink, field.value.trim()])
    )
  }
}
export function bindProfileOnboarding(refreshProfiles) {
  bindAction('profile-build-baseline', 'profile-status', async () => {
    const name = element('profile-name').value.trim()
    await content('profiles.create', { name, form: form() })
    element('profile-name').value = ''
    await refreshProfiles(0, name)
    element('profile-status').textContent =
      '六维基线已保存；未分析字段保留待补充，可准备岗位完善任务 · Baseline saved; enhancement has not run'
  })
  bindAction('profile-build-task', 'profile-status', async () => {
    const name = element('profile-list').value
    if (!name) {
      throw new Error('请先选择已存在的画像 · Choose an existing profile')
    }
    await content('profiles.buildTask', { name, form: form() })
    element('profile-status').textContent =
      '完善草稿已准备；在已有岗位中检查后发送，进度在原生会话中查看 · Review and send in the role chat'
  })
}
