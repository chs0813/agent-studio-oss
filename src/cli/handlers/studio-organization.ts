import type { CommandHandler } from '../dispatch'
import { getRequiredStringFlag, getOptionalStringFlag } from '../flags'

/** CLI operator reads share the desktop owner; no Agent identity is accepted from arguments. */
export const STUDIO_ORGANIZATION_HANDLERS: Record<string, CommandHandler> = {
  'studio organization show': async ({ client }) => {
    const reply = await client.call('studio.organization.read', {})
    console.log(JSON.stringify(reply.result, null, 2))
  },
  'studio role resolve': async ({ client, flags }) => {
    const roleId = getRequiredStringFlag(flags, 'role-id')
    const projectId = getOptionalStringFlag(flags, 'project-id')
    const reply = await client.call('studio.organization.resolveRole', {
      roleId,
      ...(projectId ? { projectId } : {})
    })
    console.log(JSON.stringify(reply.result, null, 2))
  }
}
