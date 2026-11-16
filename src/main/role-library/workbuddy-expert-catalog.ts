import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { WorkBuddyExpert, WorkBuddyLanguage } from '../../shared/workbuddy-expert'
import { WORKBUDDY_EXPERT_ZH, WORKBUDDY_TEAM_ZH } from './workbuddy-expert-zh'
import {
  readWorkBuddyExpertManifest,
  type LocalizedText,
  type WorkBuddyExpertManifest
} from './workbuddy-expert-manifest'
import { parseFrontMatter, type FrontMatterValue } from './workbuddy-front-matter'

/** Marketplaces that hold experts and expert teams; connector and tool plugins are left out. */
const EXPERT_MARKETPLACES = ['experts', 'my-experts', 'cb_teams_marketplace'] as const
const MAX_EXPERTS = 500
const MAX_FILE_BYTES = 512 * 1024
const SUMMARY_CHARS = 1200

async function entries(path: string): Promise<string[]> {
  try {
    return (await readdir(path, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() || entry.isFile())
      .map((entry) => entry.name)
      .sort()
  } catch {
    return []
  }
}

type Localized = LocalizedText

/** A field given per language, either as `key_zh`/`key_en` or as a `{ zh, en }` map. */
function localizedField(fields: Map<string, FrontMatterValue>, key: string): Localized {
  const map = fields.get(key)
  const text: Localized = typeof map === 'object' ? { zh: map.zh, en: map.en } : {}
  for (const language of ['zh', 'en'] as const) {
    const value = fields.get(`${key}_${language}`)
    if (typeof value === 'string' && value) {
      text[language] = value
    }
  }
  return text
}

/** `name` and `description` from a Markdown agent's front matter, and the body after it. */
export function parseExpertMarkdown(text: string): {
  name: string | null
  description: string | null
  body: string
  localized: Partial<Record<WorkBuddyLanguage, { name?: string; description?: string }>>
} {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  const fields = parseFrontMatter(match?.[1] ?? '')
  const scalar = (key: string) => {
    const value = fields.get(key)
    return typeof value === 'string' && value ? value : null
  }
  const names = localizedField(fields, 'displayName')
  const descriptions = localizedField(fields, 'description')
  const localized: Partial<Record<WorkBuddyLanguage, { name?: string; description?: string }>> = {}
  for (const language of ['zh', 'en'] as const) {
    if (names[language] || descriptions[language]) {
      localized[language] = {
        ...(names[language] ? { name: names[language] } : {}),
        ...(descriptions[language] ? { description: descriptions[language] } : {})
      }
    }
  }
  return {
    name: scalar('name'),
    description: scalar('description'),
    body: (match ? text.slice(match[0].length) : text).trim(),
    localized
  }
}

/** What a plugin says it does: its manifest, then WorkBuddy's catalog, then bundled Chinese. */
async function readTeamDescription(
  pluginDir: string,
  plugin: string,
  catalog: LocalizedText | undefined
): Promise<WorkBuddyExpert['teamDescription']> {
  let manifest: unknown = null
  try {
    manifest = JSON.parse(
      await readFile(join(pluginDir, '.codebuddy-plugin', 'plugin.json'), 'utf8')
    )
  } catch {
    // A plugin without a readable manifest still lists its experts.
  }
  const read = (key: string, language?: WorkBuddyLanguage) => {
    let value: unknown =
      manifest && typeof manifest === 'object' && key in manifest
        ? Reflect.get(manifest, key)
        : null
    if (language && value && typeof value === 'object') {
      value = Reflect.get(value, language)
    }
    return typeof value === 'string' ? value.trim() : ''
  }
  const text = read('description')
  const zh =
    read('description_zh') ||
    read('displayDescription', 'zh') ||
    catalog?.zh ||
    WORKBUDDY_TEAM_ZH[plugin] ||
    ''
  const en = read('description_en') || read('displayDescription', 'en') || catalog?.en || ''
  if (!text && !zh && !en) {
    return undefined
  }
  return { text, ...(zh ? { zh } : {}), ...(en ? { en } : {}) }
}

/**
 * An expert's text in each language: its own front matter first, then WorkBuddy's catalog (the
 * expert's entry, or its title in its team), then the bundled Chinese for the remaining gaps.
 */
function localizeExpert(
  own: ReturnType<typeof parseExpertMarkdown>['localized'],
  catalog: WorkBuddyExpertManifest,
  plugin: string,
  agentName: string
): NonNullable<WorkBuddyExpert['localized']> {
  const entry = catalog.agents.get(agentName)
  const member = catalog.members.get(`${plugin}/${agentName}`)
  const localized: NonNullable<WorkBuddyExpert['localized']> = {}
  for (const language of ['zh', 'en'] as const) {
    const name = own[language]?.name || entry?.name[language] || member?.[language]
    const description =
      own[language]?.description ||
      entry?.description[language] ||
      (language === 'zh' ? WORKBUDDY_EXPERT_ZH[`${plugin}/${agentName}`] : undefined)
    if (name || description) {
      localized[language] = {
        ...(name ? { name } : {}),
        ...(description ? { description } : {})
      }
    }
  }
  return localized
}

/**
 * The experts installed in WorkBuddy, read from its own marketplace folders. Each expert is one
 * Markdown agent in a plugin; a plugin with several agents is a team. Nothing is written there.
 */
export async function listWorkBuddyExperts(providerHome: string): Promise<WorkBuddyExpert[]> {
  const experts: WorkBuddyExpert[] = []
  const catalog = await readWorkBuddyExpertManifest(providerHome)
  for (const marketplace of EXPERT_MARKETPLACES) {
    const plugins = join(providerHome, 'plugins', 'marketplaces', marketplace, 'plugins')
    for (const plugin of await entries(plugins)) {
      const agents = join(plugins, plugin, 'agents')
      const files = (await entries(agents)).filter((name) => name.endsWith('.md'))
      const teamDescription =
        files.length > 0
          ? await readTeamDescription(join(plugins, plugin), plugin, catalog.teams.get(plugin))
          : undefined
      for (const file of files) {
        if (experts.length >= MAX_EXPERTS) {
          return experts
        }
        const path = join(agents, file)
        try {
          if ((await stat(path)).size > MAX_FILE_BYTES) {
            continue
          }
          const parsed = parseExpertMarkdown(await readFile(path, 'utf8'))
          const agentName = parsed.name ?? file.slice(0, -3)
          const localized = localizeExpert(parsed.localized, catalog, plugin, agentName)
          experts.push({
            key: `${marketplace}/${plugin}/${agentName}`,
            team: plugin,
            teamSize: files.length,
            name: agentName,
            description: parsed.description ?? '',
            summary: parsed.body.slice(0, SUMMARY_CHARS),
            path,
            ...(Object.keys(localized).length > 0 ? { localized } : {}),
            ...(teamDescription ? { teamDescription } : {})
          })
        } catch {
          // An unreadable expert file is skipped; the rest of the catalog still lists.
        }
      }
    }
  }
  return experts
}
