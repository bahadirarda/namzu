import type { UpdateState } from '../shared/update-protocol.js'

/** What a check by hand learned about the app itself. */
export type AppCheckAnswer =
	| { kind: 'downloading'; version?: string }
	| { kind: 'held'; version: string; held?: 'metered' | 'off' }
	| { kind: 'ready'; version: string; error?: string }
	| { kind: 'waiting'; version: string }
	| { kind: 'installing' }
	/** `rolledBack`: the newest version was tried and did not start. */
	| { kind: 'nothing'; rolledBack?: string }
	| { kind: 'failed'; message: string }

/** What it learned about the programs Namzu works with. */
export interface ProgramsCheckAnswer {
	/** The names of those with a newer version. */
	behind: string[]
	/** At least one of them could not be checked. */
	unchecked: boolean
}

export interface UpdateCheckAnswer {
	app: AppCheckAnswer
	programs: ProgramsCheckAnswer
}

/** The app's answer, read from the state the check left. */
export function appCheckAnswer(state: UpdateState): AppCheckAnswer {
	switch (state.status) {
		case 'downloading':
			return { kind: 'downloading', ...(state.version ? { version: state.version } : {}) }
		case 'available':
			return {
				kind: 'held',
				version: state.version,
				...(state.held ? { held: state.held } : {}),
			}
		case 'ready':
			if (state.waiting) return { kind: 'waiting', version: state.version }
			return {
				kind: 'ready',
				version: state.version,
				...(state.error ? { error: state.error } : {}),
			}
		case 'installing':
			return { kind: 'installing' }
		case 'error':
			return { kind: 'failed', message: state.message }
		case 'idle':
			return { kind: 'nothing', ...(state.rolledBack ? { rolledBack: state.rolledBack } : {}) }
		default:
			return { kind: 'nothing' }
	}
}

export type UpdateCheckChoice = 'download' | 'restart' | 'keep-running' | 'programs' | 'close'

export interface UpdateCheckDialog {
	message: string
	detail: string
	/** In the order they are drawn; the first is the default. */
	buttons: { label: string; choice: UpdateCheckChoice }[]
	/** The button Escape presses. */
	cancel: number
}

const named = (version: string) =>
	version && version !== 'new' ? `Namzu ${version}` : 'A new version of Namzu'

function programLines(programs: ProgramsCheckAnswer): string[] {
	const names = programs.behind
	const list =
		names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '')
	return [
		...(names.length === 1 ? [`${list} has a newer version.`] : []),
		...(names.length > 1 ? [`${list} have newer versions.`] : []),
		...(programs.unchecked ? ['Some programs couldn’t be checked.'] : []),
	]
}

/**
 * The answer to "Check for updates", in words. It claims only what was checked: it never says this
 * is the newest version, since a version can be left out here (one that did not start, a pause).
 * Nothing while the app is already restarting: its own window says so.
 */
export function updateCheckDialog(
	answer: UpdateCheckAnswer,
	currentVersion: string,
): UpdateCheckDialog | undefined {
	const { app, programs } = answer
	const extra = programLines(programs)
	const open = programs.behind.length
		? [{ label: 'Open Settings', choice: 'programs' as const }]
		: []
	const dialog = (
		message: string,
		detail: string,
		primary: { label: string; choice: UpdateCheckChoice } | undefined,
		dismiss: string,
		after: UpdateCheckChoice = 'close',
	): UpdateCheckDialog => {
		const buttons = [
			...(primary ? [primary] : []),
			...open,
			{ label: dismiss, choice: 'close' as const },
			...(after === 'close' ? [] : [{ label: 'Don’t restart', choice: after }]),
		]
		return {
			message,
			detail: [detail, ...extra].join('\n\n'),
			buttons,
			cancel: buttons.findIndex((button) => button.label === dismiss),
		}
	}
	switch (app.kind) {
		case 'installing':
			return undefined
		case 'downloading':
			return dialog(
				`${named(app.version ?? 'new')} is downloading`,
				'The sidebar shows when it can restart.',
				undefined,
				'OK',
			)
		case 'held':
			return dialog(
				`${named(app.version)} is available`,
				app.held === 'metered'
					? 'Downloads are paused on a metered connection.'
					: 'Automatic download is off.',
				{ label: 'Download', choice: 'download' },
				'Not now',
			)
		case 'ready':
			return app.error
				? dialog(
						'Update didn’t finish',
						app.error,
						{ label: 'Try again', choice: 'restart' },
						'Not now',
					)
				: dialog(
						`${named(app.version)} is ready`,
						'Namzu closes and opens again to update.',
						{ label: 'Restart to update', choice: 'restart' },
						'Not now',
					)
		case 'waiting':
			return dialog(
				'Update waiting',
				'Namzu restarts when what is in the way is done. The sidebar says what it is.',
				undefined,
				'OK',
				'keep-running',
			)
		case 'nothing':
			return dialog(
				programs.behind.length ? 'No Namzu update found' : 'No updates found',
				app.rolledBack
					? `${named(app.rolledBack)} didn’t start, so you still have Namzu ${currentVersion}.`
					: `You have Namzu ${currentVersion}.`,
				undefined,
				'OK',
			)
		case 'failed':
			return dialog('Couldn’t check for updates', app.message, undefined, 'OK')
	}
}
