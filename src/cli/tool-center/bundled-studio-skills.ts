import { BUNDLED_SKILL_GUIDES, type BundledSkillGuide } from '../bundled-skill-guides'
import type { ToolEntry } from './tool-center-catalog-types'

const BUNDLED_STUDIO_SKILL_NAMES = new Set(['orca-cli', 'computer-use'])
const MAX_DESCRIPTION_CHARS = 256
const BUILTIN_BROWSER_HEADING = '## Built-In Browser'

const GUIDES_BY_NAME = new Map<string, BundledSkillGuide>(
  BUNDLED_SKILL_GUIDES.filter((guide) => BUNDLED_STUDIO_SKILL_NAMES.has(guide.name)).map(
    (guide) => [guide.name, guide]
  )
)

const clipDescription = (value: string): string => {
  const normalized = value.replace(/\s+/g, ' ').trim()
  return normalized.length > MAX_DESCRIPTION_CHARS
    ? `${normalized.slice(0, MAX_DESCRIPTION_CHARS - 1)}…`
    : normalized
}

export function findBundledStudioSkill(name: string): BundledSkillGuide | undefined {
  return GUIDES_BY_NAME.get(name)
}

/** Ensures built-in Studio skills stay discoverable even if not copied to tool-center/skills. */
export function withBundledStudioSkills(diskEntries: ToolEntry[]): ToolEntry[] {
  const seen = new Set(diskEntries.map((entry) => entry.name))
  const entries = diskEntries.map((entry) => {
    const guide = findBundledStudioSkill(entry.name)
    return guide
      ? {
          ...entry,
          description: entry.description || clipDescription(guide.description),
          bundled: true
        }
      : entry
  })
  for (const guide of GUIDES_BY_NAME.values()) {
    if (!seen.has(guide.name)) {
      entries.push({
        id: `skill:${guide.name}`,
        kind: 'skill',
        name: guide.name,
        description: clipDescription(guide.description),
        callable: false,
        bundled: true
      })
    }
  }
  return entries
}

export function bundledSkillReferenceFiles(guide: BundledSkillGuide): string[] {
  return guide.references.map((reference) => `references/${reference.name}.md`)
}

export function readBundledSkillFile(
  guide: BundledSkillGuide,
  relativePath: string
): string | null {
  if (relativePath === 'SKILL.md') {
    return guide.markdown
  }
  const match = guide.references.find(
    (reference) => `references/${reference.name}.md` === relativePath
  )
  return match?.markdown ?? null
}

export function formatBundledSkillDescribe(
  guide: BundledSkillGuide,
  diskMarkdown: string | null,
  maxChars: number,
  clip: (value: string, limit: number) => string
): string {
  const browserIndex = guide.markdown.indexOf(BUILTIN_BROWSER_HEADING)
  const browserTail = browserIndex !== -1 ? guide.markdown.slice(browserIndex).trimEnd() : ''
  if (diskMarkdown !== null) {
    const combined =
      browserTail && !diskMarkdown.includes(BUILTIN_BROWSER_HEADING)
        ? `${diskMarkdown.trimEnd()}\n\n${browserTail}`
        : diskMarkdown
    return clip(combined, maxChars)
  }
  if (guide.markdown.length <= maxChars || !browserTail) {
    return clip(guide.markdown, maxChars)
  }
  // Keep the browser section intact when the full guide exceeds maxSkillChars.
  const prefixBudget = Math.max(0, maxChars - browserTail.length - 32)
  return prefixBudget > 0
    ? `${guide.markdown.slice(0, prefixBudget).trimEnd()}\n…[truncated]\n\n${browserTail}`
    : clip(browserTail, maxChars)
}
