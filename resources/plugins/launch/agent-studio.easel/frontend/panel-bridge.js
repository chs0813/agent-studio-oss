import { easelProductionTimeoutMs } from '../../../../../src/shared/media/easel-production-timeouts.ts'
import { easelImageTimeoutMs } from '../../../../../src/shared/media/easel-image-timeouts.ts'
import { easelContentReadSchema } from '../../../../../src/shared/media/easel-content-requests.ts'
const readOperations = new Set(
  easelContentReadSchema.options.map((schema) => schema.shape.operation.value)
)
let sequence = 0
const pending = new Map()
window.addEventListener('message', (event) => {
  if (event.source !== window.parent) {
    return
  }
  const data = event.data
  if (!data || data.type !== 'orca-panel-action-result') {
    return
  }
  const request = pending.get(data.requestId)
  if (!request) {
    return
  }
  pending.delete(data.requestId)
  clearTimeout(request.timer)
  request.resolve(data)
})

export function call(action, params = {}) {
  // The long content export host deadline is 90s; leave time for its final IPC reply.
  const productionMs =
    action === 'content.write'
      ? easelProductionTimeoutMs(params)
      : action === 'images.process'
        ? easelImageTimeoutMs(params)
        : ['images.resize', 'images.enhance'].includes(action)
          ? easelImageTimeoutMs({ operation: action.split('.')[1] })
          : null
  const timeoutMs =
    productionMs !== null
      ? productionMs + 15000
      : action === 'content.write' &&
          ['infographic.render', 'data-report.run', 'charts.render', 'cards.run'].includes(
            params?.operation
          )
        ? 105000
        : 45000
  return new Promise((resolve) => {
    const requestId = `easel-${++sequence}`
    const timer = setTimeout(() => {
      pending.delete(requestId)
      resolve({
        ok: false,
        error: '暂未收到结果，请核对文件后重试。No result received; check files before retrying.'
      })
    }, timeoutMs)
    pending.set(requestId, { resolve, timer })
    window.parent.postMessage({ type: 'orca-panel-action', requestId, action, params }, '*')
  })
}

export const element = (id) => document.getElementById(id)
export async function content(operation, params = {}) {
  const read = readOperations.has(operation)
  const result = await call(read ? 'content.read' : 'content.write', { operation, ...params })
  if (!result.ok) {
    throw new Error(result.error || '操作失败 · Operation failed')
  }
  return result.value.value
}
export function bindAction(id, statusId, handler) {
  element(id).addEventListener('click', () => void runAction(id, statusId, handler))
}
export async function runAction(id, statusId, handler) {
  const button = element(id)
  const status = element(statusId)
  button.disabled = true
  status.setAttribute('role', 'status')
  status.textContent = '处理中… Processing…'
  try {
    await handler()
    if (status.textContent === '处理中… Processing…') {
      status.textContent = '已完成 · Done'
    }
  } catch (error) {
    status.setAttribute('role', 'alert')
    status.textContent = error.message
  } finally {
    button.disabled = false
  }
}
export function option(value, label) {
  const node = document.createElement('option')
  node.value = value
  node.textContent = label
  return node
}
