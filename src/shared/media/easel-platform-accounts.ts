import { z } from 'zod'
import { easelPublicationPlatforms } from './easel-publication'

export const easelAccountPlatformSchema = z.enum(easelPublicationPlatforms.map((item) => item.key))
const browserPlatform = easelAccountPlatformSchema.exclude(['xiaohongshu'])
const profileId = z.string().regex(/^[A-Za-z0-9_.:-]{1,180}$/)
const status = z.enum(['not_checked', 'logged_in', 'logged_out', 'unverifiable'])
export const easelAccountReadSchemas = [
  z.object({ operation: z.literal('accounts.list') }).strict(),
  z.object({ operation: z.literal('accounts.browser.check'), platform: browserPlatform }).strict(),
  z
    .object({
      operation: z.literal('accounts.auth.prepare'),
      platform: z.literal('xiaohongshu'),
      intent: z.enum(['check', 'login', 'logout'])
    })
    .strict()
] as const
export const easelAccountWriteSchemas = [
  z.object({ operation: z.literal('accounts.browser.open'), platform: browserPlatform }).strict(),
  z
    .object({
      operation: z.literal('accounts.browser.bind'),
      platform: browserPlatform,
      profileId: profileId.nullable()
    })
    .strict()
] as const
export const easelAccountReadSchema = z.discriminatedUnion('operation', easelAccountReadSchemas)
export const easelAccountWriteSchema = z.discriminatedUnion('operation', easelAccountWriteSchemas)
export const easelAccountRequestSchema = z.union([easelAccountReadSchema, easelAccountWriteSchema])
export type EaselAccountRequest = z.infer<typeof easelAccountRequestSchema>

export const easelAccountObservationSchema = z
  .object({
    status: status.exclude(['not_checked']),
    name: z.string().max(80),
    avatar: z.union([z.literal(''), z.string().max(2048).url().startsWith('https://')])
  })
  .strict()
export const easelAccountResultSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('platform_accounts'),
      items: z.array(
        z
          .object({
            platform: easelAccountPlatformSchema,
            name: z.string(),
            owner: z.enum(['studio_browser', 'shared_xhs_auth']),
            profileId: profileId.nullable(),
            profileAvailable: z.boolean(),
            status: z.literal('not_checked')
          })
          .strict()
      ),
      profiles: z.array(
        z
          .object({
            id: profileId,
            label: z.string(),
            scope: z.enum(['default', 'isolated', 'imported'])
          })
          .strict()
      )
    })
    .strict(),
  easelAccountObservationSchema
    .extend({
      kind: z.literal('account_session'),
      platform: browserPlatform,
      message: z.string().max(500),
      checkedAt: z.string().datetime()
    })
    .strict(),
  z
    .object({
      kind: z.literal('account_browser'),
      platform: browserPlatform,
      profileId,
      browserPageId: z.string().max(180),
      reused: z.boolean()
    })
    .strict(),
  z
    .object({
      kind: z.literal('account_binding'),
      platform: browserPlatform,
      profileId: profileId.nullable()
    })
    .strict(),
  z
    .object({
      kind: z.literal('account_auth_task'),
      platform: z.literal('xiaohongshu'),
      capabilityId: z.literal('skill:xhs-auth'),
      prompt: z.string().min(1).max(2400)
    })
    .strict()
])
export type EaselAccountResult = z.infer<typeof easelAccountResultSchema>
const selectors = z.array(z.string().max(2000))
export const easelAccountCatalogueSchema = z
  .object({
    platforms: z.array(
      z
        .object({
          platform: easelAccountPlatformSchema,
          name: z.string(),
          owner: z.enum(['studio_browser', 'shared_xhs_auth']),
          loginUrl: z.string(),
          allowedOrigins: z.array(z.string()),
          loginSelectors: selectors,
          logoutSelectors: selectors,
          nameSelectors: selectors,
          avatarSelectors: selectors
        })
        .strict()
    ),
    sourceHashes: z.record(z.string(), z.string().regex(/^[a-f0-9]{64}$/))
  })
  .strict()
export type EaselAccountPlatform = z.infer<typeof easelAccountCatalogueSchema>['platforms'][number]
