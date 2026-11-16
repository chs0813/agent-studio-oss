"""Inspect authored HTML inside the existing workspace-bound original renderer."""
import json
from pathlib import Path
import sys

MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from playwright.async_api import Page
from card_render_workspace import main

PROBE = r"""() => {
  const visible = (el) => {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility === 'visible' && Number(s.opacity) > 0;
  };
  const elements = [...document.body.querySelectorAll('*')].filter(visible);
  const colors = new Set(), rounded = [], shadows = [], gradients = [], overflow = [], grids = [];
  for (const el of [document.body, ...elements]) {
    const s = getComputedStyle(el);
    if ([...el.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim())) colors.add(s.color);
    if (s.backgroundColor !== 'rgba(0, 0, 0, 0)') colors.add(s.backgroundColor);
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) if (s['border'+side+'Style'] !== 'none') colors.add(s['border'+side+'Color']);
    if (['borderTopLeftRadius','borderTopRightRadius','borderBottomLeftRadius','borderBottomRightRadius'].some(p => parseFloat(s[p]) !== 0)) rounded.push(el.tagName);
    if (s.boxShadow !== 'none') shadows.push(el.tagName);
    if (s.backgroundImage !== 'none') gradients.push(el.tagName);
    if (el.scrollWidth > el.clientWidth + 2) overflow.push(el.tagName);
    if (s.display === 'grid') grids.push(s.gridTemplateColumns.startsWith('subgrid') ? 'subgrid' : s.gridTemplateColumns.replace(/\[[^\]]*\]/g, '').trim().split(/\s+/).length);
    for (const pseudo of ['::before', '::after']) {
      const p = getComputedStyle(el,pseudo);
      if (p.content !== 'none' && p.content !== 'normal') {
        colors.add(p.color);
        if (p.backgroundColor !== 'rgba(0, 0, 0, 0)') colors.add(p.backgroundColor);
      }
    }
  }
  return {
    visibleText: document.body.innerText,
    tables: [...document.querySelectorAll('table')].filter(visible).map(t => [...t.rows].filter(visible).map(r => [...r.cells].filter(visible).map(c => c.innerText))),
    headings: [...document.querySelectorAll('h1')].filter(visible).map(h => { const s = getComputedStyle(h); return {text:h.innerText,weight:s.fontWeight,family:s.fontFamily,size:s.fontSize,alignment:s.textAlign}; }),
    palette: [...colors].sort(), rounded, shadows, gradients, overflow, grids,
    width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight
  };
}"""


if __name__ == '__main__':
    metadata = Path(sys.argv[1])
    sys.argv = [sys.argv[0], *sys.argv[2:]]
    original = Page.screenshot

    async def screenshot(page, *args, **kwargs):
        metadata.write_text(json.dumps(await page.evaluate(PROBE), ensure_ascii=False, indent=2))
        return await original(page, *args, **kwargs)

    Page.screenshot = screenshot
    try:
        sys.exit(main())
    finally:
        Page.screenshot = original
