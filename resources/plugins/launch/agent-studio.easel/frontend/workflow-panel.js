import { element, content, bindAction, option } from './panel-bridge.js'

let recipes = []
function showRecipe() {
  const recipe = recipes.find((entry) => entry.id === element('workflow-list').value)
  element('workflow-description').textContent = recipe
    ? `${recipe.description}\n${recipe.skills.join(' → ')}`
    : ''
}
export async function refreshWorkflows() {
  const result = await content('workflows.list')
  recipes = result.items
  const list = element('workflow-list')
  const selected = list.value
  list.replaceChildren(...recipes.map((recipe) => option(recipe.id, recipe.title)))
  list.value = recipes.some((recipe) => recipe.id === selected) ? selected : (recipes[0]?.id ?? '')
  showRecipe()
}
element('workflow-list').addEventListener('change', showRecipe)
bindAction('workflow-refresh', 'workflow-status', refreshWorkflows)
bindAction('workflow-prepare', 'workflow-status', async () => {
  const id = element('workflow-list').value
  const input = element('workflow-input').value.trim()
  if (!id || !input) {
    throw new Error('请选择模板并输入材料 · Choose a recipe and supply input')
  }
  await content('workflows.prepare', { id, input })
  element('workflow-status').textContent =
    '流程任务已准备，请选择同工作区岗位 Agent，经 n8n 执行或检查后发送草稿。'
})
