/** Hidden, isolated source-panel qualification; no application installation or Agent dispatch. */
import { app, BrowserWindow, ipcMain } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createEaselContentOperations } from '../../src/main/media/easel-content-operations.ts'
import { easelWorkflowReadSchemas } from '../../src/shared/media/easel-workflow-recipes.ts'
import { z } from 'zod'

const directory = process.env.EASEL_RECIPE_PROOF_DIRECTORY
const project = process.env.EASEL_RECIPE_PROOF_PROJECT
if (!directory || !project || process.env.ORCA_BACKGROUND_LAUNCH !== '1') {
  throw new Error('Isolated background recipe acceptance required')
}
app.setPath('userData', join(directory, 'profile'))
app.commandLine.appendSwitch('remote-debugging-port', '0')
app.dock?.hide()
const content = createEaselContentOperations({
  bundleRoot: join(project, 'resources/plugins/launch/agent-studio.easel'),
  resolveContext: async () => ({ path: join(directory, 'workspace'), executionHostId: 'local' }),
  chooseFiles: async () => []
})
const schema = z.discriminatedUnion('operation', easelWorkflowReadSchemas)
ipcMain.handle('easel-recipe-proof:content', async (_event, input) => {
  const request = schema.parse(input)
  const result = await content.execute(request)
  if (result.value.kind === 'workflow_task') {
    writeFileSync(join(directory, `${result.value.id}.json`), JSON.stringify(result, null, 2))
  }
  return result
})
ipcMain.handle('easel-recipe-proof:state', () => ({
  visible: BrowserWindow.getAllWindows().some((window) => window.isVisible()),
  focused: Boolean(BrowserWindow.getFocusedWindow())
}))
ipcMain.on('easel-recipe-proof:finish', () => app.quit())
app.on('window-all-closed', () => app.quit())
const deadline = setTimeout(() => app.quit(), 45000)
app.on('before-quit', () => clearTimeout(deadline))
app
  .whenReady()
  .then(async () => {
    const window = new BrowserWindow({
      show: false,
      focusable: false,
      skipTaskbar: true,
      width: 1200,
      height: 1100,
      webPreferences: {
        preload: join(directory, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    })
    await window.loadFile(join(project, 'resources/plugins/launch/agent-studio.easel/panel.html'))
  })
  .catch((error) => {
    process.stderr.write(String(error))
    app.quit()
  })
