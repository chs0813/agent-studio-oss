import { describe, expect, it } from 'vitest'

import {
  analyzeBilingualCatalogPurity,
  buildChineseLiteralAllowlist
} from './verify-bilingual-catalog-purity.mjs'

describe('verify-bilingual-catalog-purity', () => {
  it('rejects Chinese product copy in English and untranslated English copy in Chinese', () => {
    const issues = analyzeBilingualCatalogPurity({
      enCatalog: { title: '工作流', action: 'Continue' },
      zhCatalog: { title: '工作流', action: 'Continue' },
      literalAllowlist: []
    })

    expect(issues.englishCjk).toEqual([{ key: 'title', value: '工作流' }])
    expect(issues.unknownChineseLiterals).toEqual([{ key: 'action', value: 'Continue' }])
    expect(issues.mixedChineseEnglish).toEqual([])
  })

  it('accepts native language names, protected brands, and exact reviewed literals', () => {
    const enCatalog = {
      settings: { appearance: { language: { chinese: '中文（简体）' } } },
      brand: 'Codex',
      protocol: 'WebSocket'
    }
    const zhCatalog = {
      settings: { appearance: { language: { chinese: '中文（简体）' } } },
      brand: 'Codex',
      protocol: 'WebSocket'
    }
    const literalAllowlist = buildChineseLiteralAllowlist(enCatalog, zhCatalog)

    expect(literalAllowlist).toEqual([{ key: 'protocol', value: 'WebSocket' }])
    expect(analyzeBilingualCatalogPurity({ enCatalog, zhCatalog, literalAllowlist })).toEqual({
      englishCjk: [],
      unknownChineseLiterals: [],
      mixedChineseEnglish: [],
      staleChineseLiterals: []
    })
  })

  it('rejects changed and stale Chinese literal exceptions', () => {
    const issues = analyzeBilingualCatalogPurity({
      enCatalog: { action: 'Continue', translated: 'Cancel' },
      zhCatalog: { action: 'Proceed', translated: '取消' },
      literalAllowlist: [
        { key: 'action', value: 'Continue' },
        { key: 'translated', value: 'Cancel' }
      ]
    })

    expect(issues.unknownChineseLiterals).toEqual([{ key: 'action', value: 'Proceed' }])
    expect(issues.staleChineseLiterals).toEqual([
      { key: 'action', value: 'Continue' },
      { key: 'translated', value: 'Cancel' }
    ])
  })

  it('rejects untranslated UI nouns embedded in Chinese copy', () => {
    const issues = analyzeBilingualCatalogPurity({
      enCatalog: { message: 'Send the Agent output to the Room' },
      zhCatalog: { message: '把 Agent 输出发送到 Room' },
      literalAllowlist: []
    })

    expect(issues.mixedChineseEnglish).toEqual([
      { key: 'message', value: '把 Agent 输出发送到 Room' }
    ])
  })
})
