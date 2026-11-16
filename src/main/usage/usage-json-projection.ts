export type UsageJsonFields = {
  [key: string]: true | 'nonempty' | UsageJsonFields | [UsageJsonFields]
}
type Selection = true | 'nonempty' | UsageJsonFields | [UsageJsonFields] | undefined

/** Scan mixed JSONL bytes, but never decode values outside the numeric/metadata allowlist. */
export function projectUsageJson(source: string, fields: UsageJsonFields): unknown {
  let index = 0
  const whitespace = () => {
    while (index < source.length && /[\t\n\r ]/.test(source[index])) {
      index++
    }
  }
  function fail(): never {
    throw new Error('invalid_usage_json')
  }
  function stringEnd(): void {
    if (source[index++] !== '"') {
      fail()
    }
    while (index < source.length) {
      const code = source.charCodeAt(index++)
      if (code === 34) {
        return
      }
      if (code < 32) {
        fail()
      }
      if (code !== 92) {
        continue
      }
      const escape = source[index++]
      if (escape === 'u') {
        if (!/^[\da-fA-F]{4}$/.test(source.slice(index, index + 4))) {
          fail()
        }
        index += 4
      } else if (!escape || !'"\\/bfnrt'.includes(escape)) {
        fail()
      }
    }
    fail()
  }
  function value(selection: Selection): unknown {
    whitespace()
    const start = index
    const char = source[index]
    if (char === '{') {
      index++
      whitespace()
      const result: Record<string, unknown> = {}
      const selected =
        typeof selection === 'object' && !Array.isArray(selection) ? selection : undefined
      let entries = 0
      if (source[index] !== '}') {
        while (true) {
          whitespace()
          const keyStart = index
          stringEnd()
          const key: unknown = selected ? JSON.parse(source.slice(keyStart, index)) : undefined
          whitespace()
          if (source[index++] !== ':') {
            fail()
          }
          const child =
            selected && typeof key === 'string' && Object.hasOwn(selected, key)
              ? selected[key]
              : undefined
          const parsed = value(child)
          if (child && typeof key === 'string' && key !== '__proto__') {
            result[key] = parsed
          }
          entries++
          whitespace()
          if (source[index] !== ',') {
            break
          }
          index++
        }
      }
      if (source[index++] !== '}') {
        fail()
      }
      return selection === 'nonempty' ? entries > 0 : selected ? result : undefined
    }
    if (char === '[') {
      index++
      whitespace()
      let entries = 0
      const itemFields = Array.isArray(selection) ? selection[0] : undefined
      const items: unknown[] = []
      if (source[index] !== ']') {
        while (true) {
          const item = value(itemFields)
          if (itemFields) {
            items.push(item)
          }
          entries++
          whitespace()
          if (source[index] !== ',') {
            break
          }
          index++
        }
      }
      if (source[index++] !== ']') {
        fail()
      }
      return selection === 'nonempty' ? entries > 0 : itemFields ? items : undefined
    }
    if (char === '"') {
      stringEnd()
      return selection === true
        ? JSON.parse(source.slice(start, index))
        : selection === 'nonempty'
          ? index - start > 2
          : undefined
    }
    const token = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(
      source.slice(index)
    )?.[0]
    if (!token) {
      fail()
    }
    index += token.length
    if (selection !== true) {
      return undefined
    }
    const parsed: unknown = JSON.parse(token)
    if (typeof parsed === 'number' && !Number.isFinite(parsed)) {
      fail()
    }
    return parsed
  }
  try {
    const result = value(fields)
    whitespace()
    return index === source.length && result !== undefined ? result : null
  } catch {
    return null
  }
}
