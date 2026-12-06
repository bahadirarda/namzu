import type { ReactElement } from 'react'
import { ProjectSettingsAdvanced } from './project-settings-advanced.js'
import { ProjectSettingsEnvironment } from './project-settings-environment.js'
import type { ProjectSettingsSectionId } from './project-settings-open.js'
import { ProjectSettingsUsage } from './project-settings-usage.js'

export type { ProjectSettingsSectionId }
export interface ProjectSettingsSection {
	id: ProjectSettingsSectionId
	label: string
	order: number
	Component: (props: { projectId: string; close(): void }) => ReactElement
}
export const PROJECT_SETTINGS_SECTIONS: readonly ProjectSettingsSection[] = [
	{ id: 'environment', label: 'Environment', order: 3, Component: ProjectSettingsEnvironment },
	{ id: 'usage', label: 'Usage', order: 4, Component: ProjectSettingsUsage },
	{ id: 'advanced', label: 'Advanced', order: 5, Component: ProjectSettingsAdvanced },
]
