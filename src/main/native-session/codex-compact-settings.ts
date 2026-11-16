import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Compaction for Studio's own Codex sessions, matching Claude's (claude-auto-compact-window.ts,
 * claude-compact-memory.ts): compact at 160K and summarize with instructions that keep the
 * messages, identifiers, decisions and open work. Passed as `-c` overrides on the Studio-launched
 * app-server only; a value the user set in their own Codex config.toml always wins.
 */
export const STUDIO_CODEX_AUTO_COMPACT_LIMIT = 160_000

export const STUDIO_CODEX_COMPACT_PROMPT = `You are compacting this conversation so the work can continue in a fresh context.
Write a handoff summary that another instance of you can continue from without asking again. It must:
1. Keep every message received from the user and from other members verbatim or nearly verbatim, in order, with who sent it. Do not merge or paraphrase requests.
2. Keep every identifier exactly as written: ticket ids, private message ids, commit hashes, branch names, file paths, room and agent names, numbers and test counts.
3. State the decisions already made and by whom, what is finished with its evidence, what is still open, the step in progress, and the next step.
4. Keep constraints and approvals the user gave (what must not be done without approval).
Write in the language the user uses (Chinese if they write Chinese). Be complete rather than short.`

let promptFile: string | null = null

export function installCodexCompactPrompt(userDataPath: string): string {
  const dir = join(userDataPath, 'codex-compact')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'compact-prompt.md')
  writeFileSync(file, STUDIO_CODEX_COMPACT_PROMPT)
  promptFile = file
  return file
}

function userConfigSets(codexHome: string | undefined, key: string): boolean {
  if (!codexHome) {
    return false
  }
  try {
    const text = readFileSync(join(codexHome, 'config.toml'), 'utf8')
    return new RegExp(`^\\s*${key}\\s*=`, 'm').test(text)
  } catch {
    return false
  }
}

/** `-c` overrides for a Studio-launched Codex app-server. */
export function codexCompactArgs(codexHome: string | undefined): string[] {
  const args: string[] = []
  if (!userConfigSets(codexHome, 'model_auto_compact_token_limit')) {
    args.push('-c', `model_auto_compact_token_limit=${STUDIO_CODEX_AUTO_COMPACT_LIMIT}`)
  }
  if (promptFile && !userConfigSets(codexHome, 'experimental_compact_prompt_file')) {
    args.push('-c', `experimental_compact_prompt_file=${JSON.stringify(promptFile)}`)
  }
  return args
}

export function resetCodexCompactForTests(): void {
  promptFile = null
}
