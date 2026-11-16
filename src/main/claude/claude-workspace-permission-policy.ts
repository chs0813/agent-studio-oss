import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, relative, resolve } from 'node:path'

const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead'])
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
/** Programs with no write, exec or network side effect for the flags allowed below. */
const READ_ONLY_PROGRAMS = new Set([
  'ls',
  'cat',
  'head',
  'tail',
  'wc',
  'grep',
  'rg',
  'pwd',
  'stat',
  'du',
  'find'
])
const UNSAFE_FLAGS: Record<string, readonly string[]> = {
  find: [
    '-exec',
    '-execdir',
    '-ok',
    '-okdir',
    '-delete',
    '-fprint',
    '-fprint0',
    '-fprintf',
    '-fls'
  ],
  rg: ['--pre', '--pre-glob']
}
/** Print their arguments only; they read no files, so their arguments are not paths. */
const OUTPUT_PROGRAMS = new Set(['echo', 'printf'])
const SUBSTITUTION = '\u0000'
// Harmless stderr plumbing Claude often appends; any other redirection needs a human.
const STDERR_PLUMBING = /(^|\s)2>(\/dev\/null|&1)(?=\s|$)/g

type Segment = { words: string[]; substituted: boolean }

function canonical(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    // Unwritten targets: resolve the nearest existing ancestor so a symlink cannot escape.
    const parent = dirname(path)
    return parent === path ? path : resolve(canonical(parent), relative(parent, path))
  }
}

function inside(root: string, target: string): boolean {
  const offset = relative(root, canonical(target))
  return offset === '' || (!offset.startsWith('..') && !isAbsolute(offset))
}

/**
 * Splits a command into `&&`, `||`, `;` and `|` segments of plain words. `$(…)` is allowed only
 * when its own script is read-only; anything else shell-specific (redirection, backticks,
 * variables, globs of braces, background jobs) makes the whole command need a human.
 */
function segments(root: string, command: string): Segment[] | null {
  const out: Segment[] = []
  let words: string[] = []
  let current = ''
  let started = false
  let substituted = false
  let quote: '"' | "'" | null = null
  const endWord = () => {
    if (started) {
      words.push(current)
    }
    current = ''
    started = false
  }
  const endSegment = (): boolean => {
    endWord()
    if (words.length === 0) {
      return false
    }
    out.push({ words, substituted })
    words = []
    substituted = false
    return true
  }
  for (let index = 0; index < command.length; index++) {
    const char = command[index]!
    const next = command[index + 1]
    if (quote === "'") {
      if (char === "'") {
        quote = null
      } else {
        current += char
      }
      continue
    }
    if (char === '$' && next === '(') {
      const close = matchingParen(command, index + 1)
      if (close === -1 || !readOnlyScript(root, command.slice(index + 2, close))) {
        return null
      }
      current += SUBSTITUTION
      started = true
      substituted = true
      index = close
      continue
    }
    if (quote === '"') {
      if (char === '"') {
        quote = null
      } else if (char === '$' || char === '`' || char === '\\') {
        return null
      } else {
        current += char
      }
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      started = true
    } else if (char === '\\') {
      if (index + 1 >= command.length) {
        return null
      }
      current += command[++index]
      started = true
    } else if (char === ' ' || char === '\t') {
      endWord()
    } else if ((char === '&' && next === '&') || (char === '|' && next === '|')) {
      if (!endSegment()) {
        return null
      }
      index++
    } else if (char === ';' || char === '|') {
      if (!endSegment()) {
        return null
      }
    } else if ('&<>`$(){}!\n\r'.includes(char)) {
      return null
    } else {
      current += char
      started = true
    }
  }
  return quote || !endSegment() ? null : out
}

function matchingParen(command: string, open: number): number {
  let depth = 0
  let quote: '"' | "'" | null = null
  for (let index = open; index < command.length; index++) {
    const char = command[index]!
    if (quote) {
      quote = char === quote ? null : quote
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '(') {
      depth++
    } else if (char === ')' && --depth === 0) {
      return index
    }
  }
  return -1
}

function readOnlyScript(root: string, command: string): boolean {
  const parsed = segments(root, command.replace(STDERR_PLUMBING, '$1'))
  if (!parsed) {
    return false
  }
  // `cd` moves later segments; it must stay inside the workspace.
  let base = root
  return parsed.every(({ words, substituted }) => {
    const parts = words[0] === 'rtk' ? words.slice(1) : words
    const [program, ...args] = parts
    const path = (arg: string) =>
      resolve(base, arg === '~' || arg.startsWith('~/') ? `${homedir()}${arg.slice(1)}` : arg)
    if (program === 'cd') {
      if (args.length !== 1 || args[0]!.includes(SUBSTITUTION) || !inside(root, path(args[0]!))) {
        return false
      }
      base = canonical(path(args[0]!))
      return true
    }
    if (program && OUTPUT_PROGRAMS.has(program)) {
      return true
    }
    if (!program || !READ_ONLY_PROGRAMS.has(program) || substituted) {
      return false
    }
    const unsafe = UNSAFE_FLAGS[program] ?? []
    return args.every((arg) =>
      arg.startsWith('-')
        ? !unsafe.some((flag) => arg === flag || arg.startsWith(`${flag}=`))
        : inside(root, path(arg))
    )
  })
}

function inputPath(input: Record<string, unknown>): string | null {
  const value = input.file_path ?? input.notebook_path ?? input.path
  return typeof value === 'string' && value ? value : null
}

/**
 * Tiered approval for Studio-launched Claude Agents: reads and edits inside the Agent's
 * workspace and single read-only commands run without a prompt; everything else (deletes,
 * chained or substituted shell, paths outside the workspace, network, MCP tools) still asks.
 */
export function isClaudeWorkspaceAutoAllowed(
  workspace: string | null,
  toolName: string,
  input: Record<string, unknown>
): boolean {
  if (!workspace || !isAbsolute(workspace)) {
    return false
  }
  const root = canonical(workspace)
  if (READ_TOOLS.has(toolName) || EDIT_TOOLS.has(toolName)) {
    const path = inputPath(input)
    // Glob/Grep default to the working directory; edits always name a file.
    return path ? inside(root, resolve(root, path)) : READ_TOOLS.has(toolName)
  }
  return (
    toolName === 'Bash' &&
    typeof input.command === 'string' &&
    input.run_in_background !== true &&
    readOnlyScript(root, input.command)
  )
}
