import { isAbsolute, join, normalize } from 'node:path'

/** Where a new project's folder is made when the person did not choose one. */
export interface ProjectsFolder {
	path: string
	/** What decided it, for the log and for tests. */
	source: 'environment' | 'setting' | 'profile' | 'documents'
}

export interface ProjectsFolderInput {
	/** `NAMZU_PROJECTS_DIR`: an organisation, a test or a script sets it for every window. */
	environment?: string | undefined
	/** The "Default projects folder" setting; empty means none. */
	setting?: string | undefined
	/** The person's Documents folder. */
	documents: string
	/** Set for a test or portable profile: a folder inside that profile, so nothing reaches the real Documents. */
	profileFolder?: string | undefined
}

function usable(value: string | undefined): string | undefined {
	const text = value?.trim()
	// A relative path would land wherever the app happened to start; it is not a place.
	return text && isAbsolute(text) ? normalize(text) : undefined
}

/**
 * The one answer to "where does a new project go": the environment variable, then the setting, then
 * the profile's own folder for a test or portable profile, then Documents/Namzu. The folder creator
 * and the check that Namzu made a folder (so a rename moves it) read this same answer.
 */
export function resolveProjectsFolder(input: ProjectsFolderInput): ProjectsFolder {
	const environment = usable(input.environment)
	if (environment) return { path: environment, source: 'environment' }
	const setting = usable(input.setting)
	if (setting) return { path: setting, source: 'setting' }
	if (input.profileFolder) return { path: input.profileFolder, source: 'profile' }
	return { path: join(input.documents, 'Namzu'), source: 'documents' }
}

/** The line the New project form shows: where the folder will be made, in plain words. */
export function projectsFolderNote(folder: ProjectsFolder): string {
	return `Namzu makes the folder in ${folder.path}.`
}
