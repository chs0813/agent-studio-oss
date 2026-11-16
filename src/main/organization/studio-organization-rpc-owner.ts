import type { StudioOrganizationDirectoryOwner } from '../../shared/studio-organization-directory-owner'
import { createStudioOrganizationReader } from './studio-organization-reader'

type DirectoryOwnerSource = Parameters<typeof createStudioOrganizationReader>[0] & {
  saveManagedAgentRole: StudioOrganizationDirectoryOwner['saveRole']
  saveManagedAgentProfile: StudioOrganizationDirectoryOwner['saveProfile']
  saveManagedAgentStructure: StudioOrganizationDirectoryOwner['saveStructure']
  saveManagedAgentOrganization: StudioOrganizationDirectoryOwner['saveOrganization']
}

// Resolve the current desktop store at invocation time, including startup and shutdown.
export function createStudioOrganizationRpcOwner(readSource: () => DirectoryOwnerSource | null) {
  return {
    readStudioOrganization: () => {
      const source = readSource()
      return source ? createStudioOrganizationReader(source)() : null
    },
    getStudioOrganizationDirectoryOwner: (): StudioOrganizationDirectoryOwner | null => {
      const source = readSource()
      return source
        ? {
            getDirectory: () => source.getManagedAgentDirectory(),
            saveRole: (value) => source.saveManagedAgentRole(value),
            saveProfile: (value) => source.saveManagedAgentProfile(value),
            saveStructure: (value) => source.saveManagedAgentStructure(value),
            saveOrganization: (value) => source.saveManagedAgentOrganization(value)
          }
        : null
    }
  }
}
