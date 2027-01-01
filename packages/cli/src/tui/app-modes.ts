/** How a conversation runs: the permission mode, the reasoning effort, fast mode and thinking, and keeping them with it. */

import { type Message, type ReasoningEffort, type SessionId, asSessionId } from '@namzu/sdk'
import { useCallback, useEffect, useRef } from 'react'

import { loadConfigWithProvenance } from '../config/load.js'
import { hypermodeRefusal } from '../config/session-options.js'
import { journalOf } from '../integrations/sessions/journal-trail.js'
import { readSavedFolders, saveFolders } from '../integrations/sessions/saved-folders.js'
import { savedPermissionMode } from '../integrations/sessions/saved-mode.js'
import { type CliSessions, recordPermissionMode } from '../integrations/sessions/store.js'
import { hasAcknowledgedBypass } from '../permissions/consent.js'
import {
	type ModeAvailability,
	type PermissionMode,
	autoAvailable as autoModeAvailable,
	isPermissionMode,
	permissionModeDescription,
	permissionModeLabel,
} from '../permissions/mode.js'
import type { AgentSession } from './agent.js'
import {
	AUTO_MODE_DEFAULT_STOPPED_NOTICE,
	AUTO_MODE_STOPPED_NOTICE,
	AUTO_UNAVAILABLE_NOTICE,
	BYPASS_UNAVAILABLE_NOTICE,
	bypassConsentPicker,
	reasoningEffortDescription,
} from './app-pickers.js'
import type { AppScope } from './app-scope.js'
import type { PermissionModeSource } from './app-state.js'
import { AUTO_MODE_NOTICE_KEY, sentenceAfter } from './app-words.js'
import {
	type FastTier,
	fastModeOptionsFor,
	fastModeVerdict,
	fastOffMessage,
	fastOnMessage,
	fastTiming,
	requestedFastTier,
	speedViewFor,
} from './fast-mode.js'
import { hypermodeOffMessage, hypermodeOnMessage, hypermodeTail } from './hypermode.js'
import { scheduledMode } from './schedule/resume.js'
import {
	effortPickedLine,
	saveDefaultEffort,
	settingsReadOptions,
	withSavedEffort,
} from './scope-choice.js'

/** What App hands over, by the names it has there. */
type ModesScope = Pick<
	AppScope,
	| 'initialCtx'
	| 'ctx'
	| 'setCtx'
	| 'ctxRef'
	| 'state'
	| 'session'
	| 'launchEffortPendingRef'
	| 'savedEffortPendingRef'
	| 'setPermissionModeState'
	| 'permissionModeRef'
	| 'autoModeNoticeShownRef'
	| 'bypassAvailableRef'
	| 'permissionModeSourceRef'
	| 'launchNamedMode'
	| 'reasoningEffortRef'
	| 'thinkingOffFromRef'
	| 'setReasoningEffort'
	| 'heldEffortRef'
	| 'hypermodeRef'
	| 'setHypermodeActivation'
	| 'setHypermode'
	| 'fastModeRef'
	| 'setSpeedView'
	| 'setFastMode'
	| 'sandboxShellRef'
	| 'shellRecordDir'
	| 'setChoicePicker'
	| 'conversationPickRef'
	| 'effortDefaultHeldRef'
	| 'abortRef'
	| 'activeTurnInboxRef'
	| 'replyBeganRef'
	| 'liveModelPickRef'
	| 'permissionResolveRef'
	| 'checkStoppedTurnRef'
	| 'rulesChanged'
	| 'sessionsRef'
	| 'scopeRef'
	| 'conversationMaterializedRef'
	| 'addNotice'
	| 'removeNotice'
	| 'hasUnsettledTurn'
	| 'pushMessage'
	| 'pushCommandResult'
	| 'effortUnknown'
>

export function useModes(app: ModesScope) {
	const { initialCtx, ctx, setCtx, ctxRef, state, session, launchEffortPendingRef } = app
	const { savedEffortPendingRef, setPermissionModeState, permissionModeRef } = app
	const { autoModeNoticeShownRef, bypassAvailableRef, permissionModeSourceRef } = app
	const { launchNamedMode, reasoningEffortRef, thinkingOffFromRef, setReasoningEffort } = app
	const { heldEffortRef, hypermodeRef, setHypermodeActivation, setHypermode, fastModeRef } = app
	const { setSpeedView, setFastMode, sandboxShellRef, shellRecordDir, setChoicePicker } = app
	const { conversationPickRef, effortDefaultHeldRef, abortRef, activeTurnInboxRef } = app
	const { replyBeganRef, liveModelPickRef, permissionResolveRef, checkStoppedTurnRef } = app
	const { rulesChanged, sessionsRef, scopeRef, conversationMaterializedRef, addNotice } = app
	const { removeNotice, hasUnsettledTurn, pushMessage, pushCommandResult, effortUnknown } = app

	/**
	 * Change the permission mode, now — including while a turn runs.
	 *
	 * It used to be refused until the current work settled. Shift+Tab applies at once, mid-turn, and
	 * so does this: the running
	 * turn reads the mode at every decision (`SendOptions.currentPermissionMode`),
	 * so the change governs its next tool call and every turn after. A dialog
	 * already on screen is decided under the mode it was asked under; entering
	 * plan refuses the next change the turn attempts; leaving plan re-runs
	 * nothing it refused. The change is recorded on the running turn's log as
	 * `approval_policy_changed`, which also tells the model once.
	 *
	 * `announce` is for a change asked for by name (`/permissions`), which gets
	 * a reply. Shift+Tab is a reflex key: the footer is its reply, and five presses no longer leave
	 * five transcript lines.
	 */
	/** Modes kept for work started before opening another conversation changed the mode. */
	const modeEpochRef = useRef(0)
	const heldModesRef = useRef(new Map<number, PermissionMode>())
	/** What one piece of work reads: the terminal's mode, until another conversation changes it. */
	const modeReader = useCallback((): (() => PermissionMode) => {
		const born = modeEpochRef.current
		return () => heldModesRef.current.get(born) ?? permissionModeRef.current
	}, [permissionModeRef])
	/** As `modeReader`, for a scheduled run: its job's mode, held to the stricter of the two. */
	const scheduledReader = useCallback(
		(jobMode: PermissionMode): (() => PermissionMode) => {
			const read = modeReader()
			return () => scheduledMode(read(), jobMode)
		},
		[modeReader],
	)

	/** The two modes that stop asking, as Shift+Tab and the picker see them right now. */
	const permissionAvailability = useCallback(
		(): ModeAvailability => ({
			bypass: bypassAvailableRef.current,
			auto: autoModeAvailable({
				disabled: ctx.permissionSettings?.disableAutoMode === true,
				classifierUsable: session?.autoMode?.available ?? true,
			}),
		}),
		[ctx.permissionSettings, session, bypassAvailableRef],
	)

	/**
	 * The mode the saved conversation last recorded, by conversation. A mode
	 * nobody chose (the default, or one the settings name) is not written, so a
	 * resume of that conversation takes whatever the default is by then.
	 */
	const savedModeRef = useRef<{ id: string; mode: string | undefined } | null>(null)
	const saveModeIfChanged = useCallback((): void => {
		const sessions = sessionsRef.current
		const scope = scopeRef.current
		if (!sessions || !scope || !conversationMaterializedRef.current) return
		const id = String(scope.sessionId)
		const known = savedModeRef.current?.id === id ? savedModeRef.current.mode : undefined
		const mode = permissionModeRef.current
		const source = permissionModeSourceRef.current
		const chosen = source === 'session' || source === 'launch-flag' || source === 'launch-bypass'
		if (mode === known || !chosen) return
		savedModeRef.current = { id, mode }
		Promise.resolve()
			.then(() => recordPermissionMode(sessions, scope.sessionId, mode))
			.catch(() => {
				if (savedModeRef.current?.id === id && savedModeRef.current.mode === mode) {
					savedModeRef.current = { id, mode: known }
				}
			})
	}, [
		conversationMaterializedRef,
		permissionModeSourceRef,
		sessionsRef,
		permissionModeRef,
		scopeRef,
	])
	/**
	 * The mode a resumed conversation put on this terminal, and the one it would have been in
	 * otherwise. It is undone when another conversation is opened, and forgotten once the person
	 * or the app changes the mode.
	 */
	const restoredModeRef = useRef<{
		readonly mode: PermissionMode
		before: { readonly mode: PermissionMode; readonly source: PermissionModeSource }
		/** Until a session has said whether the check model auto needs can answer. */
		unchecked: boolean
	} | null>(null)
	/** The folders added to the conversation on screen, and those just added again by a resume. */
	const conversationFoldersRef = useRef<{ id: string; folders: string[]; added: string[] }>({
		id: '',
		folders: [],
		added: [],
	})
	const putPermissionMode = (mode: PermissionMode, source: PermissionModeSource): void => {
		// Before the ref changes: what still runs for the conversation left keeps its mode.
		heldModesRef.current.set(modeEpochRef.current, permissionModeRef.current)
		modeEpochRef.current += 1
		permissionModeRef.current = mode
		permissionModeSourceRef.current = source
		setPermissionModeState(mode)
		void session?.setPermissionMode?.(mode, undefined, true)
		rulesChanged()
	}
	/**
	 * A conversation comes back in the mode it was left in, and with the folders added to it,
	 * unless the launch named a mode or folders. A mode the settings no longer allow is not put
	 * back: bypass only where it can be reached, auto only where it can run.
	 */
	const restoreSavedPermissionsRef = useRef<
		(messages: readonly Message[], id: string, sessions: CliSessions) => void
	>(() => {})
	restoreSavedPermissionsRef.current = (messages, id, sessions) => {
		leaveRestoredPermissionsRef.current()
		let folders: string[] = []
		if (ctx.launchSettings?.addsDirectories !== true) {
			try {
				folders = [...readSavedFolders(sessions.paths.sessionDir({ sessionId: asSessionId(id) }))]
			} catch {
				// A conversation whose folder cannot be named has none saved.
			}
		}
		conversationFoldersRef.current = { id, folders, added: [] }
		const saved = savedPermissionMode(journalOf(messages))
		savedModeRef.current = { id, mode: saved }
		if (launchNamedMode || !isPermissionMode(saved) || saved === 'auto') return
		// The project's own file, read once the folder is trusted, may have closed bypass since start.
		const bypassOpen = bypassAvailableRef.current && ctxRef.current.bypassAvailable !== false
		if (saved === 'bypass' && !(bypassOpen && hasAcknowledgedBypass())) return
		if (
			saved === 'classify' &&
			!autoModeAvailable({
				disabled: ctx.permissionSettings?.disableAutoMode === true,
				classifierUsable: session?.autoMode?.available ?? true,
			})
		)
			return
		restoredModeRef.current = {
			mode: saved,
			before: { mode: permissionModeRef.current, source: permissionModeSourceRef.current },
			unchecked: session === null,
		}
		putPermissionMode(saved, 'session')
	}
	/** Folders added by hand in this terminal: they stay, also when a new session adds them again. */
	const terminalFoldersRef = useRef(new Set<string>())
	/** What restoring added to the live session: it leaves with the conversation it came with. */
	const restoredFoldersRef = useRef(new Set<string>())
	/** Taken away in this conversation: a session built again for it does not bring them back. */
	const removedFoldersRef = useRef(new Set<string>())
	/** What the conversation being left brought back leaves with it: its mode and its folders. */
	const leaveRestoredPermissions = (): void => {
		const restored = restoredModeRef.current
		restoredModeRef.current = null
		if (restored && permissionModeRef.current === restored.mode) {
			putPermissionMode(restored.before.mode, restored.before.source)
		}
		for (const folder of restoredFoldersRef.current) session?.directories?.remove?.(folder)
		restoredFoldersRef.current.clear()
		// One the person's settings or `--add-dir` still name comes back with the next conversation.
		for (const folder of removedFoldersRef.current) {
			if (ctxRef.current.additionalDirectories?.includes(folder))
				void session?.directories?.add(folder, { approve: async () => true }).catch(() => undefined)
		}
		removedFoldersRef.current.clear()
	}
	const leaveRestoredPermissionsRef = useRef(leaveRestoredPermissions)
	leaveRestoredPermissionsRef.current = leaveRestoredPermissions
	/** Add the conversation's saved folders to a session. One that is gone, or moved, is skipped. */
	const addConversationFolders = async (target: AgentSession): Promise<void> => {
		const current = conversationFoldersRef.current
		if (current.id !== String(scopeRef.current?.sessionId)) return
		for (const folder of current.folders) {
			const result = await target.directories
				?.add(folder, { approve: async (real) => real === folder })
				.catch(() => undefined)
			// Another conversation was opened while this one was being looked at.
			if (
				conversationFoldersRef.current !== current ||
				current.id !== String(scopeRef.current?.sessionId)
			) {
				if (result?.added) target.directories?.remove?.(result.path)
				return
			}
			if (result?.added && !terminalFoldersRef.current.has(result.path)) {
				restoredFoldersRef.current.add(result.path)
			}
			if (result?.added && !current.added.includes(result.path)) current.added.push(result.path)
		}
	}
	/** What a resume brought back, said once. */
	const sayRestoredPermissions = (): void => {
		const current = conversationFoldersRef.current
		const restored = restoredModeRef.current
		const parts = [
			...(restored && !restored.unchecked && restored.mode !== restored.before.mode
				? [permissionModeLabel(restored.mode)]
				: []),
			...current.added.map((path) => `added folder ${path}`),
		]
		current.added = []
		if (parts.length > 0)
			pushMessage('system', `Restored with this conversation: ${parts.join(' · ')}`)
	}
	const addConversationFoldersRef = useRef(addConversationFolders)
	addConversationFoldersRef.current = addConversationFolders
	const sayRestoredPermissionsRef = useRef(sayRestoredPermissions)
	sayRestoredPermissionsRef.current = sayRestoredPermissions
	/** Keep the folders of the conversation on screen with it, once it has been written. */
	const saveAddedFolders = useCallback((): void => {
		const current = conversationFoldersRef.current
		if (current.folders.length === 0) return
		const dir = shellRecordDir(current.id as SessionId)
		if (dir) saveFolders(dir, current.folders)
	}, [shellRecordDir])
	/** A fork or a new id for the same conversation: what was added to it goes along. */
	const moveAddedFolders = useCallback(
		(from: SessionId, to: SessionId): void => {
			if (conversationFoldersRef.current.id !== String(from)) return
			conversationFoldersRef.current.id = String(to)
			saveAddedFolders()
		},
		[saveAddedFolders],
	)

	const commitPermissionMode = useCallback(
		(mode: PermissionMode, announce: boolean, live = true): void => {
			if (!session?.hasProvider) return
			// The ref first: a running turn reads it at its next decision, and the
			// record below makes the change durable before that decision is made.
			restoredModeRef.current = null
			// A person's own change reaches all work again, also what was held.
			heldModesRef.current.clear()
			permissionModeRef.current = mode
			permissionModeSourceRef.current = 'session'
			setPermissionModeState(mode)
			if (live) void session.setPermissionMode?.(mode)
			rulesChanged()
			if (!abortRef.current) saveModeIfChanged()
			if (announce) {
				pushMessage(
					'system',
					`Permissions: ${permissionModeLabel(mode)} for this conversation. ${permissionModeDescription(mode, { sandboxedShell: sandboxShellRef.current })}`,
				)
			} else if (mode === 'classify' && !autoModeNoticeShownRef.current) {
				// Shift+Tab is a reflex and its reply is the footer, but this mode
				// hands decisions to a second model, which is worth saying once.
				autoModeNoticeShownRef.current = true
				// A passing notice in the footer, not a transcript row: it describes the
				// mode now on, and a row would still be claiming that after the mode left.
				addNotice({
					key: AUTO_MODE_NOTICE_KEY,
					text: 'Auto mode: a second model checks each call you would be asked about.',
					priority: 'immediate',
				})
			}
			if (mode !== 'classify') removeNotice(AUTO_MODE_NOTICE_KEY)
		},
		[
			addNotice,
			pushMessage,
			removeNotice,
			rulesChanged,
			saveModeIfChanged,
			session,
			abortRef,
			autoModeNoticeShownRef,
			sandboxShellRef,
			setPermissionModeState,
			permissionModeSourceRef,
			permissionModeRef,
		],
	)

	const applyPermissionMode = useCallback(
		(mode: PermissionMode, announce = true): void => {
			if (!session?.hasProvider) {
				pushMessage('system', 'Choose a model before changing permissions.')
				return
			}
			if (mode === 'bypass' && permissionModeRef.current !== 'bypass') {
				// Opening this door is the launch's decision: a flag that names it, or
				// the operator's own default. Nothing typed here opens it.
				if (!bypassAvailableRef.current) {
					pushMessage('system', BYPASS_UNAVAILABLE_NOTICE)
					return
				}
				// Asked once per person, and only here, where it is about to start.
				if (!hasAcknowledgedBypass()) {
					if (permissionResolveRef.current !== null) {
						pushMessage('system', 'Answer the question on screen before switching to bypass.')
						return
					}
					setChoicePicker(bypassConsentPicker(announce))
					return
				}
			}
			if (mode === 'classify' && permissionModeRef.current !== 'classify') {
				if (
					!autoModeAvailable({
						disabled: ctx.permissionSettings?.disableAutoMode === true,
						classifierUsable: session.autoMode?.available ?? true,
					})
				) {
					pushMessage('system', session.autoMode?.reason ?? AUTO_UNAVAILABLE_NOTICE)
					return
				}
			}
			commitPermissionMode(mode, announce)
		},
		[
			commitPermissionMode,
			ctx.permissionSettings,
			pushMessage,
			session,
			setChoicePicker,
			bypassAvailableRef,
			permissionModeRef,
			permissionResolveRef,
		],
	)

	/**
	 * The classifier has blocked too many calls to be relied on. The kernel
	 * leaves the mode alone; this is the half that changes it, quietly: back to
	 * asking, with the reason in the transcript, and the footer follows.
	 */
	const handleAutoModeLimit = useCallback(
		(event: {
			readonly limit: 'consecutive' | 'total' | 'unavailable' | 'asked' | 'failed'
			readonly reason: string
		}): void => {
			// One failed check is already told to the model on the call's own refusal;
			// the terminal says it when the check keeps failing (`unavailable`) or a
			// person is asked (`asked`).
			if (event.limit === 'failed') return
			if (event.limit === 'asked') {
				// The check could not be completed; the person is asked about this
				// call instead. Nothing changes about the mode.
				pushMessage(
					'system',
					`Auto mode could not check this action, so it needs your yes: ${event.reason.replace(/, so the action was not run$/, '')}.`,
				)
				return
			}
			if (event.limit === 'unavailable') {
				checkStoppedTurnRef.current = true
				// The kernel refused the batch and ended the turn. A person who chose
				// auto keeps it. A terminal in auto only because nothing chose another
				// mode goes back to asking, as it does at the block limit, so a model
				// that cannot judge does not stop every turn for someone who never
				// picked auto.
				if (
					permissionModeSourceRef.current === 'auto-default' &&
					permissionModeRef.current === 'classify'
				) {
					commitPermissionMode('prompt', false)
					pushMessage('system', `${AUTO_MODE_DEFAULT_STOPPED_NOTICE} ${event.reason}`)
					return
				}
				pushMessage('system', `${AUTO_MODE_STOPPED_NOTICE} ${event.reason}`)
				return
			}
			if (permissionModeRef.current !== 'classify') return
			commitPermissionMode('prompt', false)
			pushMessage(
				'system',
				`${event.limit === 'consecutive' ? 'Auto mode blocked three actions in a row' : 'Auto mode has blocked twenty actions in this conversation'}, so Namzu will ask before changes again. ${event.reason}`,
			)
		},
		[
			commitPermissionMode,
			pushMessage,
			checkStoppedTurnRef,
			permissionModeRef,
			permissionModeSourceRef,
		],
	)

	/**
	 * One effort and hypermode choice, said once. A pick writes the command as
	 * typed and one `⎿` row under it when it finishes; a pick that changed both
	 * the level and hypermode is one row ("... · Hypermode on"), and one that
	 * changed only hypermode writes only the hypermode line. `effort` is left out
	 * to keep the level, `null` is the provider default. A level shortcut has no
	 * typed command, so it writes the row alone.
	 */
	/** The settings of the profile the launch named, for the screen that says what overrules. */
	const settingsProfile = useCallback(() => {
		const profile = ctxRef.current.configDebug?.selectedProfile?.name
		if (!profile) return undefined
		try {
			return loadConfigWithProvenance({
				...initialCtx.configOptions,
				cwd: ctxRef.current.cwd,
				profile,
			})
		} catch {
			// A settings file that does not read is reported by whatever reads it next.
			return undefined
		}
	}, [initialCtx, ctxRef])

	/** When a level or hypermode changed beside a running reply counts. */
	const settingTiming = useCallback(
		(level: boolean, hypermodeToo: boolean): string => {
			if (!level || (activeTurnInboxRef.current && replyBeganRef.current?.effortPinned))
				return ' It applies from the next reply.'
			return hypermodeToo
				? ' The level applies from your next message, hypermode from the next reply.'
				: ' It applies from your next message.'
		},
		[activeTurnInboxRef, replyBeganRef],
	)

	const applyEffortChoice = useCallback(
		(choice: {
			readonly command?: string
			readonly effort?: ReasoningEffort | null
			readonly hypermode?: boolean
			readonly selectedSession?: AgentSession
			/** A pick from a list: saved as the default, or held to this conversation. */
			readonly scope?: 'default' | 'conversation'
		}): void => {
			const { command, selectedSession } = choice
			const say = (text: string): void => {
				if (command) pushCommandResult(command, text)
				else pushMessage('system', text)
			}
			const changesLevel = choice.effort !== undefined
			let wantHypermode = choice.hypermode
			let refusal: string | undefined
			if (wantHypermode === true) {
				refusal = hypermodeRefusal(ctx)
				if (refusal) wantHypermode = undefined
			}
			if (!session?.hasProvider) {
				pushMessage(
					'system',
					changesLevel
						? 'No model is connected yet — pick a provider with /model before changing reasoning effort.'
						: 'No model is connected yet — pick a provider with /model before turning hypermode on.',
				)
				return
			}
			if (selectedSession !== undefined && selectedSession !== session) {
				pushMessage(
					'system',
					changesLevel
						? 'Reasoning effort was not changed: the selected model is no longer active.'
						: 'Hypermode was not changed: the selected model is no longer active.',
				)
				return
			}
			if (
				changesLevel &&
				choice.effort &&
				!session.reasoningEffortLevels?.includes(choice.effort)
			) {
				pushMessage(
					'system',
					`Reasoning effort was not changed: ${choice.effort} is not offered by every usable provider-chain member for this model.`,
				)
				if (refusal) pushMessage('system', refusal)
				return
			}
			// A reply being written keeps its level until a message sent into it brings
			// the new one, and its hypermode to its end. Neither is ever refused, and
			// neither changes the request in flight.
			const replyRunning = state !== 'idle' || abortRef.current !== null || hasUnsettledTurn()
			const hasLevels = (session.reasoningEffortLevels?.length ?? 0) > 0
			let effortNow = reasoningEffortRef.current
			let text = ''
			if (changesLevel) {
				const effort = choice.effort ?? undefined
				// A person's own choice ends the wait for a launch or saved level.
				heldEffortRef.current = null
				launchEffortPendingRef.current = undefined
				savedEffortPendingRef.current = undefined
				const before = reasoningEffortRef.current
				setReasoningEffort(effort)
				effortDefaultHeldRef.current = effort === undefined
				effortNow = effort
				text = effort
					? `Set effort level to ${effort} (this conversation): ${reasoningEffortDescription(effort)}`
					: `Effort level set to default (this conversation): ${reasoningEffortDescription(undefined)}`
				if (choice.scope !== undefined) {
					const kept =
						choice.scope === 'default'
							? saveDefaultEffort(effort, settingsReadOptions(ctx.cwd, settingsProfile()))
							: ('conversation' as const)
					// A level that did not become the default is this conversation's, as with `s`.
					if (kept === 'conversation' || !kept.saved || kept.note !== undefined)
						conversationPickRef.current.effort ??= { was: before }
					else conversationPickRef.current.effort = undefined
					if (kept !== 'conversation' && kept.saved) {
						const next = withSavedEffort(ctxRef.current, kept.effective)
						ctxRef.current = next
						setCtx(next)
					}
					text = effortPickedLine(effort, reasoningEffortDescription(effort), kept)
				}
				if (wantHypermode !== undefined) text += hypermodeTail(wantHypermode)
			}
			if (wantHypermode !== undefined) {
				const newlyEnabled = wantHypermode && !hypermodeRef.current
				setHypermode(wantHypermode)
				if (newlyEnabled) setHypermodeActivation((activation) => activation + 1)
				if (!changesLevel) {
					text = wantHypermode
						? hypermodeOnMessage(effortNow, hasLevels)
						: hypermodeOffMessage(effortNow, hasLevels)
				}
			}
			if (text) {
				const timing = replyRunning ? settingTiming(changesLevel, wantHypermode !== undefined) : ''
				say(`${text}${/[.!?]$/.test(text) ? timing : sentenceAfter(timing)}`)
			}
			if (refusal) pushMessage('system', refusal)
		},
		[
			ctx,
			hasUnsettledTurn,
			pushCommandResult,
			pushMessage,
			session,
			setHypermode,
			setReasoningEffort,
			settingTiming,
			settingsProfile,
			state,
			abortRef,
			ctxRef,
			hypermodeRef,
			setHypermodeActivation,
			setCtx,
			savedEffortPendingRef,
			reasoningEffortRef,
			heldEffortRef,
			launchEffortPendingRef,
			effortDefaultHeldRef,
			conversationPickRef,
		],
	)

	const applyReasoningEffort = useCallback(
		(effort: ReasoningEffort | undefined, selectedSession?: AgentSession, command?: string): void =>
			applyEffortChoice({
				effort: effort ?? null,
				...(selectedSession ? { selectedSession } : {}),
				...(command ? { command } : {}),
			}),
		[applyEffortChoice],
	)

	// The saved `hypermode: true` could not start the mode because workflows are off: say so once.
	const hypermodeStartNoteRef = useRef(false)
	useEffect(() => {
		if (hypermodeStartNoteRef.current) return
		hypermodeStartNoteRef.current = true
		const note = initialCtx.hypermode === true ? hypermodeRefusal(initialCtx) : undefined
		if (note) pushMessage('system', note)
	}, [initialCtx, pushMessage])

	/**
	 * `/fast` and `/ultrafast`: each toggles its own tier for this conversation,
	 * so `/fast` on ultrafast switches to fast. Turning one on is refused, with
	 * the reason, when the provider, endpoint or model cannot take it; it is
	 * never saved.
	 */
	const liveSessionRef = useRef(session)
	liveSessionRef.current = session
	const applyFastMode = useCallback(
		async (tier: FastTier, on?: boolean, command?: string): Promise<void> => {
			const say = (text: string): void => {
				if (command) pushCommandResult(command, text)
				else pushMessage('system', text)
			}
			if (!session?.hasProvider) {
				pushMessage('system', 'No model is connected yet — pick a provider with /model first.')
				return
			}
			const was = fastModeRef.current
			const label = tier === 'ultrafast' ? 'Ultrafast' : 'Fast mode'
			if (on === false && was === undefined) {
				say(`${label} is already off.`)
				return
			}
			if (on === true && was === tier) {
				say(`${label} is already on.`)
				return
			}
			// `off` ends whichever tier is running, not only the one named.
			const wanted = on === false ? undefined : requestedFastTier(was, tier)
			const timing = (from: FastTier | undefined, to: FastTier | undefined): string => {
				const began = activeTurnInboxRef.current ? replyBeganRef.current : null
				return began ? fastTiming(began.fast, from, to) : ''
			}
			if (wanted === undefined) {
				setFastMode(undefined)
				if (was !== undefined) say(`${fastOffMessage(was)}${sentenceAfter(timing(was, undefined))}`)
				return
			}
			// A model picked beside the reply is the one its next request goes to.
			const picked = liveModelPickRef.current
			const model = picked?.session === session ? picked.model : session.modelSummary
			const verdict = await fastModeVerdict(
				session.providerId,
				model,
				await fastModeOptionsFor(
					{
						...(session.providerId !== undefined ? { providerId: session.providerId } : {}),
						modelSummary: model,
						speedTiersFor: session.speedTiersFor,
						...(session.otherHost !== undefined ? { otherHost: session.otherHost } : {}),
						reasoningSettled: session.reasoningSettled,
						readModelFacts: session.readModelFacts,
					},
					wanted,
				),
			)
			// The list may just have answered: the menu follows what it said.
			const view = await speedViewFor(session)
			// A switch of model or account in the meantime: this answer was about the one left behind.
			if (liveSessionRef.current !== session) return
			setSpeedView(view)
			if (!verdict.ok) {
				pushMessage('system', verdict.reason)
				return
			}
			const before = fastModeRef.current
			setFastMode(verdict.tier)
			say(`${fastOnMessage(verdict)}${sentenceAfter(timing(before, verdict.tier))}`)
		},
		[
			pushCommandResult,
			pushMessage,
			session,
			setFastMode,
			activeTurnInboxRef,
			liveModelPickRef,
			setSpeedView,
			fastModeRef,
			replyBeganRef,
		],
	)

	/** Alt+T: thinking off is the model's `none` level; on puts back the level it had. */
	const toggleThinking = useCallback((): void => {
		const note = (text: string): void =>
			addNotice({
				key: 'thinking-toggle',
				text,
				priority: 'immediate',
				timeoutMs: 4_000,
			})
		const levels = session?.reasoningEffortLevels
		if (session?.hasProvider && levels === undefined) {
			note(effortUnknown(session))
			return
		}
		if (!session?.hasProvider || !levels?.length) {
			note('This model has no thinking setting')
			return
		}
		if (!levels.includes('none')) {
			note('Thinking cannot be switched off for this model · /effort sets how much it thinks')
			return
		}
		const timing =
			state !== 'idle' || abortRef.current !== null || hasUnsettledTurn()
				? sentenceAfter(settingTiming(true, false))
				: ''
		heldEffortRef.current = null
		launchEffortPendingRef.current = undefined
		savedEffortPendingRef.current = undefined
		if (reasoningEffortRef.current === 'none') {
			// The level it had may belong to the model before this one.
			const back = thinkingOffFromRef.current
			setReasoningEffort(back && levels.includes(back) ? back : undefined)
			thinkingOffFromRef.current = undefined
			note(`Thinking on${timing}`)
			return
		}
		thinkingOffFromRef.current = reasoningEffortRef.current
		setReasoningEffort('none')
		note(`Thinking off${timing}`)
	}, [
		addNotice,
		effortUnknown,
		hasUnsettledTurn,
		session,
		setReasoningEffort,
		settingTiming,
		state,
		abortRef,
		launchEffortPendingRef,
		thinkingOffFromRef,
		savedEffortPendingRef,
		heldEffortRef,
		reasoningEffortRef,
	])

	const stepReasoningEffort = useCallback(
		(direction: 'lower' | 'raise'): void => {
			const levels = session?.reasoningEffortLevels
			if (session?.hasProvider && levels === undefined) {
				pushMessage('system', effortUnknown(session))
				return
			}
			if (!session?.hasProvider || levels === undefined || levels.length === 0) {
				pushMessage(
					'system',
					'Reasoning shortcuts are unavailable because the current provider chain has no exact non-empty effort menu.',
				)
				return
			}
			const selected = reasoningEffortRef.current
			const anchor =
				selected !== undefined && levels.includes(selected)
					? selected
					: session.reasoningEffortDefault
			if (anchor === undefined || !levels.includes(anchor)) {
				pushMessage(
					'system',
					'Reasoning shortcuts are unavailable because the provider chain does not publish one exact default. Use /effort to choose a level explicitly.',
				)
				return
			}
			const index = levels.indexOf(anchor)
			const next = direction === 'raise' ? levels[index + 1] : levels[index - 1]
			if (next === undefined) {
				pushMessage(
					'system',
					`Reasoning is already at the ${direction === 'raise' ? 'highest' : 'lowest'} shortcut level (${anchor}).`,
				)
				return
			}
			if (direction === 'raise' && (next === 'max' || next === 'ultra')) {
				pushMessage(
					'system',
					`${next} is an advanced reasoning level. Choose it explicitly with /effort.`,
				)
				return
			}
			applyReasoningEffort(next)
		},
		[applyReasoningEffort, effortUnknown, pushMessage, session, reasoningEffortRef],
	)

	return {
		modeReader,
		scheduledReader,
		permissionAvailability,
		saveModeIfChanged,
		restoredModeRef,
		conversationFoldersRef,
		restoreSavedPermissionsRef,
		terminalFoldersRef,
		restoredFoldersRef,
		removedFoldersRef,
		leaveRestoredPermissionsRef,
		addConversationFoldersRef,
		sayRestoredPermissionsRef,
		saveAddedFolders,
		moveAddedFolders,
		commitPermissionMode,
		applyPermissionMode,
		handleAutoModeLimit,
		settingsProfile,
		applyEffortChoice,
		applyReasoningEffort,
		applyFastMode,
		toggleThinking,
		stepReasoningEffort,
	}
}
