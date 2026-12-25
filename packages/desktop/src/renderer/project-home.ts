import type { NewProjectInput } from '../shared/new-project-form.js'
import { starterDraft } from '../shared/project-threads.js'
import type { ProjectView } from '../shared/protocol.js'
import { plainErrorText } from './plain-error.js'

export const DEFAULT_HOME_HEADING = 'What would you like to work on?'

/** The greeting of a new conversation with no project, by the local clock. */
export function homeGreeting(now: Date): string {
	const hour = now.getHours()
	if (hour >= 5 && hour < 12) return 'Good morning'
	if (hour >= 12 && hour < 18) return 'Good afternoon'
	if (hour >= 18 && hour < 23) return 'Good evening'
	return 'Working late?'
}

/** The heading above an empty conversation: a real project names itself, otherwise the greeting. */
export function projectHomeHeading(
	project: Pick<ProjectView, 'name' | 'palId' | 'isChat'> | undefined,
	now: Date = new Date(),
): string {
	const parts = projectHomeHeadingParts(project)
	return parts ? `${parts.before}${parts.name}${parts.after}` : homeGreeting(now)
}

/**
 * The same heading in three parts, so the project's name can be drawn in the display face and the
 * rest of the sentence stays in the interface face. `undefined` where the heading names no project.
 */
export function projectHomeHeadingParts(
	project: Pick<ProjectView, 'name' | 'palId' | 'isChat'> | undefined,
): { before: string; name: string; after: string } | undefined {
	if (!project || project.palId !== undefined || project.isChat) return undefined
	return { before: 'What’s next in ', name: project.name, after: '?' }
}

/** The three ideas under an empty conversation: a project has files to explore, an empty folder and a plain chat do not. */
export function homeStarters(
	project: Pick<ProjectView, 'palId' | 'isChat' | 'emptyFolder' | 'folderless'> | undefined,
): readonly [string, string, string] {
	if (!project || project.palId !== undefined || project.isChat)
		return ['Explain something', 'Draft a message', 'Plan a task']
	// A project with no folder has no code to explore: research, writing and planning work now.
	if (project.folderless) return ['Research a topic', 'Draft a document', 'Plan a task']
	// A folder with nothing in it has nothing to explore or review yet.
	if (project.emptyFolder)
		return ['Plan a project', 'Create a first file', 'Describe what you want to build']
	return ['Explore this project', 'Review a change', 'Plan a task']
}

const STARTER_TEXT: Readonly<Record<string, string>> = {
	'Explore this project':
		'Give me a tour of this project: what it does, how it is laid out and where to start.',
	'Review a change': 'Review the latest changes in this folder and point out anything risky.',
	'Plan a task': 'Help me plan this before changing anything: ',
	'Research a topic': 'Research this and tell me what you find: ',
	'Draft a document': 'Draft a document about ',
	'Plan a project': 'Help me plan a new project: ',
	'Create a first file': 'Create a first file here for ',
	'Describe what you want to build': 'I want to build ',
	'Explain something': 'Explain this to me in plain words: ',
	'Draft a message': 'Draft a message that says: ',
}

/** What an idea puts in the box: the start of a request, never sent by the click. */
export function homeStarterText(label: string): string {
	return STARTER_TEXT[label] ?? starterDraft(label)
}

/**
 * Said when the folder of a new project is a project already: it is opened as it is, and what was
 * typed for a new one is named as not applied.
 */
export function alreadyAddedText(name: string, input: NewProjectInput): string {
	const opened = `“${name}” is already in your projects, so it was opened.`
	const left = [
		...(input.name.trim() !== name ? ['name'] : []),
		...(input.brief ? ['goal'] : []),
		...(input.icon ? ['icon'] : []),
		...((input.folders?.length ?? 0) > 1 ? ['other folders'] : []),
	]
	const last = left.pop()
	if (!last) return opened
	const list = left.length > 0 ? `${left.join(', ')} and ${last}` : last
	const were = left.length > 0 || last === 'other folders' ? 'were' : 'was'
	return `${opened} The ${list} you entered ${were} not applied.`
}

/** Electron prefixes a rejected invoke with its own words; the cause is what follows. */
export function newProjectFailure(failure: unknown): Error {
	return new Error(plainErrorText(failure, 'create the new project'))
}
