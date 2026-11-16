import { app, BrowserWindow } from 'electron'
import { mkdirSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  decodePng,
  encodeIco,
  resizeImage,
  ICO_FRAME_SIZES
} from '../../config/scripts/trim-windows-icon-source.mjs'

const root = join(import.meta.dirname, '..', '..')
const source = join(root, 'docs', 'agent-studio', 'app-icon')
const iconsetRoot = process.argv[2]
if (!iconsetRoot) {
  throw new Error('Pass an owned temporary directory for the macOS iconset.')
}
const profile = join(iconsetRoot, 'electron-user-data')
mkdirSync(profile, { recursive: true })
app.setPath('userData', profile)
if (process.platform === 'darwin') {
  app.setActivationPolicy('prohibited')
}

app
  .whenReady()
  .then(async () => {
    const window = new BrowserWindow({
      show: false,
      focusable: false,
      skipTaskbar: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
    })
    try {
      await window.loadURL(
        'data:text/html,<meta charset="utf-8"><title>Studio icon generator</title>'
      )
      const render = async (name, size) => {
        const svg = await readFile(join(source, name), 'utf8')
        const data = await window.webContents.executeJavaScript(`(async () => {
      const image = new Image();
      image.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(Buffer.from(svg).toString('base64'))};
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = ${size};
      canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size});
      return canvas.toDataURL('image/png').split(',')[1];
    })()`)
        return Buffer.from(data, 'base64')
      }
      const save = async (name, svg, size) => {
        const target = join(root, name)
        await mkdir(dirname(target), { recursive: true })
        const bytes = await render(svg, size)
        await writeFile(target, bytes)
        return bytes
      }
      await writeFile(
        join(root, 'resources/logo.svg'),
        await readFile(join(source, 'logo-mark-white.svg'))
      )
      await writeFile(
        join(root, 'resources/logo-dark.svg'),
        await readFile(join(source, 'logo-mark-dark.svg'))
      )
      const composer = (await readFile(join(source, 'app-icon-full.svg'), 'utf8')).replace(
        'rx="22.5"',
        'rx="0"'
      )
      await writeFile(join(root, 'resources/icon-source/icon.icon/Assets/studio.svg'), composer)
      const full = await save('resources/icon.png', 'app-icon-full.svg', 1024)
      await writeFile(join(root, 'resources/build/icon.png'), full)
      await save('resources/icon-dev.png', 'app-icon-macos-dev.svg', 1024)
      await save('resources/app-icons/studio-dark.png', 'app-icon-macos.svg', 1024)
      await save('resources/app-icons/studio-light.png', 'app-icon-macos-light.svg', 1024)
      await save('resources/app-icons/studio-light-full.png', 'app-icon-full-light.svg', 1024)
      await save('resources/app-icons/studio-dev-full.png', 'app-icon-full-dev.svg', 1024)
      await save('resources/tray/studio-menu-barTemplate.png', 'tray-template.svg', 22)
      await save('resources/tray/studio-menu-barTemplate@2x.png', 'tray-template.svg', 44)
      for (const size of [16, 24, 32, 48, 64, 96, 128, 256, 512, 1024]) {
        await save(`resources/build/icons/${size}x${size}.png`, 'app-icon-full.svg', size)
      }
      const image = decodePng(full)
      await writeFile(
        join(root, 'resources/build/icon.ico'),
        encodeIco(ICO_FRAME_SIZES.map((size) => resizeImage(image, size, size)))
      )
      const iconset = join(iconsetRoot, 'Studio.iconset')
      await mkdir(iconset, { recursive: true })
      for (const size of [16, 32, 128, 256, 512]) {
        await writeFile(
          join(iconset, `icon_${size}x${size}.png`),
          await render('app-icon-macos.svg', size)
        )
        await writeFile(
          join(iconset, `icon_${size}x${size}@2x.png`),
          await render('app-icon-macos.svg', size * 2)
        )
      }
      console.log(
        'Generated Studio PNG, ICO and macOS iconset assets from the approved SVG originals.'
      )
    } finally {
      window.destroy()
      app.quit()
    }
  })
  .then(() => app.quit())
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
