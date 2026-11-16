// Ordinary UI vocabulary that reads like a brand but is not one. Every locale should translate
// these, so the policy must neither pin the whole value to English nor revert the translation
// inside a sentence. The product-name homonyms (Continue.dev, the agent entries) stay Latin
// through ENGLISH_ONLY_KEY_PREFIXES, which matches on the catalog key rather than the word.

// Renderings a locale is expected to use. They are translations, never machine-translation
// errors, so a brand revert must leave them alone. Nonsense forms that share the same English
// term (zh 回购 "repurchase agreement", ja 端子 "electrical connector", es "Comprometerse")
// stay in BRAND_MISTRANSLATIONS and keep getting reverted.
const GENERIC_TERM_FAMILIES = [
  {
    terms: ['Agent', 'Agents', 'agent', 'agents'],
    renderings: {
      ko: ['에이전트'],
      ja: ['エージェント'],
      zh: ['代理', '智能体'],
      es: ['Agente', 'agente', 'Agentes', 'agentes']
    }
  },
  {
    terms: ['Room', 'Rooms', 'room', 'rooms'],
    renderings: {
      ko: ['룸'],
      ja: ['ルーム'],
      zh: ['房间'],
      es: ['Sala', 'sala', 'Salas', 'salas']
    }
  },
  {
    terms: ['Commit', 'Commits', 'commit', 'commits'],
    renderings: {
      ko: ['커밋'],
      ja: ['コミット'],
      zh: ['提交'],
      es: [
        'Confirmación',
        'confirmación',
        'Confirmaciones',
        'confirmaciones',
        'Confirmar',
        'confirmar'
      ]
    }
  },
  {
    terms: ['Continue'],
    renderings: {
      ko: ['계속하다', '계속'],
      ja: ['続ける', '続行'],
      zh: ['继续'],
      es: ['Continuar', 'continuar']
    }
  },
  {
    terms: ['Repo', 'Repos', 'repo', 'repos'],
    renderings: {
      ko: ['저장소', '레포'],
      ja: ['リポジトリ', 'リポ'],
      zh: ['存储库', '仓库'],
      es: ['Repositorio', 'repositorio', 'Repositorios', 'repositorios']
    }
  },
  {
    terms: ['Terminal', 'Terminals', 'terminal', 'terminals'],
    renderings: {
      ko: ['터미널'],
      ja: ['ターミナル'],
      zh: ['终端'],
      es: ['Terminales', 'terminales']
    }
  }
]

export const LOCALIZABLE_GENERIC_TERMS = new Set(
  GENERIC_TERM_FAMILIES.flatMap((family) => family.terms)
)

const RENDERINGS_BY_TERM = new Map(
  GENERIC_TERM_FAMILIES.flatMap((family) => family.terms.map((term) => [term, family.renderings]))
)

export function isLocalizableGenericTerm(term) {
  return LOCALIZABLE_GENERIC_TERMS.has(term)
}

export function isCanonicalGenericRendering(term, locale, form) {
  return RENDERINGS_BY_TERM.get(term)?.[locale]?.includes(form) ?? false
}

export function canonicalGenericRenderings(locale) {
  return GENERIC_TERM_FAMILIES.flatMap((family) =>
    (family.renderings[locale] ?? []).map((form) => ({ form, terms: family.terms }))
  )
}

export function translateGenericUiTerms(value, enValue, locale, sourceValue = value) {
  let result = value
  for (const family of GENERIC_TERM_FAMILIES) {
    const target = family.renderings[locale]?.at(-1)
    if (!target) {
      continue
    }
    const familyPresent = family.terms.some((term) =>
      new RegExp(`(^|[^A-Za-z])${escapeRegExp(term)}($|[^A-Za-z])`, 'i').test(enValue)
    )
    if (!familyPresent) {
      continue
    }
    // Why: Spanish commit mistranslations are repaired to the English Git term because a
    // context-free verb/noun translation would be less accurate than the canonical fallback.
    if (
      locale === 'es' &&
      family.terms.includes('Commit') &&
      !family.terms.some((term) => sourceValue.includes(term))
    ) {
      continue
    }
    for (const term of family.terms) {
      const pattern = new RegExp(`(?<![A-Za-z])\\s*${escapeRegExp(term)}\\s*(?![A-Za-z])`, 'g')
      result = result.replace(pattern, (match, offset) => {
        const before = result.slice(0, offset)
        const suffix = result.slice(offset + match.length, offset + match.length + 9)
        // Flags and executable subcommands are syntax, not interface prose.
        if (before.trimEnd().endsWith('--') || /(?:^|\s)orca$/i.test(before.trimEnd())) {
          return match
        }
        // Why: names such as agents.md are identifiers even when their stem is an ordinary UI noun.
        if (/^\s*\.[A-Za-z0-9]/.test(suffix)) {
          return match
        }
        // Why: Japanese catalog policy keeps the Agent product label Latin while accepting
        // already-localized Skills filters as valid translations.
        if (locale === 'ja' && term.toLowerCase().startsWith('agent')) {
          return match.replace(
            /agents?/i,
            (word) => `${word[0].toUpperCase()}${word.slice(1).toLowerCase()}`
          )
        }
        if (term.toLowerCase() === 'agent' && /^\s*Gateway\b/i.test(suffix)) {
          return match
        }
        if (term.toLowerCase() === 'commit' && /git\s*$/i.test(before)) {
          return match
        }
        // Why: Korean UI convention keeps established Latin technical nouns and only re-glues particles.
        if (
          locale === 'ko' &&
          ['repo', 'terminal'].some((noun) => term.toLowerCase().startsWith(noun))
        ) {
          return match
        }
        if (term.toLowerCase().startsWith('repo') && /(Azure|GitHub|GitLab)\s*$/i.test(before)) {
          return match
        }
        return target
      })
    }
  }
  return result
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function spansOf(value, needle) {
  const spans = []
  for (let at = value.indexOf(needle); at !== -1; at = value.indexOf(needle, at + 1)) {
    spans.push([at, at + needle.length])
  }
  return spans
}

// Why: zh 终端子进程 ("terminal sub-process") contains 端子, so a blind revert of the
// electrical-connector mistranslation would cut a valid word in half.
export function overlapsCanonicalRendering(term, locale, value, start, end) {
  const renderings = RENDERINGS_BY_TERM.get(term)?.[locale] ?? []
  return renderings.some((form) =>
    spansOf(value, form).some(([from, to]) => start < to && from < end)
  )
}
