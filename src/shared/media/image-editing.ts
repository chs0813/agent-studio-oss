import { z } from 'zod'

const path = z.string().min(1).max(4096)
const dimension = z.number().int().positive().max(16384)
const quality = z.number().int().min(1).max(100).default(90)
const color = z.string().min(1).max(128)
const output = { outputPath: path, quality }
const single = { inputPath: path, ...output }
const ratio = z
  .string()
  .min(1)
  .max(64)
  .refine((value) => {
    const parts = value.split(':').map(Number)
    return (
      parts.length <= 2 &&
      parts.every((part) => Number.isFinite(part) && part > 0) &&
      Number.isFinite(parts[0] / (parts[1] ?? 1))
    )
  }, 'use a positive ratio such as 9:16')

export const imageEditingRequestSchemas = [
  z
    .object({
      ...single,
      operation: z.literal('crop'),
      box: z
        .tuple([
          z.number().int().nonnegative(),
          z.number().int().nonnegative(),
          z.number().int().positive(),
          z.number().int().positive()
        ])
        .optional(),
      width: dimension.optional(),
      height: dimension.optional()
    })
    .strict()
    .refine(
      (value) =>
        value.box
          ? value.box[0] < value.box[2] &&
            value.box[1] < value.box[3] &&
            value.box[2] - value.box[0] <= 16384 &&
            value.box[3] - value.box[1] <= 16384
          : value.width !== undefined && value.height !== undefined,
      'use an ordered crop box or both width and height'
    ),
  z
    .object({ ...single, operation: z.literal('pad'), ratio, background: color.default('#ffffff') })
    .strict(),
  z
    .object({
      ...single,
      operation: z.literal('convert'),
      format: z.enum(['png', 'jpg', 'jpeg', 'webp'])
    })
    .strict()
    .refine(
      (value) =>
        value.outputPath.toLowerCase().endsWith(`.${value.format}`) ||
        (['jpg', 'jpeg'].includes(value.format) && /\.jpe?g$/i.test(value.outputPath)),
      'output extension must match the conversion format'
    ),
  z
    .object({
      ...single,
      operation: z.literal('compress'),
      quality: z.number().int().min(1).max(100).default(85),
      maxKb: z.number().int().positive().max(1048576).optional()
    })
    .strict()
    .refine(
      (value) =>
        /\.(jpe?g|webp)$/i.test(value.outputPath) &&
        (value.maxKb === undefined || value.quality >= 10),
      'use jpg/webp; target size compression requires starting quality of at least 10'
    ),
  z
    .object({
      ...single,
      operation: z.literal('watermark'),
      text: z.string().min(1).max(4096).optional(),
      imagePath: path.optional(),
      fontPath: path.optional(),
      position: z
        .enum(['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center'])
        .default('bottom-right'),
      opacity: z.number().min(0).max(1).default(0.5),
      size: dimension.default(36),
      margin: z.number().int().nonnegative().max(16384).default(24),
      color: color.default('#ffffff'),
      scale: z.number().positive().max(100).default(1)
    })
    .strict()
    .refine(
      (value) => value.text !== undefined || value.imagePath !== undefined,
      'specify text or a watermark image'
    ),
  z
    .object({
      ...single,
      operation: z.literal('round'),
      radius: z.number().int().nonnegative().max(16384).default(40),
      radiusPercent: z.number().min(0).max(100).optional()
    })
    .strict()
    .refine((value) => /\.png$/i.test(value.outputPath), 'rounded corners require PNG'),
  z
    .object({
      ...output,
      operation: z.literal('collage'),
      inputPaths: z.array(path).min(1).max(64),
      mode: z.enum(['horizontal', 'vertical']).optional(),
      grid: z
        .string()
        .regex(/^[1-9]\d?x[1-9]\d?$/)
        .optional(),
      gap: z.number().int().nonnegative().max(16384).default(8),
      background: color.default('#ffffff'),
      cellWidth: dimension.optional(),
      cellHeight: dimension.optional()
    })
    .strict()
    .refine(
      (value) => value.grid !== undefined || value.mode !== undefined,
      'specify horizontal, vertical or a grid'
    ),
  z
    .object({
      operation: z.literal('photo-collage'),
      outputPath: path,
      inputPaths: z.array(path).min(2).max(4),
      layout: z.enum(['2v', '2h', '3', '4']),
      width: dimension.default(900),
      height: dimension.default(1200),
      gap: z.number().int().nonnegative().max(16384).default(12),
      background: z
        .string()
        .regex(/^#[a-fA-F0-9]{6}$/)
        .default('#FFFFFF')
    })
    .strict()
    .refine(
      (value) =>
        value.inputPaths.length === (value.layout === '3' ? 3 : value.layout === '4' ? 4 : 2),
      'photo layout requires its exact input count'
    ),
  z
    .object({
      operation: z.literal('photo-text'),
      inputPath: path,
      outputPath: path,
      text: z
        .string()
        .min(1)
        .max(4000)
        .refine((value) => value.trim().length > 0, 'provide photo text'),
      position: z.enum(['top', 'center', 'bottom']).default('bottom'),
      size: dimension.default(72),
      padding: z.number().int().nonnegative().max(16384).default(48),
      color: z
        .string()
        .regex(/^#?[a-fA-F0-9]{6}(?:[a-fA-F0-9]{2})?$/)
        .default('#FFFFFF'),
      background: z
        .string()
        .regex(/^(?:#?[a-fA-F0-9]{6}(?:[a-fA-F0-9]{2})?)?$/)
        .default('#000000AA'),
      fit: z
        .string()
        .max(64)
        .regex(/^(?:[1-9]\d*[:xX][1-9]\d*)?$/)
        .default('3:4'),
      fontPath: path.optional()
    })
    .strict(),
  z.object({ ...single, operation: z.literal('thumbnail'), size: dimension.default(256) }).strict()
] as const
