import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { WorkBuddyLanguage } from '../../shared/workbuddy-expert'

export type LocalizedText = Partial<Record<WorkBuddyLanguage, string>>

const Localized = z.object({ zh: z.string().optional(), en: z.string().optional() })
const ManifestEntry = z.object({
  expertType: z.string().optional(),
  agentName: z.string().optional(),
  plugin: z.string().optional(),
  profession: Localized.optional(),
  description: Localized.optional(),
  members: z.array(z.object({ id: z.string(), profession: Localized.optional() })).optional()
})

/** WorkBuddy's own bilingual expert catalog, as its expert store shows it. */
export type WorkBuddyExpertManifest = {
  /** By agent name: the expert's title and description. */
  agents: Map<string, { name: LocalizedText; description: LocalizedText }>
  /** By plugin: what the team does. */
  teams: Map<string, LocalizedText>
  /** By `plugin/agent`: a team member's title. */
  members: Map<string, LocalizedText>
}

/**
 * Read the catalog WorkBuddy caches for its expert store. It carries Chinese and English text for
 * experts whose own files are English only. A missing or unreadable catalog yields empty maps.
 */
export async function readWorkBuddyExpertManifest(
  providerHome: string
): Promise<WorkBuddyExpertManifest> {
  const manifest: WorkBuddyExpertManifest = {
    agents: new Map(),
    teams: new Map(),
    members: new Map()
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(
      await readFile(join(providerHome, 'app', 'cache', 'experts', 'manifest.json'), 'utf8')
    )
  } catch {
    return manifest
  }
  const list = z.object({ experts: z.array(z.unknown()) }).safeParse(parsed)
  for (const raw of list.success ? list.data.experts : []) {
    const entry = ManifestEntry.safeParse(raw)
    if (!entry.success) {
      continue
    }
    const { expertType, agentName, plugin, profession, description, members } = entry.data
    if (expertType === 'team') {
      if (plugin && description) {
        manifest.teams.set(plugin, description)
      }
      for (const member of plugin ? (members ?? []) : []) {
        if (member.profession) {
          manifest.members.set(`${plugin}/${member.id}`, member.profession)
        }
      }
    } else if (agentName) {
      manifest.agents.set(agentName, { name: profession ?? {}, description: description ?? {} })
    }
  }
  return manifest
}
