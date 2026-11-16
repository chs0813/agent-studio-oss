import { z } from 'zod'
import type { StudioOrganizationSnapshot } from './studio-organization-read'

export const StudioContactQuerySchema = z
  .object({
    /** What the work is, or a name, post, department or system; omit to list everyone briefly. */
    query: z.string().trim().min(1).max(200).optional(),
    projectId: z.string().trim().min(1).max(160).optional(),
    limit: z.number().int().min(1).max(5).optional()
  })
  .strict()
export type StudioContactQuery = z.infer<typeof StudioContactQuerySchema>

export type StudioContactCard = {
  agentId: string
  name: string
  system: string
  departments: string[]
  posts: { name: string; duties?: string }[]
  projects: (string | null)[]
  /** In this Room: write `@name`. Elsewhere: hand the work to one of its departments. */
  reach: { inRoom: true; mention: string } | { inRoom: false; viaDepartment: string | null }
}

const DUTIES_LIMIT = 160
const LIST_LIMIT = 50

function shorten(text: string | undefined): string | undefined {
  const value = text?.trim()
  if (!value) {
    return undefined
  }
  return value.length > DUTIES_LIMIT ? `${value.slice(0, DUTIES_LIMIT)}…` : value
}

/** Whitespace and punctuation split the query; each term is matched as a substring, so Chinese works. */
function terms(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[\s,，、;；/|]+/u)
    .filter((term) => term.length > 0)
}

/**
 * The contacts an Agent asks for: who does this work, and how to reach them. Cards are short on
 * purpose: an Agent reads them in its own context, so a match costs tokens, not a page.
 */
export function findStudioContacts(
  snapshot: StudioOrganizationSnapshot,
  request: StudioContactQuery,
  roomMemberIds: readonly string[]
): { directoryRevision: number; contacts: StudioContactCard[]; more: number } {
  const inRoom = new Set(roomMemberIds)
  const units = new Map(snapshot.organizationUnits.map((unit) => [unit.id, unit]))
  const roles = new Map(snapshot.roles.map((role) => [role.id, role]))
  const cards = snapshot.agents
    .filter((agent) => !agent.disabled)
    .filter(
      (agent) =>
        request.projectId === undefined ||
        agent.assignments.some(
          (entry) => entry.projectId === null || entry.projectId === request.projectId
        )
    )
    .map((agent) => {
      const posts = agent.assignments.flatMap((entry) =>
        entry.roleIds.flatMap((roleId) => {
          const role = roles.get(roleId)
          return role ? [{ role, duties: shorten(role.responsibilities) }] : []
        })
      )
      const departments = [
        ...new Set(
          posts.flatMap(({ role }) => {
            const unit = role.organizationUnitId ? units.get(role.organizationUnitId) : undefined
            return unit ? [unit.name] : []
          })
        )
      ]
      const card: StudioContactCard = {
        agentId: agent.agentId,
        name: agent.displayName,
        system: agent.system,
        departments,
        posts: posts.map(({ role, duties }) => ({
          name: role.name,
          ...(duties ? { duties } : {})
        })),
        projects: [...new Set(agent.assignments.map((entry) => entry.projectId))],
        reach: inRoom.has(agent.agentId)
          ? { inRoom: true, mention: `@${agent.displayName}` }
          : { inRoom: false, viaDepartment: departments[0] ?? null }
      }
      return card
    })
  if (!request.query) {
    const brief = cards.map(({ posts, ...card }) => ({
      ...card,
      posts: posts.map(({ name }) => ({ name }))
    }))
    return {
      directoryRevision: snapshot.directoryRevision,
      contacts: brief.slice(0, LIST_LIMIT),
      more: Math.max(0, brief.length - LIST_LIMIT)
    }
  }
  const wanted = terms(request.query)
  const score = (card: StudioContactCard): number =>
    wanted.reduce((total, term) => {
      const hit = (value: string | undefined, weight: number) =>
        value?.toLowerCase().includes(term) ? weight : 0
      return (
        total +
        hit(card.name, 5) +
        Math.max(0, ...card.posts.map((post) => hit(post.name, 4))) +
        Math.max(0, ...card.departments.map((name) => hit(name, 3))) +
        Math.max(0, ...card.posts.map((post) => hit(post.duties, 2))) +
        hit(card.system, 1)
      )
    }, 0)
  const ranked = cards
    .map((card) => ({ card, score: score(card) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score)
  const limit = request.limit ?? 3
  return {
    directoryRevision: snapshot.directoryRevision,
    contacts: ranked.slice(0, limit).map((entry) => entry.card),
    more: Math.max(0, ranked.length - limit)
  }
}
