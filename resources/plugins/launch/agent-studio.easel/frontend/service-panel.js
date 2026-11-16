import { element, call, content, option, bindAction, runAction } from './panel-bridge.js'
import { easelStudioDoctorReadSchema } from '../../../../../src/shared/media/easel-studio-doctor.ts'

let configuration = null
async function request(action, params = {}) {
  const result = await call(action, params)
  if (!result.ok) {
    throw new Error(result.error || '配置操作失败 · Configuration failed')
  }
  return result.value
}
function node(tag, text) {
  const item = document.createElement(tag)
  if (text) {
    item.textContent = text
  }
  return item
}
function fieldEditor(field) {
  const box = node('div')
  box.dataset.serviceField = field.env
  const label = node('label', `${field.label}${field.required ? ' *' : ''}`)
  const input = node(field.choices.length ? 'select' : 'input')
  input.id = `service-${field.env}`
  if (field.choices.length) {
    input.append(option('', '未指定 · Not specified'))
    for (const choice of field.choices) {
      input.append(option(choice, choice))
    }
  } else {
    input.type = field.secret ? 'password' : 'text'
    input.autocomplete = 'off'
    input.maxLength = 4096
    input.placeholder =
      field.secret && field.configured ? '已设置；填写新值可替换 · Set; enter to replace' : ''
  }
  input.value = field.secret ? '' : field.value || ''
  label.append(input)
  const status = node('p', field.configured ? '已填写 · Configured' : '未填写 · Not configured')
  status.dataset.fieldStatus = field.env
  if (field.configuredVia && field.configuredVia !== field.env) {
    status.textContent += ` · ${field.configuredVia}`
  }
  const save = node('button', '保存本项 · Save field')
  save.id = `service-save-${field.env}`
  const clear = node('button', '清除本项 · Clear field')
  clear.id = `service-clear-${field.env}`
  const actions = node('div')
  actions.className = 'actions'
  actions.append(save, clear)
  async function update(value) {
    configuration = await request(
      field.secret ? 'easel.services.secret' : 'easel.services.update',
      { env: field.env, value }
    )
    renderFields()
  }
  save.addEventListener(
    'click',
    () =>
      void runAction(save.id, 'service-status', async () => {
        const value = input.value.trim()
        if (field.secret && !value) {
          throw new Error('请填写新密钥，或选择清除 · Enter a new key or choose Clear')
        }
        await update(value)
      })
  )
  clear.addEventListener(
    'click',
    () => void runAction(clear.id, 'service-status', () => update(''))
  )
  box.append(label, status, actions)
  return box
}
function renderFields() {
  const group = configuration?.groups.find((item) => item.skill === element('service-group').value)
  const fields = element('service-fields')
  fields.replaceChildren()
  if (!group) {
    return
  }
  element('service-readiness').textContent = group.configured
    ? '必填项齐全 · Required fields complete'
    : '缺少必填项 · Missing required fields'
  for (const field of group.settings) {
    fields.append(fieldEditor(field))
  }
  for (const provider of group.providers) {
    const section = node('section')
    section.append(node('h3', provider.name))
    for (const field of provider.keys) {
      section.append(fieldEditor(field))
    }
    fields.append(section)
  }
  if (group.skill === 'skill-wechat-publisher') {
    const check = node('button', '检查 API 凭证 · Check API credentials')
    check.id = 'wechat-account-check'
    const result = node(
      'p',
      '检查 API 凭证；浏览器登录和实时数据需另行连接 · API check; browser login and live data require separate connections'
    )
    result.id = 'wechat-account-result'
    result.setAttribute('role', 'status')
    check.addEventListener(
      'click',
      () =>
        void runAction(check.id, 'service-status', async () => {
          result.textContent = ''
          const connection = await content('accounts.wechat.check')
          result.textContent = `${connection.message}\n${connection.checkedAt}`
          result.setAttribute('role', connection.status === 'failed' ? 'alert' : 'status')
        })
    )
    fields.append(check, result)
  }
}
export async function refreshServices() {
  const selection = element('service-group')
  const current = selection.dataset.requestedSkill ?? selection.value
  configuration = await request('easel.services.read')
  const upstream = configuration.upstream
  if (upstream) {
    const check = upstream.lastCheck
    const compared = check && check.state !== 'failed' && check.from === upstream.commit
    const status = compared
      ? `落后官方 ${check.behind} 个提交 · ${check.behind} commits behind`
      : check?.state === 'failed'
        ? '最近检查失败 · Last check failed'
        : '尚未检查当前版本 · Current version not checked'
    element('easel-upstream-version').textContent =
      `内置 Easel · ${upstream.commit.slice(0, 8)} (${upstream.committedAt?.slice(0, 10) ?? '日期未知 · Unknown date'}) · ${status}${check ? ` · ${check.checkedAt}` : ''}`
  }
  delete selection.dataset.requestedSkill
  element('service-group').replaceChildren(
    ...configuration.groups.map((group) => option(group.skill, group.label))
  )
  if (configuration.groups.some((group) => group.skill === current)) {
    element('service-group').value = current
  }
  renderFields()
}
element('service-group').addEventListener('change', renderFields)
bindAction('service-refresh', 'service-status', refreshServices)
function environmentParameters() {
  const [selection, renderer] = element('environment-capability').value.split('|')
  const capabilities = selection.split(',')
  return {
    capabilities,
    ...(renderer ? { renderer } : {}),
    ...(capabilities.includes('asr.run')
      ? { model: element('environment-model').value.trim() }
      : {})
  }
}
bindAction('environment-check', 'environment-status', async () => {
  element('environment-result').textContent = ''
  const parameters = environmentParameters()
  const { capabilities } = parameters
  const result = await content('environment.check', parameters)
  element('environment-result').textContent = [
    `Python: ${result.pythonExecutable}`,
    ...(capabilities.includes('video.run') &&
    capabilities.includes('motion.render') &&
    !capabilities.includes('asr.run')
      ? ['ASR: 未选用，已跳过 · Not selected; skipped']
      : []),
    ...result.checks.map(
      (check) =>
        `${check.name}: ${check.status === 'passed' ? '检查通过 · Check passed' : '缺少依赖或检查失败 · Missing or failed'}\n${check.detail}`
    )
  ].join('\n\n')
  const failed = result.checks.filter((check) => check.status === 'failed').length
  element('environment-status').textContent = failed
    ? `${failed} 项依赖检查未通过 · ${failed} prerequisite checks failed`
    : '选定媒体依赖检查通过 · Selected prerequisites passed'
  element('environment-status').setAttribute('role', failed ? 'alert' : 'status')
})
bindAction('doctor-check', 'doctor-status', async () => {
  element('doctor-result').textContent = ''
  const systems = element('doctor-systems')
    .value.split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  const { operation, ...parameters } = easelStudioDoctorReadSchema.parse({
    operation: 'environment.doctor',
    systems,
    ...(element('doctor-media').checked
      ? { media: { operation: 'environment.check', ...environmentParameters() } }
      : {})
  })
  const result = await content(operation, parameters)
  element('doctor-result').textContent = [
    ...result.checks.map((check) => `${check.id}: ${check.status}\n${check.detail}`),
    ...result.agentStates.map(
      (row) =>
        `${row.system} (hook 缓存 · hook cache): ${row.states.join(', ') || '无此工作区的 hook 状态 · No scoped hook state'}`
    ),
    ...(result.media?.checks.map((check) => `${check.name}: ${check.status}\n${check.detail}`) ??
      [])
  ].join('\n\n')
  element('doctor-status').textContent =
    result.status === 'passed'
      ? '所选技术前提检查通过；未执行 Agent 业务或模型推理 · Selected checks passed; execution untested'
      : result.status === 'failed'
        ? '必要依赖检查未通过 · Required checks failed'
        : '部分宿主或服务无法核验；未判定进程退出 · Some facts unverifiable; process exit not inferred'
  element('doctor-status').setAttribute('role', result.status === 'passed' ? 'status' : 'alert')
})
