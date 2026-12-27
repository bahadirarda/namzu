/**
 * `/permissions dirs`: the folders the file tools can reach. Enter on an added one takes it away
 * after a question; the working folder stays.
 */

import type { PanelHost } from './panel.js'
import { displayPath } from './person-terms.js'

/** The widest a folder is in the list: its last parts, which tell two apart, are kept. */
const ROW_PATH_WIDTH = 40

export interface FoldersEnv {
	readonly cwd: string
	/** The added folders, as the session holds them now. */
	readonly added: () => readonly string[]
	/** Take one away, wherever it was kept; returns the line that says what happened. */
	readonly remove: (folder: string) => string
}

const HINTS = [
	{ text: '↑↓ select', rank: 3 },
	{ text: 'enter remove', rank: 4 },
	{ text: 'esc close', rank: 5 },
]

export function openFolders(host: PanelHost, env: FoldersEnv, selected = 0): void {
	const added = env.added()
	host.show(
		{
			title: 'Folders the file tools can reach',
			hints: HINTS,
			values: ['', ...added],
			options: [
				{ label: displayPath(env.cwd, ROW_PATH_WIDTH), description: 'Working folder' },
				...added.map((folder) => ({
					label: displayPath(folder, ROW_PATH_WIDTH),
					description: 'Added',
				})),
			],
			choose: (folder) => {
				if (folder !== '') confirmRemove(host, env, folder, added.indexOf(folder) + 1)
			},
		},
		Math.min(selected, added.length),
	)
}

function confirmRemove(host: PanelHost, env: FoldersEnv, folder: string, row: number): void {
	host.show({
		title: 'Remove this folder?',
		notice: folder,
		values: ['no', 'yes'],
		options: [
			{ label: 'No, keep it', description: 'The folder stays' },
			{ label: 'Yes, remove it', description: 'The file tools can no longer reach it' },
		],
		choose: (value) => {
			if (value === 'yes') host.say(env.remove(folder))
			openFolders(host, env, value === 'yes' ? row - 1 : row)
		},
		back: () => openFolders(host, env, row),
	})
}
