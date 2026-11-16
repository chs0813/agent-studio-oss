import { writeFile, rm } from 'node:fs/promises'
import { join, basename } from 'node:path'
import { expect, test } from './helpers/orca-app'
import { getActiveWorktreeContext } from './helpers/markdown-ordered-list-exit'
import { waitForActiveWorktree } from './helpers/store'

// Why: exercise the shipped local worker with a real PDF, without downloading
// a private document or enabling PDF scripting to make the fixture work.
function testPdf(): string {
  const stream = 'BT /F1 18 Tf 20 100 Td (Studio PDF security baseline) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /OpenAction 6 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /S /JavaScript /JS (globalThis.__studioPdfScriptRan = true;) >>'
  ]
  let pdf = '%PDF-1.7\n'
  const offsets = [0]
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf))
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  }
  const startxref = Buffer.byteLength(pdf)
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  pdf += offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join('')
  return `${pdf}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${startxref}\n%%EOF\n`
}

test.describe('renderer dependency security @studio', () => {
  test('PDF worker renders, searches and reopens; Mermaid still renders sanitized SVG', async ({
    orcaPage
  }) => {
    await waitForActiveWorktree(orcaPage)
    const context = await getActiveWorktreeContext(orcaPage)
    const pdfPath = join(context.rootPath, 'studio-security-preview.pdf')
    const diagramPath = join(context.rootPath, 'studio-security-diagram.mmd')
    const pageErrors: string[] = []
    orcaPage.on('pageerror', (error) => pageErrors.push(error.message))
    await writeFile(pdfPath, testPdf())
    await writeFile(diagramPath, 'flowchart LR\n  A[Security baseline] --> B[Verified]\n')
    const openFile = async (filePath: string, language: string): Promise<void> => {
      await orcaPage.evaluate(
        ({ filePath, relativePath, worktreeId, language }) => {
          window.__store!.getState().openFile({
            filePath,
            relativePath,
            worktreeId,
            language,
            mode: 'edit'
          })
        },
        { filePath, relativePath: basename(filePath), worktreeId: context.worktreeId, language }
      )
    }
    const closeFile = async (filePath: string): Promise<void> => {
      await orcaPage.evaluate((target) => {
        const state = window.__store!.getState()
        const file = state.openFiles.find((entry) => entry.filePath === target)
        if (file) {
          state.closeFile(file.id)
        }
      }, filePath)
    }
    try {
      for (let cycle = 0; cycle < 3; cycle += 1) {
        const workersBefore = new Set(orcaPage.workers())
        await openFile(pdfPath, 'pdf')
        await expect(orcaPage.locator('.pdfViewer .textLayer')).toContainText(
          'Studio PDF security baseline'
        )
        await expect(orcaPage.locator('.pdfViewer canvas')).toBeVisible()
        const documentWorkers = orcaPage.workers().filter((worker) => !workersBefore.has(worker))
        // Why: disappearing DOM alone does not prove that PDF worker memory
        // was released. Track the real worker through the close lifecycle.
        expect(documentWorkers.length).toBeGreaterThan(0)
        await orcaPage.keyboard.press('ControlOrMeta+f')
        const find = orcaPage.getByPlaceholder(/Find in page|在页面中查找|查找页面/)
        await expect(find).toBeVisible()
        await find.fill('baseline')
        await expect(orcaPage.locator('.pdfViewer .highlight')).toBeVisible()
        await find.press('Escape')
        await closeFile(pdfPath)
        await expect(orcaPage.locator('.pdfViewer')).toHaveCount(0)
        await expect
          .poll(
            () => documentWorkers.filter((worker) => orcaPage.workers().includes(worker)).length
          )
          .toBe(0)
      }
      expect(
        await orcaPage.evaluate(() => Reflect.get(window, '__studioPdfScriptRan'))
      ).toBeUndefined()
      await openFile(diagramPath, 'mermaid')
      await expect(orcaPage.locator('.mermaid-block svg')).toBeVisible()
      await expect(orcaPage.locator('.mermaid-block')).toContainText('Verified')
      await expect(orcaPage.locator('.mermaid-block script')).toHaveCount(0)
      await closeFile(diagramPath)
      await expect(orcaPage.locator('.mermaid-block')).toHaveCount(0)
      expect(pageErrors).toEqual([])
    } finally {
      await closeFile(pdfPath)
      await closeFile(diagramPath)
      await rm(pdfPath, { force: true })
      await rm(diagramPath, { force: true })
    }
  })
})
