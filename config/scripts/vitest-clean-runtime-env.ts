// A test run launched from inside a running Studio (an Agent's shell, a build step) inherits the
// app's own runtime variables. Updater and task-bus suites read them as configuration, so they
// passed from a clean terminal and failed from an Agent. Drop them before any suite loads;
// a suite that needs one sets it itself.
const INHERITED_RUNTIME_VARIABLES = [
  'ORCA_STUDIO_MODE',
  'ORCA_TASK_BUS_READ_MODEL',
  'ORCA_TASK_BUS_DISPATCH',
  'ORCA_APP_VERSION',
  'ORCA_USER_DATA_PATH'
] as const

for (const name of INHERITED_RUNTIME_VARIABLES) {
  delete process.env[name]
}
