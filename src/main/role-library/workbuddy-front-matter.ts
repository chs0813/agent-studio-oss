/** A front-matter value: a scalar, or a one-level map such as `displayName: { zh, en }`. */
export type FrontMatterValue = string | Record<string, string>

const BLOCK_SCALAR = /^[>|][+-]?$/
const KEY_LINE = /^([A-Za-z_][\w-]*):(?:\s+(.*))?$/

function unquote(value: string): string {
  return value.trim().replace(/^(["'])([\s\S]*)\1$/, '$2')
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length
}

/** A `>` block folds its lines into one paragraph; a `|` block keeps them. */
function blockScalar(style: string, lines: readonly string[]): string {
  const indent = Math.min(...lines.filter((line) => line.trim()).map(indentOf))
  const body = lines.map((line) => line.slice(indent).trimEnd())
  if (style.startsWith('|')) {
    return body.join('\n').trim()
  }
  return body
    .join('\n')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.replace(/\s*\n\s*/g, ' ').trim())
    .join('\n')
    .trim()
}

/**
 * The top-level keys of a Markdown agent's YAML front matter: plain and quoted scalars, `>` and
 * `|` block scalars, and maps of scalars one level deep. Lists and deeper nesting are skipped;
 * WorkBuddy's experts need nothing more, and a full YAML parser is not worth carrying for it.
 */
export function parseFrontMatter(block: string): Map<string, FrontMatterValue> {
  const lines = block.split(/\r?\n/)
  const fields = new Map<string, FrontMatterValue>()
  let index = 0
  while (index < lines.length) {
    const match = KEY_LINE.exec(lines[index] ?? '')
    index += 1
    if (!match) {
      continue
    }
    const children: string[] = []
    while (index < lines.length) {
      const line = lines[index] ?? ''
      if (line.trim() && indentOf(line) === 0) {
        break
      }
      children.push(line)
      index += 1
    }
    const key = match[1] ?? ''
    const value = (match[2] ?? '').trim()
    if (BLOCK_SCALAR.test(value)) {
      fields.set(key, children.some((line) => line.trim()) ? blockScalar(value, children) : '')
    } else if (value) {
      fields.set(key, unquote(value))
    } else {
      const map: Record<string, string> = {}
      for (const child of children) {
        const entry = KEY_LINE.exec(child.trim())
        if (entry?.[1] && entry[2]) {
          map[entry[1]] = unquote(entry[2])
        }
      }
      if (Object.keys(map).length > 0) {
        fields.set(key, map)
      }
    }
  }
  return fields
}
