import { content, element } from './panel-bridge.js'
import { productionRequest } from './production-requests.js'
import { refreshProductionResults, showProductionResult } from './production-results.js'

const formGuidance = {
  im: '请填写提示词，并按当前模式补齐原图、蒙版与新的输出路径。',
  av: '请填写镜头描述，并检查参考图片、服务、时长与画幅。',
  sc: '请填写目标时长和内容要点；校验模式还需提供脚本路径。',
  hf: '请填写工程目录和新的输出路径，并按当前模式检查帧号或渲染参数。',
  vg: '请填写项目目录和新的报告路径，并至少选择一项质量检查。',
  sh: '请按表单示例补齐镜头列表、素材路径与时间参数。',
  sv: '请填写内容要点和目标时长；组装模式还需提供分镜与新的输出路径。',
  ba: '请按当前模式填写输入目录、新的输出目录和处理参数。',
  xh: '请按当前操作补齐主题、原稿或元数据路径，并检查素材参数。'
}

function wire(prefix) {
  let running = false
  const button = element(`${prefix}-submit`)
  const status = element(`${prefix}-message`)
  const report = () => {
    if (running) {
      return
    }
    if (prefix === 'sv') {
      const preparing = element('sv-mode').value === 'prepare'
      element('sv-preparation-fields').hidden = !preparing
      element('sv-assembly-fields').hidden = preparing
    }
    if (prefix === 'hf') {
      const extracting = element('hf-mode').value === 'frames'
      element('hf-remotion-fields').hidden =
        !extracting && element('hf-renderer').value !== 'remotion'
      element('hf-renderer-choice').hidden = extracting
      element('hf-video-output').hidden = extracting
      element('hf-video-quality').hidden = extracting
      element('hf-video-fps').hidden = extracting
      element('hf-frames-fields').hidden = !extracting
      button.textContent = extracting
        ? '抽取精确帧 · Extract exact frames'
        : '检查并渲染 · Check and render'
    }
    try {
      productionRequest(prefix)
      button.disabled = false
      status.textContent = '表单校验通过 · Form valid'
      status.setAttribute('role', 'status')
    } catch (error) {
      button.disabled = true
      status.textContent = error.issues ? formGuidance[prefix] : error.message
      status.setAttribute('role', 'alert')
    }
  }
  for (const node of document.querySelectorAll(
    `#production-panel input[id^="${prefix}-"], #production-panel textarea[id^="${prefix}-"], #production-panel select[id^="${prefix}-"]`
  )) {
    node.addEventListener('input', report)
    node.addEventListener('change', report)
  }
  button.addEventListener('click', async (event) => {
    event.preventDefault()
    if (running) {
      return
    }
    let request
    try {
      request = productionRequest(prefix)
    } catch {
      report()
      return
    }
    element('production-result').replaceChildren()
    element('production-details').textContent = ''
    element('production-prompt').hidden = true
    running = true
    button.disabled = true
    status.textContent = '正在执行，请等待 · Running'
    try {
      const { operation, ...params } = request
      const value = await content(operation, params)
      await showProductionResult(value)
      status.textContent = ['script_task', 'skill_task'].includes(value.kind)
        ? '任务已准备，选择岗位 Agent 运行 · Task prepared; choose a role Agent to run'
        : value.kind === 'script_check' && value.status === 'failed'
          ? '校验未通过，结果已保存 · Validation failed; result saved'
          : value.kind === 'xhs_note' && value.mode === 'check'
            ? '校验完成，尚未生成图文包 · Check only'
            : value.kind === 'batch' && value.mode === 'preview'
              ? '输入预览完成，尚未处理文件 · Preview only'
              : '结果已保存到当前工作区 · Result saved to this workspace'
      await refreshProductionResults()
    } catch (error) {
      status.textContent = error.message
      status.setAttribute('role', 'alert')
    } finally {
      running = false
      button.disabled = false
    }
  })
  report()
  return report
}
export const shortVideoReport = wire('sv')
export const imageReport = wire('im')
export const aiVideoReport = wire('av')
export const scriptReport = wire('sc')

export const batchReport = wire('ba')

export const xhsNoteReport = wire('xh')
export const motionReport = wire('hf')

export const videoGatesReport = wire('vg')
