import type { ReactElement } from 'react'
import { ProjectSettingsAdvanced } from './project-settings-advanced.js'
import { ProjectSettingsEnvironment } from './project-settings-environment.js'
import { ProjectSettingsGeneral } from './project-settings-general.js'
import { ProjectSettingsMemory } from './project-settings-memory.js'
import { ProjectSettingsSchedules } from './project-settings-schedules.js'
import { ProjectSettingsUsage } from './project-settings-usage.js'

export type ProjectSettingsSectionId =
	| 'general'
	| 'memory'
	| 'environment'
	| 'schedules'
	| 'usage'
	| 'advanced'

export interface ProjectSectionProps {
	projectId: string
	close(): void
	/** Told of each save a field starts, so closing waits for it; false keeps the dialog up. */
	track?(save: Promise<boolean>): void
	/** Opens a conversation the section started (the memory assist turn). */
	openConversation?(sessionId: string): void
}
export interface ProjectSettingsSection {
	id: ProjectSettingsSectionId
	label: string
	order: number
	Component: (props: ProjectSectionProps) => ReactElement | null
}

/** The left navigation of Project settings, in order. A section file owns its own body. */
export const PROJECT_SETTINGS_SECTIONS: readonly ProjectSettingsSection[] = [
	{ id: 'general', label: 'General', order: 0, Component: ProjectSettingsGeneral },
	{ id: 'memory', label: 'Memory', order: 1, Component: ProjectSettingsMemory },
	{ id: 'environment', label: 'Environment', order: 2, Component: ProjectSettingsEnvironment },
	{ id: 'schedules', label: 'Schedules', order: 3, Component: ProjectSettingsSchedules },
	{ id: 'usage', label: 'Usage', order: 4, Component: ProjectSettingsUsage },
	{ id: 'advanced', label: 'Advanced', order: 5, Component: ProjectSettingsAdvanced },
]

/** An unknown id (an older link, a typo) opens the first section. */
export function sectionById(id: string | undefined): ProjectSettingsSection {
	return PROJECT_SETTINGS_SECTIONS.find((item) => item.id === id) ?? PROJECT_SETTINGS_SECTIONS[0]
}
