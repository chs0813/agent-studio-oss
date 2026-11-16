// Studio shows Easel in Chinese only: "热点雷达 · Trending topics" → "热点雷达".
// Display-only: values sent to the host are untouched; text without Chinese is left as is.
const CJK = /[㐀-鿿]/
const LATIN_TAIL = /^[A-Z][\x20-\x7e‘-”…]+$/

export function chineseOnly(text) {
  if (!text || !CJK.test(text)) {
    return text
  }
  const dot = text.lastIndexOf(' · ')
  if (dot > 0 && CJK.test(text.slice(0, dot)) && LATIN_TAIL.test(text.slice(dot + 3))) {
    return chineseOnly(text.slice(0, dot))
  }
  const match = text.match(/^([\s\S]*[㐀-鿿][。！？…）」]?)\s+([A-Z][\x20-\x7e‘-”…]*)$/)
  if (match && /[a-z]{2}/.test(match[2])) {
    return match[1]
  }
  return text
}

function normalize(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const next = chineseOnly(node.nodeValue)
    if (next !== node.nodeValue) {
      node.nodeValue = next
    }
    return
  }
  if (
    node.nodeType !== Node.ELEMENT_NODE ||
    node.closest('textarea, pre, code, [contenteditable]')
  ) {
    return
  }
  for (const name of ['placeholder', 'aria-label', 'title']) {
    const value = node.getAttribute(name)
    const next = value && chineseOnly(value)
    if (next && next !== value) {
      node.setAttribute(name, next)
    }
  }
  for (const child of node.childNodes) {
    normalize(child)
  }
}

export function installChineseDisplay(root = document.body) {
  normalize(root)
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'characterData') {
        normalize(record.target)
      }
      for (const node of record.addedNodes) {
        normalize(node)
      }
    }
  }).observe(root, { childList: true, subtree: true, characterData: true })
}
