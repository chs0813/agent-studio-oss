import { easelBatchInputSchema } from '../../shared/media/easel-batch'
import { z } from 'zod'

export const easelBatchTool = {
  name: 'easel_batch',
  description:
    'Preview a flat workspace directory or run up to 50 files serially: image resize, video aspect, audio normalize. Delegates to the existing selected media implementations; outputs must use a new outputs directory. Partial/rejected results retain individual failures and successful artifacts in workspace production records. No retry, overwrite, scheduling or publishing. Credentials and external paths are not accepted.',
  inputSchema: z.toJSONSchema(easelBatchInputSchema, { io: 'input' })
}
export function parseEaselBatchRequest(value: unknown) {
  return { ...easelBatchInputSchema.parse(value), operation: 'batch.run' as const }
}
