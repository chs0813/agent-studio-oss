import {
  easelContentWriteSchema,
  type EaselContentRequest
} from '../../shared/media/easel-content-requests'
import type { EaselExecutionContext } from './easel-module-execution'
import type { EaselOutputPreviewReader } from './easel-output-directory'

export async function prepareEaselBreakdownWrite(
  input: { readOutputPreview?: EaselOutputPreviewReader },
  context: EaselExecutionContext,
  request: EaselContentRequest
): Promise<EaselContentRequest> {
  if (request.operation !== 'breakdown.saveIdea') {
    return request
  }
  if (!input.readOutputPreview) {
    throw new Error('The execution host report reader is unavailable')
  }
  const report = await input.readOutputPreview(context, request.reportPath)
  if (report.isBinary || report.isImage || !report.content.trim()) {
    throw new Error('Select a nonempty text breakdown report')
  }
  return easelContentWriteSchema.parse({
    operation: 'ideas.create',
    title: `拆解模板：${request.input.trim().split(/\r?\n/, 1)[0].slice(0, 24)}`,
    note: report.content,
    source: '爆款拆解',
    status: 'pending'
  })
}
