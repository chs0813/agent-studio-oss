import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import {
  collectStringLeaves,
  findUntranslatedChineseUiTerms,
  shouldPreserveEnglishValue
} from './locale-translation-policy.mjs'

const LANGUAGE_LABEL_PREFIX = 'settings.appearance.language.'
const CJK_PATTERN = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/u
const LATIN_PATTERN = /[A-Za-z]/u

function flattenCatalog(catalog) {
  return new Map(collectStringLeaves(catalog).map(({ key, value }) => [key, value]))
}

function isNativeLanguageLabel(key) {
  return key.startsWith(LANGUAGE_LABEL_PREFIX)
}

function isUntranslatedChineseLiteral(key, englishValue, chineseValue) {
  return (
    !isNativeLanguageLabel(key) &&
    LATIN_PATTERN.test(chineseValue) &&
    !CJK_PATTERN.test(chineseValue) &&
    !shouldPreserveEnglishValue(englishValue, key)
  )
}

export function buildChineseLiteralAllowlist(enCatalog, zhCatalog) {
  const english = flattenCatalog(enCatalog)
  const chinese = flattenCatalog(zhCatalog)

  return [...english]
    .filter(([key, englishValue]) =>
      isUntranslatedChineseLiteral(key, englishValue, chinese.get(key) ?? '')
    )
    .map(([key]) => ({ key, value: chinese.get(key) }))
    .sort((left, right) => left.key.localeCompare(right.key))
}

export function analyzeBilingualCatalogPurity({ enCatalog, zhCatalog, literalAllowlist }) {
  const english = flattenCatalog(enCatalog)
  const chinese = flattenCatalog(zhCatalog)
  const allowlist = new Map(literalAllowlist.map(({ key, value }) => [key, value]))
  const englishCjk = []
  const unknownChineseLiterals = []
  const mixedChineseEnglish = []
  const activeAllowlistKeys = new Set()

  for (const [key, englishValue] of english) {
    if (!isNativeLanguageLabel(key) && CJK_PATTERN.test(englishValue)) {
      englishCjk.push({ key, value: englishValue })
    }

    const chineseValue = chinese.get(key) ?? ''
    const untranslatedTerms = findUntranslatedChineseUiTerms(chineseValue)
    if (CJK_PATTERN.test(chineseValue) && untranslatedTerms.length > 0) {
      mixedChineseEnglish.push({ key, value: chineseValue })
    }
    if (!isUntranslatedChineseLiteral(key, englishValue, chineseValue)) {
      continue
    }
    if (allowlist.get(key) === chineseValue) {
      activeAllowlistKeys.add(key)
      continue
    }
    unknownChineseLiterals.push({ key, value: chineseValue })
  }

  const staleChineseLiterals = literalAllowlist.filter(({ key }) => !activeAllowlistKeys.has(key))

  return { englishCjk, unknownChineseLiterals, mixedChineseEnglish, staleChineseLiterals }
}

function formatIssues(label, entries) {
  if (entries.length === 0) {
    return []
  }
  return [label, ...entries.map(({ key, value }) => `  ${key}: ${JSON.stringify(value)}`)]
}

export async function main(projectRoot = process.cwd(), { writeLiteralAllowlist = false } = {}) {
  const localesDir = path.join(projectRoot, 'src', 'renderer', 'src', 'i18n', 'locales')
  const allowlistPath = path.join(projectRoot, 'config', 'localization-zh-literal-allowlist.json')
  const [enCatalog, zhCatalog] = await Promise.all(
    ['en.json', 'zh.json'].map(async (fileName) =>
      JSON.parse(await readFile(path.join(localesDir, fileName), 'utf8'))
    )
  )

  if (writeLiteralAllowlist) {
    const entries = buildChineseLiteralAllowlist(enCatalog, zhCatalog)
    await writeFile(allowlistPath, `${JSON.stringify({ version: 1, entries }, null, 2)}\n`, 'utf8')
    console.log(`Wrote ${entries.length} reviewed Chinese literal exceptions.`)
    return 0
  }

  const literalAllowlist = JSON.parse(await readFile(allowlistPath, 'utf8')).entries
  const issues = analyzeBilingualCatalogPurity({ enCatalog, zhCatalog, literalAllowlist })
  const lines = [
    ...formatIssues('English catalog contains CJK product copy:', issues.englishCjk),
    ...formatIssues(
      'Chinese catalog contains unreviewed Latin-only product copy:',
      issues.unknownChineseLiterals
    ),
    ...formatIssues(
      'Chinese catalog contains untranslated English UI nouns:',
      issues.mixedChineseEnglish
    ),
    ...formatIssues(
      'Chinese literal allowlist contains stale entries:',
      issues.staleChineseLiterals
    )
  ]

  if (lines.length > 0) {
    console.error(lines.join('\n'))
    return 1
  }

  console.log(
    `Verified bilingual catalog purity with ${literalAllowlist.length} reviewed Chinese literal exceptions.`
  )
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const exitCode = await main(process.cwd(), {
    writeLiteralAllowlist: process.argv.includes('--write-literal-allowlist')
  })
  process.exitCode = exitCode
}
