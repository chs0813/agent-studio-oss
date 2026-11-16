import { z } from 'zod'
import { easelProfileBuildFormSchema } from './easel-profile-build'

const name = z.string().min(1).max(180)
const text = z.string().max(1024 * 1024)
const sha = z.string().regex(/^sha256:[a-f0-9]{64}$/)
export const easelProfileListRequest = z
  .object({
    operation: z.literal('profiles.list'),
    offset: z.number().int().nonnegative().default(0)
  })
  .strict()
export const easelProfileFilesRequest = z
  .object({ operation: z.literal('profiles.files'), name })
  .strict()
export const easelProfileReadRequest = z
  .object({ operation: z.literal('profiles.readFile'), name, filename: name })
  .strict()
export const easelProfileContextRequest = z
  .object({ operation: z.literal('profiles.context'), name: name.optional() })
  .strict()
export const easelProfileDiffRequest = z
  .object({ operation: z.literal('profiles.diff'), name, otherName: name })
  .strict()
export const easelProfileCreateRequest = z
  .object({
    operation: z.literal('profiles.create'),
    name,
    form: easelProfileBuildFormSchema.optional()
  })
  .strict()
export const easelProfileBuildTaskRequest = z
  .object({
    operation: z.literal('profiles.buildTask'),
    name,
    form: easelProfileBuildFormSchema.optional()
  })
  .strict()
export const easelProfileSelectRequest = z
  .object({ operation: z.literal('profiles.select'), name: name.nullable() })
  .strict()
export const easelProfileDeleteRequest = z
  .object({ operation: z.literal('profiles.delete'), name })
  .strict()
export const easelProfileWriteRequest = z
  .object({ operation: z.literal('profiles.writeFile'), name, filename: name, content: text })
  .strict()
export const easelProfileMemoryRequest = z
  .object({
    operation: z.literal('profiles.memoryUpdate'),
    name,
    discovery: z.string().trim().min(1).max(16000),
    recommendation: z.string().trim().min(1).max(16000),
    dataSource: z.enum(['用户口述', '数据报告', '帖子反馈']).default('用户口述')
  })
  .strict()
export const easelProfileExportRequest = z
  .object({
    operation: z.literal('profiles.export'),
    name,
    outputPath: z.string().min(1).max(4096).optional()
  })
  .strict()
export const easelProfileReadRequests = [
  easelProfileListRequest,
  easelProfileFilesRequest,
  easelProfileReadRequest,
  easelProfileContextRequest,
  easelProfileBuildTaskRequest,
  easelProfileDiffRequest
] as const
export const easelProfileWriteRequests = [
  easelProfileCreateRequest,
  easelProfileSelectRequest,
  easelProfileDeleteRequest,
  easelProfileWriteRequest,
  easelProfileMemoryRequest,
  easelProfileExportRequest
] as const
export const easelProfileResults = [
  z
    .object({
      kind: z.literal('profile_memory'),
      name: z.string(),
      filename: z.literal('memory.md'),
      appended: z.boolean(),
      entry: z.string().nullable(),
      byteLength: z.number().int().nonnegative(),
      sha256: sha
    })
    .strict(),
  z
    .object({
      kind: z.literal('profile_export'),
      name: z.string(),
      output: z
        .object({ path: z.string(), byteLength: z.number().int().nonnegative(), sha256: sha })
        .strict()
    })
    .strict(),
  z
    .object({
      kind: z.literal('profile_diff'),
      name: z.string(),
      otherName: z.string(),
      fields: z.array(
        z
          .object({
            filename: z.string(),
            identical: z.boolean(),
            beforeSha256: sha.nullable(),
            afterSha256: sha.nullable(),
            diff: z.string()
          })
          .strict()
      )
    })
    .strict()
] as const
