import { configureStudioRuntimeEnvironment } from '../../shared/agent-studio/studio-mode'

// Why: Finder and installed-app launches do not inherit shell feature flags;
// establish Studio safety gates before main-process services load.
configureStudioRuntimeEnvironment()
