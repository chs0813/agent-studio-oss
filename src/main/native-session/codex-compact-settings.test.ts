import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  codexCompactArgs,
  installCodexCompactPrompt,
  resetCodexCompactForTests
} from './codex-compact-settings'

const dirs: string[] = []
function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'codex-compact-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  resetCodexCompactForTests()
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('compacts Studio Codex sessions at 160K with the detail-keeping prompt', () => {
  const file = installCodexCompactPrompt(temp())
  expect(readFileSync(file, 'utf8')).toContain('identifier')
  expect(codexCompactArgs(temp())).toEqual([
    '-c',
    'model_auto_compact_token_limit=160000',
    '-c',
    `experimental_compact_prompt_file=${JSON.stringify(file)}`
  ])
})

it("keeps the user's own Codex compaction settings", () => {
  installCodexCompactPrompt(temp())
  const home = temp()
  writeFileSync(
    join(home, 'config.toml'),
    'model = "gpt"\nmodel_auto_compact_token_limit = 300000\nexperimental_compact_prompt_file = "/mine.md"\n'
  )
  expect(codexCompactArgs(home)).toEqual([])
})

it('sets only the limit before the prompt is installed', () => {
  expect(codexCompactArgs(temp())).toEqual(['-c', 'model_auto_compact_token_limit=160000'])
})
