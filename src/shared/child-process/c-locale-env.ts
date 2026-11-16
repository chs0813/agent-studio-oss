/** `ps` and similar tools localize dates and numbers; parsers need one fixed format. */
export function cLocaleEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...env, LANG: 'C', LC_ALL: 'C' }
}
