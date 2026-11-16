// shortcut: private 5.7.6/5.8.4 exports; revalidate the native factory before enabling another release.
/** The original service factory does not call the full App's background-services entry. */
export function workBuddyOriginalRegistrationScript(): string {
  return String.raw`
const fs = require('node:fs')
const path = require('node:path')
console.log = console.error
const request = JSON.parse(fs.readFileSync(0, 'utf8'))
const mainRoot = path.join(process.argv[1], 'main')
const original = name => require(path.join(mainRoot, name))
const logger = { info() {}, warn() {}, error() {} }
let owner, database, runtimeManager, conversationsOwner, errorCode, startingOwner, closing, finishing
function close() {
  return closing ??= (async () => {
    await startingOwner?.catch(() => {})
    try {
      try { await conversationsOwner?.conversationsService._disposeAll() }
      finally { await runtimeManager?.onStop?.() }
    }
    finally {
      try { await owner?.stop() }
      finally { database?.close?.() }
    }
  })()
}
function finish() {
  return finishing ??= (async () => {
    try { await close() }
    catch { errorCode = 'workbuddy_original_owner_close_failed' }
    process.stdout.write(JSON.stringify({ studioWorkBuddyOwner: true,
      sessionId: request.sessionId, ok: !errorCode, ...(errorCode ? { error: errorCode } : {}) }) + '\n')
    process.exit(errorCode ? 1 : 0)
  })()
}
function onTerminate() {
  if (finishing) return
  errorCode = 'workbuddy_original_owner_interrupted'
  void finish()
}
function bindTermination() {
  if (!process.listeners('SIGTERM').includes(onTerminate)) process.on('SIGTERM', onTerminate)
}
bindTermination()
;(async () => {
  const pkg = require(path.join(process.argv[1], 'package.json'))
  if (!['5.7.6', '5.8.4'].includes(pkg.version)) throw new Error('workbuddy_original_owner_version_unsupported')
  if (request.sourceSessionMissing) throw new Error('workbuddy_source_session_unavailable')
  const current = pkg.version === '5.8.4'
  const cache = original('code-cache.js')
  const guard = original('log-acl-guard.js')
  if (current) {
    cache.g('daemon')
    guard.to()
    original('workbuddy-product-config.js').N(mainRoot)
  } else {
    cache.vt()
    cache.ot('daemon')
    original('credential-protection.js').t()
    cache.Ci()
    cache.Dn(mainRoot)
  }
  ;(current ? cache._ : cache.st)({ appPath: process.argv[1], configDir: request.providerHome,
    userDataDir: path.join(request.providerHome, 'app'), locale: 'zh-CN' })
  // Original decorators must register before CellJS snapshots its component registry.
  const bootstrap = original('daemon-bootstrap.js')
  const celljsDeps = original('celljs-deps.js')
  const container = await (current ? original('netdrive-env-route.js').La : guard.Ha)({ baseModules: original('module-base.js').t,
    workbuddyModule: original('module.app-server.js').t, logger })
  database = original('app-server-database2.js').t({ configDir: request.providerHome, logger })
  const celljs = celljsDeps.t(container, { database, getColorScheme: () => undefined })
  // This is the original headless credential contract; no builtin extension identity is supplied.
  const credentialProtectionBootstrap = {
    policy: 'off', symmetricUnavailable: 'unsupported', asymmetricUnavailable: 'unsupported'
  }
  if (current) guard._o(credentialProtectionBootstrap)
  runtimeManager = (current ? original('sidecar-manager.js').i : cache.l)({ credentialProtectionBootstrap,
    getConnectorTokenEnv: () => celljs.connectorService.getSkillOnlyTokenEnv(),
    getAgentExtraEnv: () => ({ WORKBUDDY_CONFIG_DIR: request.providerHome,
      CODEBUDDY_CONFIG_DIR: request.providerHome }),
    resolveProxyEnv: async () => ({}) })
  // The native broker otherwise replaces the running App's endpoint; its discovery belongs to this owner.
  process.env.WORKBUDDY_CONFIG_DIR = request.discoveryHome
  startingOwner = bootstrap.t({ celljs, credentialProtectionBootstrap, runtimeManager,
    platform: { appRootPath: process.argv[1], resourcesPath: path.dirname(process.argv[1]),
      configDir: request.providerHome, dataDir: path.join(request.providerHome, 'app'),
      appVersion: pkg.version, osPlatform: process.platform, appLocale: () => 'zh-CN', isPackaged: true },
    desktopHost: bootstrap.s, logger, rpcHandlerProfile: 'daemon-app-server',
    // The metadata owner has no document engine; the original stop contract still disposes this port.
    docsService: { async dispose() {} } }).then(value => { owner = value; return value })
  await startingOwner
  bindTermination()
  if (finishing) return
  const discoveryPath = path.join(request.discoveryHome, 'wbipc', 'endpoint.json')
  for (let attempt = 0; !fs.existsSync(discoveryPath) && attempt < 100; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  if (!fs.existsSync(discoveryPath)) throw new Error('workbuddy_original_registration_failed')
  // Publication is complete; session restore and native children now use the original configuration.
  process.env.WORKBUDDY_CONFIG_DIR = request.providerHome
  if (typeof request.archived === 'boolean' || typeof request.model === 'string' || request.expert) {
    await celljs.authenticationManager.sessionRestored
    const accountProvider = () => celljs.authenticationManager.currentSessionSubject.getValue()?.account
    if (!accountProvider()?.uid) throw new Error('workbuddy_original_owner_unauthenticated')
    const events = current ? guard.un() : original('conversations.js').pt()
    conversationsOwner = (current ? original('node.js').n : original('handlers.js').x)({ eventBus: events, context: {
      homeDir: request.providerHome, logger, http: celljs.restOperations,
      accountProvider, bus: events, sqlite: database.getRawSqliteDb()
    } })
    // The native task-status RPC protects terminal outcomes; explicit UI changes use this original port.
    if (typeof request.model === 'string') {
      await conversationsOwner.localConversations.patchConversation(request.sessionId, {
        model: request.model
      })
      return
    }
    if (typeof request.archived === 'boolean') {
      await conversationsOwner.localConversations.patchConversation(request.sessionId, {
        status: request.archived ? 'archived' : 'active'
      })
      return
    }
  }
  const loaded = await owner.server.invokeLocal('session:load', request.sessionId, { cwd: request.cwd })
  bindTermination()
  if (loaded?.sessionId !== request.sessionId || loaded?.loaded !== true) {
    throw new Error('workbuddy_original_registration_failed')
  }
  if (request.expert) {
    await conversationsOwner.localConversations.patchConversation(request.sessionId, request.expert)
  }
})().catch(error => {
  errorCode = ['workbuddy_original_owner_version_unsupported', 'workbuddy_source_session_unavailable'].includes(error.message)
    ? error.message : 'workbuddy_original_registration_failed'
}).finally(finish)
`
}
