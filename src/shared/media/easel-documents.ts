import { z } from 'zod'

export const easelDocumentWriteSchema = z
  .object({
    operation: z.literal('documents.convert'),
    inputPath: z.string().min(1).max(4000),
    outputPath: z.string().min(1).max(4000),
    format: z.enum(['html', 'pdf', 'png']).optional(),
    title: z.string().max(1000).optional(),
    width: z.number().int().min(320).max(4096).default(800),
    pageWidth: z.number().int().min(320).max(4096).default(760)
  })
  .strict()
const integer = z.number().int().nonnegative()
const sha = z.string().regex(/^sha256:[a-f0-9]{64}$/)
export const easelDocumentResultSchema = z
  .object({
    kind: z.literal('document_export'),
    format: z.enum(['html', 'pdf', 'png']),
    inputPath: z.string(),
    inputSha256: sha,
    file: z
      .object({
        path: z.string(),
        byteLength: integer,
        sha256: sha,
        mediaType: z.enum(['text/html', 'application/pdf', 'image/png'])
      })
      .strict(),
    width: integer,
    pageWidth: integer,
    deviceScaleFactor: z.union([z.literal(1), z.literal(2)]),
    images: integer,
    embeddedImages: integer
  })
  .strict()
