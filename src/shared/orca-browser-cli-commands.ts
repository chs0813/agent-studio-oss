import { COMMAND_TOKEN_SCAN_MAX_CHARS, getCommandTokenPathBasename } from './command-token-scanner'

/** Browser CLI command keys the chat treats as one browser run. */
const ORCA_BROWSER_COMMAND_KEYS = [
  'extension list',
  'extension reload',
  'browser identity get',
  'browser identity set',
  'snapshot',
  'screenshot',
  'goto',
  'back',
  'reload',
  'forward',
  'eval',
  'scroll',
  'wait',
  'pdf',
  'full-screenshot',
  'click',
  'dblclick',
  'fill',
  'type',
  'select',
  'check',
  'uncheck',
  'focus',
  'clear',
  'select-all',
  'keypress',
  'hover',
  'drag',
  'upload',
  'scrollintoview',
  'get',
  'is',
  'inserttext',
  'mouse move',
  'mouse down',
  'mouse up',
  'mouse wheel',
  'find',
  'download',
  'highlight',
  'open-url',
  'tab list',
  'tab show',
  'tab annotations',
  'tab current',
  'tab switch',
  'tab create',
  'tab close',
  'exec',
  'tab profile list',
  'tab profile create',
  'tab profile delete',
  'tab profile set',
  'tab profile show',
  'tab profile use-default',
  'tab profile clone',
  'cookie get',
  'cookie set',
  'cookie delete',
  'intercept enable',
  'intercept disable',
  'intercept list',
  'capture start',
  'capture stop',
  'console',
  'network',
  'viewport',
  'geolocation',
  'set device',
  'set offline',
  'set headers',
  'set credentials',
  'set media',
  'clipboard read',
  'clipboard write',
  'dialog accept',
  'dialog dismiss',
  'storage local get',
  'storage local set',
  'storage local clear',
  'storage session get',
  'storage session set',
  'storage session clear'
] as const

const BROWSER_COMMAND_WORDS = new Set(ORCA_BROWSER_COMMAND_KEYS.map((key) => key.split(' ')[0]))
const ORCA_CLI_BASENAME = /^orca(?:-dev|-ide)?(?:\.cmd|\.exe)?$/i
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/

export type OrcaBrowserCommand = { pageId: string | null }

/** The first `orca <browser command>` a shell line runs, or null when it runs none. */
export function parseOrcaBrowserCommand(command: string): OrcaBrowserCommand | null {
  for (const segment of splitUnquotedSegments(command.slice(0, COMMAND_TOKEN_SCAN_MAX_CHARS))) {
    const args = orcaInvocationArgs(segment)
    if (args && BROWSER_COMMAND_WORDS.has(args[0] ?? '')) {
      return { pageId: pageFlagValue(args.slice(1)) }
    }
  }
  return null
}

function orcaInvocationArgs(segment: string): string[] | null {
  const tokens = tokenizeSegment(segment)
  let index = 0
  while (index < tokens.length && ENV_ASSIGNMENT.test(tokens[index] ?? '')) {
    index += 1
  }
  const binary = tokens[index]
  if (binary === undefined || !ORCA_CLI_BASENAME.test(getCommandTokenPathBasename(binary))) {
    return null
  }
  return tokens.slice(index + 1)
}

function pageFlagValue(args: readonly string[]): string | null {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === '--page') {
      return args[index + 1] ? args[index + 1] : null
    }
    if (arg?.startsWith('--page=')) {
      const value = arg.slice('--page='.length)
      return value ? value : null
    }
  }
  return null
}

function splitUnquotedSegments(commandLine: string): string[] {
  const segments: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  for (const char of commandLine) {
    if (quote === null && (char === '"' || char === "'")) {
      quote = char
    } else if (quote === char) {
      quote = null
    } else if (quote === null && (char === ';' || char === '|' || char === '&' || char === '\n')) {
      segments.push(current)
      current = ''
      continue
    }
    current += char
  }
  segments.push(current)
  return segments
}

function tokenizeSegment(segment: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  for (const char of segment) {
    if (quote) {
      if (char === quote) {
        quote = null
      } else {
        current += char
      }
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === ' ' || char === '\t') {
      if (current) {
        tokens.push(current)
        current = ''
      }
      continue
    }
    current += char
  }
  if (current) {
    tokens.push(current)
  }
  return tokens
}
