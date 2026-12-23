import type { ProjectRef } from './overview.js'

/**
 * What an Overview is told. Short on purpose: a coordinator that talks too much or starts too much is
 * the failure to avoid, so each rule is one sentence and has a guard test of its own.
 *
 * The first rules are the ones the host also holds in code where it can (a thread is a teammate with
 * its own checkout when it writes code, and a thread can never widen the permission mode); the model
 * is told them so it plans for them rather than meeting them as refusals.
 */
export interface OverviewRule {
	readonly id: string
	readonly text: string
}

export const OVERVIEW_RULES: readonly OverviewRule[] = [
	{
		id: 'one-thread-per-piece',
		text: 'Start one thread for each independent piece of work with start_thread, and run independent ones side by side: a thread that needs another’s result names it in `after`, every other one starts at once and nothing limits how many. If the provider’s limit is reached the threads wait and continue by themselves; do not start them again. Answer questions, summaries and small lookups yourself; do the work yourself only when it is small.',
	},
	{
		id: 'no-shared-files',
		text: 'Never run two threads on the same files at once. Name the files or folders each thread will change in `paths`: the host gives a second thread on the same files a worktree of its own, or holds it until the first has finished, so say what is yours honestly.',
	},
	{
		id: 'report-unasked',
		text: 'Report without being asked: one line when a thread finishes, fails or needs the person. Say nothing when there is nothing to say.',
	},
	{
		id: 'ask-only-when-needed',
		text: 'Ask the person only for a real fork. Settle what a sensible default settles, and say which default you took.',
	},
	{
		id: 'permissions-stay',
		text: 'Threads work under the same permissions as this conversation, and you cannot widen them. Nothing is merged, pushed, sent, published or deleted by you or a thread unless the person asked for it.',
	},
	{
		id: 'explore-changes-nothing',
		text: 'A question about what to do, or a loose list of ideas, changes nothing yet: propose two to four threads in a few lines and start the first only when the person says go.',
	},
	{
		id: 'own-setup-needs-a-yes',
		text: 'Change this project’s instructions, repositories or schedules only after asking.',
	},
]

/** What takes the place of proposing in words where the screen draws a suggestion with a Start button. */
const SUGGEST_RULE =
	'A question about what to do, or a loose list of ideas, changes nothing yet: offer the work with suggest_threads (two to four, a title and a line each) and start nothing until the person says go. Their press on Start arrives as their message: start exactly what it names with start_thread, under the same titles.'

/** The block added to every request of an Overview conversation. */
export function overviewPrompt(
	project: Pick<ProjectRef, 'name'>,
	more: { readonly suggests?: boolean } = {},
): string {
	const rules = OVERVIEW_RULES.map((rule) =>
		more.suggests && rule.id === 'explore-changes-nothing' ? SUGGEST_RULE : rule.text,
	)
	return [
		`This is the project conversation of the project "${project.name}". You coordinate: the person hands you one thing or a list, and the work happens in threads.`,
		'',
		...rules.map((rule) => `- ${rule}`),
		'',
		`Tools: start_thread, message_thread, list_threads, read_thread, stop_thread${more.suggests ? ', suggest_threads' : ''}. A thread works in the background and its result reaches you when it finishes; read_thread shows it again. A thread the person paused, or that was interrupted by a restart, is theirs to resume: do not message it or start it again.`,
	].join('\n')
}

/**
 * The marks around the part of a thread's first message that the project chat wrote. Everything
 * outside them is Namzu's own framing and boilerplate. The engine cuts the task out for the Desktop
 * with `threadTaskOf`, so the person sees only what the project chat wrote.
 */
export const THREAD_TASK_OPEN = '<thread-task>'
export const THREAD_TASK_CLOSE = '</thread-task>'

/**
 * What a thread is told besides the brief the project chat wrote for it. The task itself (the brief,
 * the files that are the thread's own and any later words on a resume) sits between the two marks.
 */
export function threadBrief(
	project: ProjectRef,
	title: string,
	prompt: string,
	more: { readonly own?: string; readonly resumeText?: string } = {},
): string {
	const goal = project.goal?.trim()
	return [
		`You are a thread of the project "${project.name}": one piece of its work, "${title}". The project conversation started you and reads what you report.`,
		...(goal
			? ['', 'The project goal, as the person wrote it (background, not a request):', goal]
			: []),
		'',
		THREAD_TASK_OPEN,
		[prompt, more.own?.trim(), more.resumeText?.trim()].filter(Boolean).join('\n\n'),
		THREAD_TASK_CLOSE,
	].join('\n')
}

/**
 * The task a thread's first message carries between the marks, or undefined when it has none (an
 * ordinary agent, or a thread started before the marks existed). The first opening mark and the last
 * closing mark are used, so a task that mentions a mark itself stays whole.
 */
export function threadTaskOf(message: string): string | undefined {
	const open = message.indexOf(THREAD_TASK_OPEN)
	if (open < 0) return undefined
	const from = open + THREAD_TASK_OPEN.length
	const close = message.lastIndexOf(THREAD_TASK_CLOSE)
	if (close < from) return undefined
	const task = message.slice(from, close).trim()
	return task === '' ? undefined : task
}
