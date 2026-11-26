import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { summarizeSkillMarkdown } from '../../shared/skill-metadata'
import { withBundledStudioSkills } from './bundled-studio-skills'
import {
  ToolCacheSchema,
  ToolCenterPolicySchema,
  ToolCenterServersSchema,
  toolCenterRoot,
  type ToolCache,
  type ToolCenterPolicy,
  type ToolCenterServer,
  type ToolEntry
} from './tool-center-catalog-types'

const MAX_DESCRIPTION_CHARS = 256
const MAX_HITS_PER_SERVER = 3

export type ToolCenterCatalog = {
  root: string
  policy: ToolCenterPolicy
  servers: Record<string, ToolCenterServer>
  cache: ToolCache
  entries: ToolEntry[]
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
}

const clip = (text: string, limit: number): string =>
  text.length > limit ? `${text.slice(0, limit - 1)}…` : text

function skillEntries(root: string): ToolEntry[] {
  const dir = join(root, 'skills')
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const entries: ToolEntry[] = []
  for (const name of names.sort()) {
    if (name.startsWith('.')) {
      continue
    }
    const skillDir = join(dir, name)
    let markdown: string
    try {
      if (!statSync(skillDir).isDirectory()) {
        continue
      }
      markdown = readFileSync(join(skillDir, 'SKILL.md'), 'utf8')
    } catch {
      continue
    }
    const summary = summarizeSkillMarkdown(markdown)
    entries.push({
      id: `skill:${name}`,
      kind: 'skill',
      name,
      description: clip(
        (summary.description ?? '').replace(/\s+/g, ' ').trim(),
        MAX_DESCRIPTION_CHARS
      ),
      callable: false,
      dir: skillDir
    })
  }
  return entries
}

export function isToolCallable(policy: ToolCenterPolicy, server: string, tool: string): boolean {
  return (
    policy.callableServers.includes(server) && !policy.blockedTools.includes(`${server}.${tool}`)
  )
}

function mcpEntries(
  servers: Record<string, ToolCenterServer>,
  cache: ToolCache,
  policy: ToolCenterPolicy
): ToolEntry[] {
  const entries: ToolEntry[] = []
  for (const server of Object.keys(servers).sort()) {
    for (const tool of cache.servers[server]?.tools ?? []) {
      entries.push({
        id: `mcp:${server}.${tool.name}`,
        kind: 'mcp',
        name: tool.name,
        description: clip(
          (tool.description ?? servers[server].description ?? '').replace(/\s+/g, ' ').trim(),
          MAX_DESCRIPTION_CHARS
        ),
        callable: isToolCallable(policy, server, tool.name),
        server,
        tool: tool.name,
        inputSchema: tool.inputSchema
      })
    }
  }
  return entries
}

export function loadToolCenterCatalog(root = toolCenterRoot()): ToolCenterCatalog {
  const policy = ToolCenterPolicySchema.parse(readJson(join(root, 'policy.json')) ?? {})
  const servers = ToolCenterServersSchema.safeParse(readJson(join(root, 'servers.json')))
  const cache = ToolCacheSchema.safeParse(readJson(join(root, 'tools-cache.json')))
  const serverMap = servers.success ? servers.data.mcpServers : {}
  const cacheValue = cache.success ? cache.data : { servers: {} }
  return {
    root,
    policy,
    servers: serverMap,
    cache: cacheValue,
    entries: [
      ...withBundledStudioSkills(skillEntries(root)),
      ...mcpEntries(serverMap, cacheValue, policy)
    ]
  }
}

function tokens(text: string): string[] {
  const lower = text.toLowerCase()
  // CJK has no spaces: score each character pair as well as ASCII words.
  const words = lower.match(/[a-z0-9]+/g) ?? []
  const cjk = lower.replace(/[^㐀-鿿]/g, '')
  const pairs: string[] = []
  for (let index = 0; index + 1 < cjk.length; index += 1) {
    pairs.push(cjk.slice(index, index + 2))
  }
  return [...words, ...pairs]
}

// Most skill descriptions are English: common Chinese task words also search their English terms.
const CHINESE_TASK_WORDS: Record<string, string> = {
  浏览器: 'browser',
  网页: 'web page',
  搜索: 'search',
  抓取: 'scrape crawl',
  截图: 'screenshot',
  文档: 'document docs',
  表格: 'spreadsheet excel',
  幻灯片: 'slides pptx',
  图片: 'image',
  视频: 'video',
  音频: 'audio',
  代码: 'code',
  测试: 'test',
  数据库: 'database',
  部署: 'deploy',
  安全: 'security',
  邮件: 'email',
  翻译: 'translate'
}

// Why: Studio's own browser and desktop control live in the orca-cli and computer-use skills, but
// generic browser MCP tools outrank them on "浏览器"; agents then report the built-in browser missing.
const STUDIO_CAPABILITY_WORDS: Record<string, string> = {
  内置浏览器: 'orca-cli embedded',
  studio浏览器: 'orca-cli embedded',
  'built-in browser': 'orca-cli embedded',
  'embedded browser': 'orca-cli embedded',
  电脑操控: 'computer-use desktop',
  操控电脑: 'computer-use desktop',
  桌面应用: 'computer-use desktop',
  'computer use': 'computer-use desktop'
}

function expandQuery(query: string): string {
  const lower = query.toLowerCase().replace(/\s+/g, ' ')
  const extra = [...Object.entries(STUDIO_CAPABILITY_WORDS), ...Object.entries(CHINESE_TASK_WORDS)]
    .filter(([word]) => lower.includes(word))
    .map(([, english]) => english)
  return extra.length > 0 ? `${query} ${extra.join(' ')}` : query
}

/** Entries ranked by query match; an empty query lists in catalog order. */
export function findToolEntries(entries: ToolEntry[], query: string, limit: number): ToolEntry[] {
  const wanted = [...new Set(tokens(expandQuery(query)))]
  if (wanted.length === 0) {
    return entries.slice(0, limit)
  }
  const scored: { entry: ToolEntry; score: number }[] = []
  for (const entry of entries) {
    const name = entry.id.toLowerCase()
    const text = `${name} ${entry.description.toLowerCase()}`
    let score = 0
    for (const token of wanted) {
      if (name.includes(token)) {
        score += 3
      } else if (text.includes(token)) {
        score += 1
      }
    }
    if (score > 0) {
      scored.push({ entry, score: score + (entry.callable ? 0.5 : 0) })
    }
  }
  // One server's many tools must not crowd skills and other servers out of a short answer.
  const perServer = new Map<string, number>()
  return scored
    .sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id))
    .filter(({ entry }) => {
      if (!entry.server) {
        return true
      }
      const seen = perServer.get(entry.server) ?? 0
      perServer.set(entry.server, seen + 1)
      return seen < MAX_HITS_PER_SERVER
    })
    .slice(0, limit)
    .map(({ entry }) => entry)
}
