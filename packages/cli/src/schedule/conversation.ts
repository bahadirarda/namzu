/**
 * Tasks whose runs are turns in the conversation they were made in. Such a
 * conversation is the person's: nothing here archives or deletes it. When the
 * person archives or deletes it, the task has nowhere to go on, so it is
 * switched off until they turn it back on.
 */

import { existsSync, realpathSync } from 'node:fs'
import { SessionPaths, asSessionId, hashedSlugForCwd, slugForCwd } from '@namzu/sdk'
import { type CliSessions, readConversationFacts } from '../integrations/sessions/store.js'
import { cliProjectRoot } from '../integrations/state/project.js'
import { readCheckoutRecord } from '../integrations/worktrees/conversation-checkout.js'
import { sessionFacts, sessionLeaseLive } from './daemon/sessions.js'
import type { SchedulePaths } from './paths.js'
import { appendHistory } from './store/history.js'
import { listJobs, readJob, updateJob } from './store/jobs.js'
import {
	type ScheduleJob,
	type SourceConversationDelivery,
	continuedConversation,
} from './types.js'

/** Why a run could not be a turn in its conversation. */
export const CONVERSATION_GONE = 'the conversation this task goes on in was archived or deleted'

/** Whether the conversation's log is still where the task left it. */
export function conversationLogExists(home: string, source: SourceConversationDelivery): boolean {
	const paths = new SessionPaths({ home, slug: source.projectSlug })
	return existsSync(paths.sessionLog({ sessionId: asSessionId(source.sessionId) }))
}

/** Why a run started in this folder cannot be a turn in `source`, or `undefined` when it can. */
export async function conversationProblem(
	sessions: CliSessions,
	source: SourceConversationDelivery,
): Promise<string | undefined> {
	if (
		sessions.slug !== source.projectSlug ||
		sessions.projectId !== source.projectId ||
		sessions.tenantId !== source.tenantId
	)
		return 'the conversation this task goes on in belongs to another folder or identity'
	const facts = await readConversationFacts(sessions, asSessionId(source.sessionId), 'tolerant')
	if (!facts || facts.archived) return CONVERSATION_GONE
	if (readCheckoutRecord(sessions.paths.sessionDir({ sessionId: asSessionId(source.sessionId) })))
		return 'the conversation this task goes on in works in a worktree of its own, which a scheduled run cannot work in'
	const engine = facts.started.harness?.engineId
	if (engine !== undefined && engine !== 'namzu')
		return 'the conversation this task goes on in is run by another agent, which a scheduled run cannot continue'
	return undefined
}

/**
 * What holds the conversation now: a question that waits for the person, or a reply. `undefined`
 * when a run can be a turn there. A run that finds it held does nothing and is queued again.
 */
export async function conversationTaken(
	home: string,
	source: SourceConversationDelivery,
): Promise<'waiting' | 'replying' | undefined> {
	const ref = { home, projectSlug: source.projectSlug, sessionId: source.sessionId }
	const turn = (await sessionFacts(ref))?.activeTurn
	if (turn?.paused) return 'waiting'
	return turn || (await sessionLeaseLive(ref)) ? 'replying' : undefined
}

/** Whether work in `folder` is saved where the conversation is: a turn there works in that folder. */
export function folderOwnsConversation(
	folder: string,
	source: SourceConversationDelivery,
): boolean {
	try {
		const root = realpathSync(cliProjectRoot(folder))
		return [slugForCwd(root), hashedSlugForCwd(root)].includes(source.projectSlug)
	} catch {
		return false
	}
}

/** Switch an active task off because its conversation is gone. */
export function pauseForGoneConversation(paths: SchedulePaths, jobId: string, at: Date): boolean {
	const job = readJob(paths, jobId)
	if (!job || job.state !== 'active') return false
	const when = at.toISOString()
	updateJob(paths, job.id, job.revision, (current) => ({
		...current,
		state: 'paused',
		pausedAt: when,
		pausedBy: 'conversation-archived',
	}))
	appendHistory(paths, job.id, {
		v: 1,
		kind: 'job',
		at: when,
		action: 'paused',
		by: 'conversation-archived',
		detail: CONVERSATION_GONE,
	})
	return true
}

function continuingJobs(paths: SchedulePaths): ScheduleJob[] {
	return listJobs(paths).jobs.filter((job) => continuedConversation(job) !== undefined)
}

/** Switch off the tasks that go on in a conversation the person just archived. */
export function pauseTasksContinuing(paths: SchedulePaths, sessionId: string, at: Date): number {
	let paused = 0
	for (const job of continuingJobs(paths)) {
		if (continuedConversation(job)?.sessionId !== sessionId) continue
		try {
			if (pauseForGoneConversation(paths, job.id, at)) paused++
		} catch {
			// Edited under us: the scheduler looks again when the task is next due.
		}
	}
	return paused
}

/** Conversations a switched-on task goes on in: not idle, however long between runs. */
export function continuedConversationIds(paths: SchedulePaths): ReadonlySet<string> {
	const ids = new Set<string>()
	for (const job of continuingJobs(paths)) {
		const source = continuedConversation(job)
		if (job.state === 'active' && source) ids.add(source.sessionId)
	}
	return ids
}
