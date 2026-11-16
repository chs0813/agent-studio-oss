import { z } from 'zod'
import { productionRawSha, productionTools } from './easel-production-result-fields'
import { easelReframeMediaInfoSchema } from './easel-reframe'

const path = z.string().min(1).max(4096)
const rectangle = z
  .object({
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    width: z.number().int().positive(),
    height: z.number().int().positive()
  })
  .strict()
const videoFields = {
  inputPath: path,
  leftMouth: rectangle.optional(),
  rightMouth: rectangle.optional(),
  leftTile: rectangle.optional(),
  rightTile: rectangle.optional(),
  outputPath: path.optional(),
  topic: z.string().min(1).max(160).optional()
}
const pairs = ['leftMouth', 'rightMouth', 'leftTile', 'rightTile'] as const
function checkPairs(value: z.infer<typeof probe>, context: z.RefinementCtx): void {
  for (const [left, right] of [
    ['leftMouth', 'rightMouth'],
    ['leftTile', 'rightTile']
  ] as const) {
    if (Boolean(value[left]) !== Boolean(value[right])) {
      context.addIssue({
        code: 'custom',
        message: 'Supply both actual left/right ROIs',
        path: [left]
      })
    }
  }
}
const probe = z.object({ mode: z.literal('probe'), ...videoFields }).strict()
export const easelClipifyProbeInputSchema = probe.superRefine(checkPairs)
const render = z
  .object({
    mode: z.literal('render'),
    ...videoFields,
    format: z.enum(['9:16', '16:9', '1:1']),
    layout: z.enum(['center', 'pan', 'split']),
    transcriptPath: path.optional(),
    style: z.enum(['opus', 'karaoke', 'minimal']).optional(),
    minDuration: z.number().positive().optional()
  })
  .strict()
export const easelClipifyRenderInputSchema = render.superRefine((value, context) => {
  checkPairs({ ...value, mode: 'probe' }, context)
  const fail = (message: string): void => context.addIssue({ code: 'custom', message })
  if (
    value.layout !== 'center' &&
    (value.format !== '9:16' || !value.leftMouth || !value.rightMouth)
  ) {
    fail('Original pan/split requires 9:16 and both actual mouth ROIs')
  }
  if (value.layout === 'split' && (!value.leftTile || !value.rightTile)) {
    fail('Split requires both actual face tile crops')
  }
  if (value.layout !== 'split' && (value.leftTile || value.rightTile)) {
    fail('Face tile crops apply only to split')
  }
  if (
    value.layout === 'center' &&
    (pairs.some((key) => value[key]) || value.minDuration !== undefined)
  ) {
    fail('Center does not use speaker ROIs/dwell')
  }
  if (Boolean(value.transcriptPath) !== Boolean(value.style)) {
    fail('Actual local word JSON and the selected subtitle style must be provided together')
  }
})

export const easelClipifyVideoResultFields = {
  runtimeTools: productionTools.optional(),
  inputInfo: easelReframeMediaInfoSchema.optional(),
  outputInfo: easelReframeMediaInfoSchema.optional(),
  timing: z
    .object({
      videoStartOffsetSeconds: z.number().nonnegative(),
      audioStartOffsetsSeconds: z.array(z.number().nonnegative())
    })
    .strict()
    .optional(),
  geometry: z
    .object({
      displayWidth: z.number().int().positive(),
      displayHeight: z.number().int().positive(),
      outputWidth: z.number().int().positive().optional(),
      outputHeight: z.number().int().positive().optional(),
      leftMouth: rectangle.optional(),
      rightMouth: rectangle.optional(),
      leftTile: rectangle.optional(),
      rightTile: rectangle.optional(),
      cropWidth: z.number().int().positive().optional(),
      cropHeight: z.number().int().positive().optional(),
      cropX: z.number().int().nonnegative().optional(),
      cropY: z.number().int().nonnegative().optional(),
      leftX: z.number().int().nonnegative().optional(),
      rightX: z.number().int().nonnegative().optional()
    })
    .strict()
    .optional(),
  motionSummary: z
    .object({
      sampleCount: z.number().int().positive(),
      motionTieFallback: z.boolean(),
      detectedSceneCuts: z.number().int().nonnegative(),
      timelineDurationSeconds: z.number().positive(),
      method: z.literal('normalized-30fps-ROI')
    })
    .strict()
    .optional(),
  renderFonts: z
    .array(
      z
        .object({
          path: z.string(),
          sha256: productionRawSha,
          fontFamily: z.string(),
          requestedFamily: z.string(),
          fallback: z.boolean()
        })
        .strict()
    )
    .optional()
}
