import { build } from 'esbuild'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

const dir = import.meta.dirname
const mode = process.argv.includes('--production') ? 'production' : 'development'
const editor = process.argv.includes('--react-flow') ? 'react-flow' : 'flowgram'
await mkdir(resolve(dir, 'dist'), { recursive: true })
const result = await build({
  absWorkingDir: dir,
  entryPoints: ['renderer.tsx'],
  bundle: true,
  outfile: 'dist/renderer.js',
  metafile: true,
  minify: mode === 'production',
  format: 'esm',
  jsx: 'automatic',
  define: {
    'process.env.NODE_ENV': JSON.stringify(mode),
    'process.env.STUDIO_SPIKE_EDITOR': JSON.stringify(editor)
  },
  alias: {
    react: resolve(dir, 'node_modules/react'),
    'react-dom': resolve(dir, 'node_modules/react-dom'),
    zod: resolve(dir, '../../../node_modules/zod')
  },
  plugins: [
    {
      name: 'isolated-candidate',
      setup(builder) {
        builder.onResolve({ filter: /^\.\/flowgram-canvas$/ }, () => ({
          path: resolve(
            dir,
            editor === 'react-flow' ? 'react-flow-canvas.tsx' : 'flowgram-canvas.tsx'
          )
        }))
      }
    }
  ]
})
// Reuse the canonical color tokens without adding the product's full CSS/runtime to the spike.
const css = await readFile(resolve(dir, '../../../src/renderer/src/assets/main.css'), 'utf8')
const tokens = [...css.matchAll(/(?:^|\n)(:root|\.dark)\s*\{[^}]+\}/g)].map((m) => m[0]).join('\n')
if (!tokens.includes('--background')) {
  throw new Error('Canonical tokens not found')
}
await writeFile(resolve(dir, 'dist/tokens.css'), tokens)
await writeFile(
  resolve(dir, 'dist/index.html'),
  '<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data:; connect-src \'none\'"><link rel="stylesheet" href="tokens.css"><link rel="stylesheet" href="renderer.css"><div id="root"></div><script type="module" src="renderer.js"></script></html>'
)
const js = await readFile(resolve(dir, 'dist/renderer.js'))
const inputs = Object.keys(result.metafile.inputs)
if (inputs.some((input) => /runtime-js|langchain|src\/main\//.test(input))) {
  throw new Error('Execution code leaked into renderer')
}
if (editor === 'react-flow' && inputs.some((input) => input.includes('@flowgram.ai'))) {
  throw new Error('Comparison candidates must not share runtime imports')
}
const metrics = {
  mode,
  editor,
  javascriptBytes: js.length,
  gzipBytes: gzipSync(js).length,
  inputs: Object.keys(result.metafile.inputs).length
}
await writeFile(resolve(dir, 'dist/bundle-metrics.json'), JSON.stringify(metrics, null, 2))
console.log(JSON.stringify(metrics))
