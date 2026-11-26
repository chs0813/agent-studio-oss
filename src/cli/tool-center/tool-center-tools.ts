import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import {
  bundledSkillReferenceFiles,
  findBundledStudioSkill,
  formatBundledSkillDescribe,
  readBundledSkillFile
} from './bundled-studio-skills'
import { findToolEntries, type ToolCenterCatalog } from './tool-center-catalog'
import type { ToolEntry } from './tool-center-catalog-types'
import { recordToolUsage, runServerTool } from './tool-center-runtime'

export type ToolCallResult = { content: { type: 'text'; text: string }[]; isError?: boolean }

const text = (value: string, isError = false): ToolCallResult => ({
  content: [{ type: 'text', text: value }],
  ...(isError ? { isError: true } : {})
})

const clip = (value: string, limit: number): string =>
  value.length > limit
    ? `${value.slice(0, limit)}\n…[truncated ${value.length - limit} chars]`
    : value

/** The only text an agent sees until it asks: kept to a few lines on purpose. */
export const TOOL_CENTER_INSTRUCTIONS = [
  'Studio tool center: shared skills and MCP tools installed once for every agent system.',
  'Before saying a capability is missing, call find_tools (e.g. "内置浏览器" / skill:orca-cli for built-in browser; skill:computer-use for desktop/Chrome).',
  'describe_tool shows a skill or tool; read_skill_file opens skill files (e.g. references/browser.md); call_tool runs callable MCP tools.'
].join('\n')

export const TOOL_CENTER_TOOL_DEFINITIONS = [
  {
    name: 'find_tools',
    description:
      'Search shared skills and MCP tools by task words. Returns ids with one-line descriptions.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Task words, e.g. "web search", "pdf", "浏览器"' },
        kind: { type: 'string', enum: ['skill', 'mcp'] },
        limit: { type: 'integer', minimum: 1, maximum: 30 }
      },
      required: ['query']
    }
  },
  {
    name: 'describe_tool',
    description: 'Show one entry: a skill’s SKILL.md and file list, or an MCP tool’s input schema.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'skill:<name> or mcp:<server>.<tool>' } },
      required: ['id']
    }
  },
  {
    name: 'read_skill_file',
    description: 'Read a file inside a skill directory, by path relative to that skill.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, path: { type: 'string' } },
      required: ['id', 'path']
    }
  },
  {
    name: 'call_tool',
    description: 'Run a callable MCP tool from find_tools with its arguments.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, arguments: { type: 'object' } },
      required: ['id']
    }
  }
] as const

function stringArg(args: Record<string, unknown>, name: string): string {
  const value = args[name]
  return typeof value === 'string' ? value.trim() : ''
}

function listSkillFiles(dir: string, limit = 60): string[] {
  const files: string[] = []
  const walk = (current: string, depth: number): void => {
    let names: string[]
    try {
      names = readdirSync(current).sort()
    } catch {
      return
    }
    for (const name of names) {
      if (files.length >= limit || name.startsWith('.') || name === 'node_modules') {
        continue
      }
      const path = join(current, name)
      let isDir = false
      try {
        isDir = statSync(path).isDirectory()
      } catch {
        isDir = false
      }
      if (isDir && depth < 3) {
        walk(path, depth + 1)
      } else if (!isDir) {
        files.push(relative(dir, path))
      }
    }
  }
  walk(dir, 0)
  return files
}

function readDiskSkillMarkdown(dir?: string): string | null {
  if (!dir) {
    return null
  }
  try {
    return readFileSync(join(dir, 'SKILL.md'), 'utf8')
  } catch {
    return null
  }
}

function describe(catalog: ToolCenterCatalog, entry: ToolEntry): string {
  if (entry.kind === 'skill') {
    const bundled = entry.bundled ? findBundledStudioSkill(entry.name) : undefined
    const diskMarkdown = readDiskSkillMarkdown(entry.dir)
    const diskFiles = entry.dir
      ? listSkillFiles(entry.dir).filter((file) => file !== 'SKILL.md')
      : []
    const files = bundled
      ? [...new Set([...diskFiles, ...bundledSkillReferenceFiles(bundled)])].sort()
      : diskFiles
    const body = bundled
      ? formatBundledSkillDescribe(bundled, diskMarkdown, catalog.policy.maxSkillChars, clip)
      : clip(diskMarkdown ?? '', catalog.policy.maxSkillChars)
    return [body, files.length > 0 ? `\nFiles (read_skill_file):\n${files.join('\n')}` : ''].join(
      ''
    )
  }
  return JSON.stringify(
    {
      id: entry.id,
      description: entry.description,
      callable: entry.callable,
      inputSchema: entry.inputSchema ?? null
    },
    null,
    2
  )
}

function normalizeSkillRelativePath(path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/^\.\//, '')
  if (!normalized || normalized.startsWith('/') || normalized.split('/').includes('..')) {
    throw new Error('path is outside the skill directory')
  }
  return normalized
}

function readSkillFile(catalog: ToolCenterCatalog, entry: ToolEntry, path: string): string {
  const bundled = entry.bundled ? findBundledStudioSkill(entry.name) : undefined
  if (entry.kind !== 'skill' || (!entry.dir && !bundled) || !path) {
    throw new Error('read_skill_file needs a skill id and a relative path')
  }
  const normalized = normalizeSkillRelativePath(path)
  if (entry.dir) {
    const root = realpathSync(entry.dir)
    try {
      const target = realpathSync(join(root, path))
      if (target !== root && !target.startsWith(`${root}${sep}`)) {
        throw new Error('path is outside the skill directory')
      }
      return clip(readFileSync(target, 'utf8'), catalog.policy.maxSkillChars)
    } catch (error) {
      const bundledContent = bundled ? readBundledSkillFile(bundled, normalized) : null
      if (bundledContent !== null) {
        return clip(bundledContent, catalog.policy.maxSkillChars)
      }
      throw error
    }
  }
  const bundledContent = bundled ? readBundledSkillFile(bundled, normalized) : null
  if (bundledContent === null) {
    throw new Error(`skill file not found: ${normalized}`)
  }
  return clip(bundledContent, catalog.policy.maxSkillChars)
}

function clipResult(result: unknown, limit: number): ToolCallResult {
  if (
    result &&
    typeof result === 'object' &&
    'content' in result &&
    Array.isArray(result.content)
  ) {
    let budget = limit
    const content = result.content.map((part: unknown) => {
      if (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string') {
        const clipped = clip(part.text, Math.max(budget, 0))
        budget -= clipped.length
        return { type: 'text' as const, text: clipped }
      }
      return { type: 'text' as const, text: '[non-text content omitted]' }
    })
    const isError = 'isError' in result && result.isError === true
    return { content, ...(isError ? { isError: true } : {}) }
  }
  return text(clip(JSON.stringify(result), limit))
}

function formatFound(entries: ToolEntry[]): string {
  if (entries.length === 0) {
    return 'No match. Try other words, or an empty query to list everything.'
  }
  return entries
    .map((entry) => `${entry.id}${entry.callable ? ' [callable]' : ''} — ${entry.description}`)
    .join('\n')
}

export async function runToolCenterTool(
  catalog: ToolCenterCatalog,
  caller: string,
  name: string,
  args: Record<string, unknown>
): Promise<ToolCallResult> {
  const id = stringArg(args, 'id')
  const entry = id ? catalog.entries.find((candidate) => candidate.id === id) : undefined
  const usage = (ok: boolean, error?: string): void =>
    recordToolUsage(catalog, {
      caller,
      op: name,
      ...(id ? { id } : {}),
      ok,
      ...(error ? { error } : {})
    })
  try {
    if (name === 'find_tools') {
      const kind = stringArg(args, 'kind')
      const limit = typeof args.limit === 'number' ? Math.min(Math.max(1, args.limit), 30) : 8
      const pool = kind
        ? catalog.entries.filter((candidate) => candidate.kind === kind)
        : catalog.entries
      usage(true)
      return text(formatFound(findToolEntries(pool, stringArg(args, 'query'), limit)))
    }
    if (!entry) {
      usage(false, 'unknown_id')
      return text(`Unknown id "${id}". Use find_tools first.`, true)
    }
    if (name === 'describe_tool') {
      usage(true)
      return text(describe(catalog, entry))
    }
    if (name === 'read_skill_file') {
      usage(true)
      return text(readSkillFile(catalog, entry, stringArg(args, 'path')))
    }
    if (name === 'call_tool') {
      if (!entry.callable || !entry.server || !entry.tool) {
        usage(false, 'not_callable')
        return text(`${id} is not callable through the tool center.`, true)
      }
      const toolArgs =
        args.arguments && typeof args.arguments === 'object' && !Array.isArray(args.arguments)
          ? Object.fromEntries(Object.entries(args.arguments))
          : {}
      const result = clipResult(
        await runServerTool(catalog, entry.server, entry.tool, toolArgs),
        catalog.policy.maxResultChars
      )
      usage(!result.isError, result.isError ? 'tool_error' : undefined)
      return result
    }
    return text(`Unknown tool ${name}`, true)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    usage(false, message.slice(0, 120))
    return text(message, true)
  }
}
