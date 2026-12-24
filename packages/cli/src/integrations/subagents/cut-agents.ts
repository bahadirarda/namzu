/**
 * Agents whose process ended before they did, found when a conversation is
 * opened again. Nothing starts by itself: the person is told in one line, and
 * the model with its next message, with the id that continues each.
 *
 * An agent stays named until a turn has handed the notice to the model; which
 * ones have been is kept in `cut-agents.json` beside the conversation.
 */

import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { OrphanNotice } from '../workflows/orphans.js'

import {
	type SavedChild,
	type SavedChildScope,
	listSavedChildren,
	unfinishedTurn,
	writtenSinceEnded,
} from './replay.js'

/** Marks the ids of a notice about agents, among the ids of notices about workflow runs. */
export const CUT_AGENT_ID_PREFIX = 'agents:'

const DELIVERED_FILE = 'cut-agents.json'
/** Child logs looked at side by side: the next message waits for all of them. */
const LOGS_AT_ONCE = 8

interface CutAgent {
	/** The child session and the turn that was cut: an agent cut again is named again. */
	readonly id: string
	readonly sessionId: string
	readonly description: string
	readonly continuable: boolean
}

function sessionDirectory(scope: SavedChildScope): string {
	return scope.paths.sessionDir(scope.session)
}

async function readDelivered(directory: string): Promise<readonly string[]> {
	try {
		const stored = JSON.parse(await readFile(join(directory, DELIVERED_FILE), 'utf8')) as {
			delivered?: unknown
		}
		return Array.isArray(stored.delivered)
			? stored.delivered.filter((id): id is string => typeof id === 'string')
			: []
	} catch {
		return []
	}
}

/** What the child's meta document says of it, or `undefined` for one that was stopped on purpose. */
async function cutAgent(child: SavedChild, turnId: string): Promise<CutAgent | undefined> {
	let meta: {
		status?: unknown
		continuation?: { workspace?: unknown; profile?: Record<string, unknown> }
	} = {}
	try {
		if (child.metaPath !== undefined) meta = JSON.parse(await readFile(child.metaPath, 'utf8'))
	} catch {
		// Without its meta document it cannot be continued, and is still named.
	}
	if (meta.status === 'cancelled') return undefined
	const name = meta.continuation?.profile?.description
	return {
		id: `${CUT_AGENT_ID_PREFIX}${child.sessionId}/${turnId}`,
		sessionId: String(child.sessionId),
		// One line, bounded: it is quoted to the model.
		description: (typeof name === 'string' && name.trim() ? name : child.description)
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, 80),
		continuable: meta.continuation?.workspace === 'shared',
	}
}

/**
 * The line the person reads. Beside an offer to go on with the reply it tells only what happened:
 * two lines naming two ways to go on would have the person choose between them.
 */
function personLine(total: number, continuable: number, besideReply: boolean): string {
	const head = `${total} ${total === 1 ? 'agent' : 'agents'} did not finish before the last session ended.`
	const why = 'had a role of its own or worked in its own checkout'
	if (continuable === total)
		return besideReply ? head : `${head} Say continue to go on with ${total === 1 ? 'it' : 'them'}.`
	if (continuable === 0)
		return `${head} ${total === 1 ? `It ${why} and cannot` : 'They cannot'} be continued${besideReply ? '.' : ': ask again if the work is still needed.'}`
	return besideReply
		? `${head} ${continuable} of them can be continued; the rest cannot.`
		: `${head} Say continue to go on with ${continuable} of them; the rest cannot be continued.`
}

function modelText(agents: readonly CutAgent[]): string {
	return [
		'Agents that did not finish before the previous session ended. Nothing resumes by itself: continue them when the person asks to go on, or the task still needs their work.',
		...agents.map((agent) =>
			agent.continuable
				? `- ${JSON.stringify(agent.description)}: send_message to ${agent.sessionId} continues it from what it had done.`
				: `- ${JSON.stringify(agent.description)}: cannot be continued (it had a role of its own, or worked in its own checkout). Start a new agent only if the work is still needed.`,
		),
		'A command that was running when an agent was cut may or may not have taken effect: check before running it again.',
	].join('\n')
}

/** The notice for the agents of this conversation that did not finish and have not been told to the model. */
export async function findCutAgents(scope: SavedChildScope): Promise<readonly OrphanNotice[]> {
	const delivered = new Set(await readDelivered(sessionDirectory(scope)))
	const agents: CutAgent[] = []
	const children = await listSavedChildren(scope)
	const look = async (child: SavedChild): Promise<CutAgent | undefined> => {
		// One the parent saw end may have been given more work since: only a log written after that is read.
		if (!(await writtenSinceEnded(child))) return undefined
		const turnId = await unfinishedTurn(child)
		return turnId === undefined ? undefined : cutAgent(child, turnId)
	}
	for (let at = 0; at < children.length; at += LOGS_AT_ONCE) {
		for (const agent of await Promise.all(children.slice(at, at + LOGS_AT_ONCE).map(look)))
			if (agent && !delivered.has(agent.id)) agents.push(agent)
	}
	if (agents.length === 0) return []
	const runIds = agents.map((agent) => agent.id)
	const continuable = agents.filter((agent) => agent.continuable).length
	return [
		{
			runId: runIds[0] as string,
			runIds,
			name: 'agents',
			text: modelText(agents),
			line: personLine(agents.length, continuable, false),
			lineBesideReply: personLine(agents.length, continuable, true),
		},
	]
}

/** Record that a turn has handed the notice for these agents to the model. */
export async function markCutAgentsDelivered(
	scope: SavedChildScope,
	ids: readonly string[],
): Promise<void> {
	const directory = sessionDirectory(scope)
	const delivered = new Set([...(await readDelivered(directory)), ...ids])
	await writeFile(join(directory, DELIVERED_FILE), JSON.stringify({ delivered: [...delivered] }), {
		mode: 0o600,
	}).catch(() => undefined)
}
