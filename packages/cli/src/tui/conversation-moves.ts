/**
 * What the saved-conversation list and `/cd` do with a conversation besides opening it here: read it,
 * archive it, fork it, continue it in another folder, move the session there, or open another session
 * beside a running reply. A hook, so the App keeps one line for each.
 */

import { type Message, SessionPaths } from '@namzu/sdk'
import type { SessionId } from '@namzu/sdk'
import type { Key } from 'ink'
import { type MutableRefObject, useMemo, useRef, useState } from 'react'

import { approveEntriesOnTrust } from '../config/folder-entries.js'
import { rebindTrustedProjectContext } from '../config/trusted-project-context.js'
import { setUserConfigValue } from '../config/user-config.js'
import { workingFolderNote } from '../context/runtime-message.js'
import { approveShownMcpServers } from '../integrations/mcp/project-approval.js'
import { deleteConversationForGood } from '../integrations/sessions/delete.js'
import { displayConversationTitle } from '../integrations/sessions/display-title.js'
import { journalOf } from '../integrations/sessions/journal-trail.js'
import {
	type CliSessions,
	type ConversationOrder,
	type RecentConversation,
	archiveConversation,
	closeSessions,
	forkConversation,
	forkConversationInto,
	listOtherFolders,
	listRecent,
	loadConversation,
	loadResumableConversation,
	openSessions,
	readConversationForPreview,
	recordPermissionMode,
	setTitle,
} from '../integrations/sessions/store.js'
import { workingHere } from '../integrations/sessions/working.js'
import { namzuHomePath, resolveNamzuHome } from '../integrations/state/home.js'
import { readFolderGrants } from '../integrations/trust/folder-grants.js'
import { isTrusted, trustDir, trustListProblem } from '../integrations/trust/store.js'
import { refuseConversationWithCheckout } from '../integrations/worktrees/conversation-checkout.js'
import { palAtWorkspace } from '../pals/store.js'
import { canonicalProjectPath } from '../permissions/canonical-project.js'
import type { PermissionMode } from '../permissions/mode.js'
import { shownFolderEntries, shownToolServers, unreadableTrustListNotice } from './TrustPrompt.js'
import { consentPress } from './consent-timing.js'
import {
	type FolderMove,
	type FolderSwitch,
	type FolderTrust,
	folderArgument,
} from './folder-switch.js'
import { isAction } from './keymap.js'
import { explainFailure } from './plain-failure.js'
import { trailFromRecords } from './restored-rows.js'
import type { TuiContext } from './types.js'

type Ref<T> = MutableRefObject<T>

export interface ConversationMovesDeps {
	readonly initial: TuiContext
	readonly folders: FolderSwitch | undefined
	readonly onOpenSession:
		| ((cwd: string, picker?: { readonly query?: string }) => Promise<boolean>)
		| undefined
	readonly ctxRef: Ref<TuiContext>
	readonly sessionsRef: Ref<CliSessions | null>
	readonly scopeRef: Ref<{ readonly sessionId: SessionId } | null>
	readonly materializedRef: Ref<boolean>
	readonly palRef: Ref<unknown>
	readonly committedRef: Ref<boolean>
	readonly modeSourceRef: Ref<string>
	readonly modeRef: Ref<PermissionMode>
	readonly trustShownAtRef: Ref<number | null>
	/** Something is running or waiting that a move would cut off. */
	busy(): boolean
	/** Holds prompts and other switches back while a move is under way; false when one already is. */
	lock(): boolean
	unlock(): void
	/** Resolves once what was said is on disk. */
	settled(): Promise<unknown>
	/** Something was said that this folder never saved: closing would lose it. */
	unsaved(): boolean
	/** The account the conversation runs on, when not the provider's usual sign-in. */
	account(): string | undefined
	/** Another session now shows beside this one. */
	opened(): void
	backgroundRunning(): number
	/** Shows a conversation that is running in the background; false when it is not. */
	showIfRunning(conversationId: string): Promise<boolean>
	replyRunning(): boolean
	say(text: string): void
	sayError(text: string): void
	/** Closes this session and what it opened, bounded. */
	close(): Promise<void>
	clearScreen(): void
	setPhase(phase: 'ready' | 'trust'): void
	setNotice(text: string | undefined): void
	open(conversation: RecentConversation): Promise<unknown>
	/** The order the list is in now. */
	order(): ConversationOrder
	setList(update: RowsUpdate): void
	setOthers(update: Rows | ((rows: Rows | null) => Rows | null)): void
	/** Moves the highlight up after its row left the list. */
	selectPrevious(): void
	/** The search drops what it had read of this conversation. */
	changed(id: SessionId): void
	preview(messages: readonly Message[], options: PreviewOptions): void
}

export interface PreviewOptions {
	readonly trail: ReturnType<typeof trailFromRecords>
	readonly cwd: string
}

type Rows = readonly RecentConversation[]
type RowsUpdate = Rows | ((rows: Rows) => Rows)

export interface FolderQuestion {
	readonly conv: RecentConversation
	readonly selected: number
	/** The answer makes a new copy there (ctrl+o) rather than going on with this one. */
	readonly fork: boolean
}

export function useConversationMoves(deps: ConversationMovesDeps) {
	const live = useRef(deps)
	live.current = deps
	const [movingTo, setMovingTo] = useState<FolderTrust | null>(null)
	const [folderQuestion, setFolderQuestion] = useState<FolderQuestion | null>(null)
	const actions = useMemo(() => createMoves(live, setMovingTo, setFolderQuestion), [])
	return { movingTo, folderQuestion, ...actions }
}

function createMoves(
	live: Ref<ConversationMovesDeps>,
	setMovingTo: (move: FolderTrust | null) => void,
	setFolderQuestion: (question: FolderQuestion | null) => void,
) {
	/** The folder whose trust question is up for a move, not for this launch. */
	let moving: FolderTrust | null = null
	let question: FolderQuestion | null = null
	/** An "always" answer given here, ahead of what the settings read at launch. */
	let chosenMode: 'session' | 'current' | undefined
	/** A move is under way: a second one is not started over it. */
	let underWay = false
	let reading: SessionId | null = null
	let listed = false

	const ask = (next: FolderQuestion | null) => {
		question = next
		setFolderQuestion(next)
	}

	/** Runs `work` on the conversation store of a listed row's folder, this one's or another's. */
	async function withRowStore<T>(
		row: RecentConversation,
		work: (store: CliSessions) => Promise<T>,
	): Promise<T> {
		const sessions = live.current.sessionsRef.current
		if (!sessions) throw new Error('Conversation history is unavailable in this folder.')
		if (row.folderPath === undefined) return await work(sessions)
		const other = await openSessions(row.folderPath)
		try {
			return await work(other)
		} finally {
			closeSessions(other)
		}
	}

	/** Takes a row that was archived or deleted out of the list. */
	function drop(id: SessionId): void {
		const without = (rows: Rows) => rows.filter((row) => row.id !== id)
		live.current.setList(without)
		live.current.setOthers((rows) => (rows ? without(rows) : rows))
		live.current.changed(id)
		live.current.selectPrevious()
	}

	/** ctrl+t in the picker: read the end of a conversation without opening it. */
	async function openPreview(conv: RecentConversation): Promise<void> {
		const sessions = live.current.sessionsRef.current
		if (!sessions || reading === conv.id) return
		reading = conv.id
		live.current.setNotice('Loading…')
		try {
			const paths =
				conv.slug !== undefined
					? new SessionPaths({ home: sessions.root, slug: conv.slug })
					: sessions.paths
			const messages = await readConversationForPreview(
				{ paths, tenantId: sessions.tenantId },
				conv.id,
			)
			// Given up (esc, or another row asked for) while it was read.
			if (reading !== conv.id) return
			live.current.setNotice(undefined)
			live.current.preview(messages, {
				trail: trailFromRecords(journalOf(messages)),
				cwd: conv.folderPath ?? live.current.ctxRef.current.cwd,
			})
		} catch (err) {
			if (reading !== conv.id) return
			live.current.setNotice(explainFailure(err, 'Could not read that conversation.'))
		} finally {
			if (reading === conv.id) reading = null
		}
	}

	/** Why the session cannot move to another folder now, or `null`. */
	function blocked(): string | null {
		const d = live.current
		if (!d.folders) return 'This session cannot change folders.'
		if (d.palRef.current) return 'A Pal conversation stays in its own folder.'
		if (d.busy())
			return 'Wait for the current reply, command and queued messages to finish before changing folder.'
		if (d.backgroundRunning() > 0)
			return 'Stop the running shells and agents before changing folder.'
		return null
	}

	/** Closes this session and starts one in `move.cwd`, on the same or a carried conversation. */
	async function perform(move: FolderMove): Promise<void> {
		const d = live.current
		if (!d.folders || underWay) return
		const why = blocked()
		if (why !== null) {
			d.say(why)
			return
		}
		if (d.unsaved()) {
			d.say('This conversation could not be saved, so moving would lose it.')
			return
		}
		if (!d.lock()) return
		underWay = true
		try {
			await d.settled()
			const mode = d.modeRef.current
			const source = d.modeSourceRef.current
			const named = source === 'launch-flag' || source === 'launch-bypass'
			const account = move.carry ? d.account() : undefined
			// A carried conversation keeps the mode chosen for it; another one brings back its own,
			// unless the command line named the mode.
			const next = d.folders.contextFor(move.cwd, {
				...(named || (move.carry && source === 'session') ? { mode } : {}),
				...(account ? { account } : {}),
			})
			const sessions = d.sessionsRef.current
			const scope = d.scopeRef.current
			let conversationId = move.conversationId
			if (move.conversationId !== undefined && !move.carry) {
				// Asked before this session closes: a refused conversation leaves it as it was.
				const there = await openSessions(move.cwd)
				try {
					refuseConversationWithCheckout(there, move.conversationId)
					await loadResumableConversation(there, move.conversationId)
					// The copy is made only now: a folder not trusted or a refused row leaves none.
					if (move.copy)
						conversationId = (
							await forkConversation(there, move.conversationId, { carrySettings: true })
						).id
				} finally {
					closeSessions(there)
				}
			}
			if (
				move.carry &&
				// A Pal's folder takes only its own conversations.
				!palAtWorkspace(move.cwd, resolveNamzuHome()) &&
				sessions &&
				scope &&
				d.materializedRef.current &&
				// Nothing said yet (only `!` commands, say): there is nothing to carry.
				(await loadConversation(sessions, scope.sessionId)).length > 0
			) {
				const target = await openSessions(move.cwd)
				try {
					const moved = await forkConversationInto(sessions, target, scope.sessionId, {
						keepTitle: true,
						carrySettings: true,
						leaveProjectHooks: true,
						note: workingFolderNote(d.ctxRef.current.cwd, move.cwd),
					})
					if (named || source === 'session')
						await recordPermissionMode(target, moved.id, mode).catch(() => undefined)
					conversationId = moved.id
				} finally {
					closeSessions(target)
				}
			}
			await d.close()
			d.clearScreen()
			// Spread alone, the context would lose its way to read the folder's files again.
			d.folders.enter(
				rebindTrustedProjectContext(next, {
					...next,
					...(conversationId !== undefined ? { initialConversationId: conversationId } : {}),
					folderNotice: `Now working in ${move.cwd}`,
				}),
			)
		} catch (err) {
			underWay = false
			d.unlock()
			d.sayError(explainFailure(err, 'Could not change folder.'))
		}
	}

	/** A move to a folder never trusted asks the launch's question first; refusing stays here. */
	function start(move: FolderMove): void {
		const d = live.current
		const why = blocked()
		if (why !== null) {
			d.say(why)
			return
		}
		if (isTrusted(move.cwd)) {
			void perform(move)
			return
		}
		const problem = trustListProblem()
		if (problem) {
			d.say(unreadableTrustListNotice(problem))
			return
		}
		moving = { ...move, grants: readFolderGrants(move.cwd) }
		setMovingTo(moving)
		d.setPhase('trust')
	}

	/** `y` on the question for a folder moved to: trusted and approved as at launch, then moved. */
	function accept(move: FolderTrust): void {
		const d = live.current
		try {
			trustDir(move.cwd)
		} catch (err) {
			d.sayError(explainFailure(err, 'Could not save that this folder is trusted.'))
			return
		}
		try {
			approveShownMcpServers(resolveNamzuHome(), move.cwd, shownToolServers(move.grants))
			const options = d.initial.configOptions
			if (options)
				approveEntriesOnTrust({ ...options, cwd: move.cwd }, shownFolderEntries(move.grants))
		} catch (err) {
			// Not fatal: what was not saved stays waiting and is asked about.
			d.sayError(explainFailure(err, 'The approvals were not saved.'))
		}
		void perform(move)
	}

	/** A conversation of another folder, continued there or copied into this one. */
	async function continueOther(
		conv: RecentConversation,
		where: 'session' | 'current',
		keepName = true,
		copy = false,
	): Promise<void> {
		const d = live.current
		const from = conv.folderPath
		if (from === undefined) return
		if (where === 'session') {
			if (await d.showIfRunning(conv.id)) return
			d.setPhase('ready')
			const target = folderArgument(from, d.ctxRef.current.cwd)
			if ('error' in target) d.say(target.error)
			else start({ cwd: target.cwd, conversationId: conv.id, carry: false, copy })
			return
		}
		const here = d.sessionsRef.current
		if (!here) return
		d.committedRef.current = true
		d.setNotice('Copying…')
		try {
			const copy = await withRowStore(conv, (source) => {
				refuseConversationWithCheckout(source, conv.id)
				return forkConversationInto(source, here, conv.id, {
					keepTitle: keepName,
					carrySettings: true,
					leaveProjectHooks: true,
					note: workingFolderNote(from, live.current.ctxRef.current.cwd),
				})
			})
			const { folder: _folder, folderPath: _path, slug: _slug, ...row } = conv
			await live.current.open({ ...row, id: copy.id })
		} catch (err) {
			live.current.setNotice(
				explainFailure(err, 'Could not copy that conversation into this folder.'),
			)
		} finally {
			d.committedRef.current = false
		}
	}

	/** Enter on a row of another folder: asked where to continue, unless `tui.resumeFolder` says. */
	function openOtherRow(conv: RecentConversation, fork = false): void {
		if (conv.folderPath && palAtWorkspace(conv.folderPath, resolveNamzuHome())) {
			live.current.setNotice(
				`That conversation belongs to ${conv.folder}. Open Namzu in that folder to continue it.`,
			)
			return
		}
		const mode = chosenMode ?? live.current.ctxRef.current.tui?.resumeFolder
		if (mode === 'session' || mode === 'current') void choose(conv, mode, fork)
		else ask({ conv, selected: 0, fork })
	}

	/** Goes on with the conversation, or with one new copy of it, in the folder chosen. */
	function choose(
		conv: RecentConversation,
		where: 'session' | 'current',
		fork: boolean,
	): Promise<void> {
		// The copy here is made by the step that goes on with it; the one there, by the move.
		return continueOther(conv, where, !(fork && where === 'current'), fork)
	}

	/** The answer to that question; the two "always" answers are written to the user's config. */
	function answer(conv: RecentConversation, choice: number, fork: boolean): void {
		ask(null)
		const where = choice % 2 === 0 ? 'session' : 'current'
		if (choice >= 2) {
			chosenMode = where
			try {
				setUserConfigValue(['tui', 'resumeFolder'], where)
			} catch (err) {
				live.current.sayError(explainFailure(err, 'That choice was not saved.'))
			}
		}
		void choose(conv, where, fork)
	}

	return {
		openPreview,
		openOtherRow,
		/** The list was left: a late preview is dropped and the folder question goes. */
		leaveList(): void {
			// The conversation left out beside a running reply is left out of that first list only.
			if (listed) process.env.NAMZU_RESUME_BESIDE = ''
			listed = false
			reading = null
			ask(null)
		},
		listShown(): void {
			listed = true
		},
		/** Esc while a preview is being read gives up on it. */
		giveUpPreview(): void {
			reading = null
		},

		/** Save a new name for a conversation in the picker, then show the list as it now reads. */
		async rename(target: RecentConversation, value: string): Promise<void> {
			const d = live.current
			const sessions = d.sessionsRef.current
			if (!sessions) return
			const name = value.trim()
			// An empty name on a conversation nobody named changes nothing.
			if (name === '' && !target.named) return
			try {
				await withRowStore(target, (store) => setTitle(store, target.id, name))
				live.current.changed(target.id)
				if (target.folder !== undefined)
					live.current.setOthers(await listOtherFolders(sessions, 50, live.current.order()))
				else
					live.current.setList(
						(await listRecent(sessions, 50, live.current.order())).filter(
							(c) => c.id !== live.current.scopeRef.current?.sessionId,
						),
					)
				live.current.setNotice(undefined)
			} catch (err) {
				live.current.setNotice(explainFailure(err, 'Could not save the name.'))
			}
		},

		/** Delete a conversation from the picker for good, after its second key. */
		async remove(target: RecentConversation): Promise<void> {
			const d = live.current
			if (!d.sessionsRef.current) return
			// The keyboard waits, as it does while a conversation is being opened.
			d.committedRef.current = true
			d.setNotice('Deleting…')
			try {
				await withRowStore(target, (store) =>
					deleteConversationForGood(store, target.id, {
						// A job, or a `!` command, started in that conversation and still running.
						assertJobsIdle: (id) => {
							if (workingHere(namzuHomePath(), id)) {
								throw new Error('Stop this conversation’s background work first, then delete it.')
							}
						},
					}),
				)
				drop(target.id)
				live.current.setNotice(`Deleted “${displayConversationTitle(target.title)}”.`)
			} catch (err) {
				// A refusal is a sentence of its own; a failure of the system is put in plain words.
				live.current.setNotice(
					err instanceof Error && !('code' in err)
						? `Not deleted. ${err.message}`
						: explainFailure(err, 'Could not delete the conversation.'),
				)
			} finally {
				d.committedRef.current = false
			}
		},

		/** `/cd`: move this conversation to another folder. */
		changeFolder(typed: string): void {
			const d = live.current
			const why = blocked()
			if (why !== null) {
				d.say(why)
				return
			}
			const target = folderArgument(typed, d.ctxRef.current.cwd)
			if ('error' in target) d.say(target.error)
			else if (canonicalProjectPath(target.cwd) === canonicalProjectPath(d.ctxRef.current.cwd))
				d.say(`Already working in ${target.cwd}`)
			else start({ cwd: target.cwd, carry: true })
		},

		/** ctrl+g in the picker: archive the conversation; `/unarchive` brings it back. */
		async archive(target: RecentConversation): Promise<void> {
			const d = live.current
			if (d.palRef.current) {
				d.setNotice('A Pal conversation cannot be archived here.')
				return
			}
			d.committedRef.current = true
			d.setNotice('Archiving…')
			try {
				await withRowStore(target, (store) => archiveConversation(store, target.id))
				drop(target.id)
				live.current.setNotice(`Archived “${displayConversationTitle(target.title)}”.`)
			} catch (err) {
				live.current.setNotice(explainFailure(err, 'Could not archive the conversation.'))
			} finally {
				d.committedRef.current = false
			}
		},

		/** ctrl+o in the picker: copy the conversation and open the copy, leaving the original. */
		async fork(target: RecentConversation): Promise<void> {
			const d = live.current
			if (d.palRef.current) {
				d.setNotice('A Pal conversation cannot be forked here.')
				return
			}
			// Another folder's: where the copy goes is asked before anything is written.
			if (target.folder !== undefined) {
				openOtherRow(target, true)
				return
			}
			d.committedRef.current = true
			d.setNotice('Forking…')
			try {
				const copy = await withRowStore(target, (store) => {
					refuseConversationWithCheckout(store, target.id)
					return forkConversation(store, target.id, { carrySettings: true })
				})
				live.current.setNotice(undefined)
				await live.current.open({ ...target, id: copy.id, title: copy.title, named: true })
			} catch (err) {
				live.current.setNotice(explainFailure(err, 'Could not fork the conversation.'))
			} finally {
				d.committedRef.current = false
			}
		},

		/** The folder question owns the keys: 1-4 or ↑↓ enter; esc continues in its folder. */
		questionKey(input: string, key: Key): boolean {
			if (question === null) return false
			const { conv, selected, fork } = question
			if (isAction('app:interrupt', input, key)) ask(null)
			else if (key.escape) answer(conv, 0, fork)
			else if (key.return) answer(conv, selected, fork)
			else if (/^[1-4]$/.test(input)) answer(conv, Number(input) - 1, fork)
			else if (key.upArrow || input === 'k') ask({ conv, fork, selected: (selected + 3) % 4 })
			else if (key.downArrow || input === 'j') ask({ conv, fork, selected: (selected + 1) % 4 })
			return true
		},

		/** The trust question asked for a move: refusing stays in this folder, never exits. */
		trustKey(input: string, key: Key): boolean {
			const move = moving
			if (!move) return false
			const d = live.current
			const ch = input.toLowerCase()
			const leave = () => {
				moving = null
				setMovingTo(null)
				d.setPhase('ready')
			}
			if (ch === 'n' || key.escape || isAction('app:interrupt', input, key)) leave()
			else if (consentPress(d.trustShownAtRef, Date.now())) {
				if (ch === 'y') {
					leave()
					accept(move)
				} else if (key.return) leave()
			}
			return true
		},

		/**
		 * `/new` and `/resume` typed while a reply runs open beside it, which goes on in the list.
		 * `wait` keeps the command for when the reply has ended, where that cannot be done.
		 */
		openBeside(typed: string, wait: () => void): void {
			const d = live.current
			const beside = /^\/(new|resume)(?:\s+([\s\S]*))?$/i.exec(typed)
			if (!beside || !d.onOpenSession || d.palRef.current || !d.replyRunning()) {
				wait()
				return
			}
			const query = beside[2]?.trim().replace(/^(["'])(.*)\1$/, '$2')
			// The conversation being answered is not one the list beside it may open.
			const current = d.scopeRef.current?.sessionId
			const pick = { ...(query ? { query } : {}), ...(current ? { beside: current } : {}) }
			void d
				.onOpenSession(
					d.ctxRef.current.cwd,
					beside[1]?.toLowerCase() === 'resume' ? pick : undefined,
				)
				.then((opened) => {
					if (opened) live.current.opened()
					else wait()
				}, wait)
		},
	}
}
