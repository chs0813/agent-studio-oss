import { easelBatchWriteSchema } from '../../../../../src/shared/media/easel-batch.ts'
import { element } from './panel-bridge.js'

export function batchRequest() {
  const text = (id) => element(id).value.trim()
  let parameters
  try {
    parameters = JSON.parse(text('ba-parameters') || '{}')
  } catch {
    throw new Error('参数需要 JSON 对象 · Parameters must be a JSON object')
  }
  const media = text('ba-media')
  return easelBatchWriteSchema.parse({
    operation: 'batch.run',
    mode: text('ba-mode'),
    media,
    action: { image: 'resize', video: 'aspect', audio: 'normalize' }[media],
    inputDirectory: text('ba-input'),
    parameters,
    ...(text('ba-output') ? { outputDirectory: text('ba-output') } : {})
  })
}
