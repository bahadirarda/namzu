/**
 * `namzu computer trail`: the list of what the agent did on the screen in a
 * conversation, one line per step, from the step trail the computer use host
 * keeps beside the conversation. Reads only; changes nothing.
 */
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { TrailRow } from '@namzu/computer-use'
import { EXIT_FAIL, EXIT_OK, EXIT_USAGE } from '../exit-codes.js'

/** The folder inside a conversation's directory that holds its step trail. */
export const TRAIL_DIRECTORY = 'computer-trail'

export function trailDirectory(sessionDirectory: string): string {
	return join(sessionDirectory, TRAIL_DIRECTORY)
}

export const TRAIL_JSON_VERSION = 1
const DEFAULT_LAST = 50

export interface TrailDeps {
	/** The Namzu home (`~/.namzu` unless `NAMZU_HOME` says otherwise). */
	readonly home: string
	readonly out: (text: string) => void
	readonly err: (text: string) => void
}

interface TrailArgs {
	readonly session?: string
	readonly last: number
	readonly all: boolean
	readonly json: boolean
}

function parseArgs(args: readonly string[]): TrailArgs | string {
	let session: string | undefined
	let last = DEFAULT_LAST
	let all = false
	let json = false
	for (let i = 0; i < args.length; i++) {
		const arg = args[i] as string
		if (arg === '--json') json = true
		else if (arg === '--all') all = true
		else if (arg === '--session' || arg === '--last') {
			const value = args[++i]
			if (value === undefined || value.startsWith('--')) return `Expected one value for ${arg}.`
			if (arg === '--session') {
				if (!/^[A-Za-z0-9._-]+$/.test(value)) return 'That is not a conversation id.'
				session = value
			} else {
				if (!/^[1-9]\d{0,5}$/.test(value)) return '--last takes a number of steps, 1 or more.'
				last = Number(value)
			}
		} else return `namzu computer trail does not take ${arg}.`
	}
	return { ...(session ? { session } : {}), last, all, json }
}

async function mtime(path: string): Promise<number | undefined> {
	try {
		return (await stat(path)).mtimeMs
	} catch {
		return undefined
	}
}

/** The newest trail folder under `<home>/projects/<slug>/sessions/<id>/`, or the one named by id. */
export async function findTrailDirectory(
	home: string,
	session?: string,
): Promise<{ directory: string; session: string } | undefined> {
	const projects = join(home, 'projects')
	let best: { directory: string; session: string; at: number } | undefined
	let slugs: string[]
	try {
		slugs = await readdir(projects)
	} catch {
		return undefined
	}
	for (const slug of slugs) {
		const sessions = join(projects, slug, 'sessions')
		let ids: string[]
		try {
			ids = session ? [session] : await readdir(sessions)
		} catch {
			continue
		}
		for (const id of ids) {
			const directory = trailDirectory(join(sessions, id))
			const at = await mtime(join(directory, 'trail.jsonl'))
			if (at !== undefined && (best === undefined || at > best.at))
				best = { directory, session: id, at }
		}
	}
	return best ? { directory: best.directory, session: best.session } : undefined
}

export async function runTrailCommand(args: readonly string[], deps: TrailDeps): Promise<number> {
	const parsed = parseArgs(args)
	if (typeof parsed === 'string') {
		deps.err(`${parsed}\n`)
		return EXIT_USAGE
	}
	const found = await findTrailDirectory(deps.home, parsed.session)
	if (!found) {
		deps.err(
			parsed.session
				? `No steps were kept for conversation ${parsed.session}. Computer use keeps them only while the step trail setting is not off.\n`
				: 'No steps were kept yet. Computer use keeps them while the step trail setting is not off.\n',
		)
		return EXIT_FAIL
	}
	// Loaded here: the session only needs the folder's name from this module.
	const { formatTrailRow, readTrail } = await import('@namzu/computer-use')
	const rows: TrailRow[] = await readTrail(found.directory)
	const shown = parsed.all ? rows : rows.slice(-parsed.last)
	if (parsed.json) {
		deps.out(
			`${JSON.stringify({
				version: TRAIL_JSON_VERSION,
				session: found.session,
				total: rows.length,
				rows: shown,
			})}\n`,
		)
		return EXIT_OK
	}
	deps.out(`What I did in conversation ${found.session}\n`)
	if (shown.length < rows.length)
		deps.out(`(the last ${shown.length} of ${rows.length} steps; --all shows every step)\n`)
	for (const row of shown) deps.out(`${formatTrailRow(row)}\n`)
	return EXIT_OK
}
