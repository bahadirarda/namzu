/** Opening a folder: the trust question, the entries the project asks to run, and the settings that take effect at once. */

import type { SessionId } from '@namzu/sdk'
import { useCallback, useEffect, useRef, useState } from 'react'

import {
	answerFolderEntries,
	approveEntriesOnTrust,
	readFolderEntries,
	waitingEntriesMessage,
} from '../config/folder-entries.js'
import { ConfigLoadError, pendingProjectMcpServers } from '../config/load.js'
import { planSettingChange, readSettingRow } from '../config/setting-cli.js'
import { refreshTrustedProjectContext } from '../config/trusted-project-context.js'
import { bypassKey, describeCopy } from '../integrations/clipboard/copy.js'
import { entryId } from '../integrations/mcp/live-project-approval.js'
import {
	approveShownMcpServers,
	pendingServersMessage,
} from '../integrations/mcp/project-approval.js'
import { forgetSavedFolder } from '../integrations/sessions/saved-folders.js'
import { resolveNamzuHome } from '../integrations/state/home.js'
import type { JudgedProjectEntry } from '../integrations/trust/project-entries.js'
import {
	isTrusted,
	startNewTrustList,
	trustDir,
	trustListProblem,
} from '../integrations/trust/store.js'
import { forgetFolder } from '../permissions/local-folders.js'
import { shownFolderEntries, shownToolServers, unreadableTrustListNotice } from './TrustPrompt.js'
import type { AppScope } from './app-scope.js'
import type { CopyPickerState } from './app-state.js'
import { STARTUP_STOP_GLYPH, projectSettingsFailure } from './app-words.js'
import type { CopyResponseTarget } from './copy-targets.js'
import { withoutLimitWait } from './limit-wait.js'
import { appliesAtOnce, liveContext } from './live-settings.js'
import { markdownHtml } from './markdown-html.js'
import { chooseReducedMotion } from './motion.js'
import { turnedOff, useNotificationTest } from './notification-test.js'
import { homePath } from './person-terms.js'
import { explainFailure } from './plain-failure.js'
import { settingsReadOptions } from './scope-choice.js'
import { terminalFocus } from './terminal-focus.js'

/** What App hands over, by the names it has there. */
type TrustScope = Pick<
	AppScope,
	| 'initialCtx'
	| 'trustedCwdRef'
	| 'ctx'
	| 'setCtx'
	| 'ctxRef'
	| 'activateTrustedProject'
	| 'stdout'
	| 'writeStdout'
	| 'clipboard'
	| 'phase'
	| 'setPhase'
	| 'setStartupExplained'
	| 'session'
	| 'shellRecordDir'
	| 'copyPickerRef'
	| 'setCopyPicker'
	| 'choicePickerRef'
	| 'setEditorMode'
	| 'handoffParkRef'
	| 'setHandoffPark'
	| 'trustShownAtRef'
	| 'trustGrants'
	| 'scopeRef'
	| 'pushMessage'
	| 'pushCommandResult'
	| 'pushSystem'
	| 'setComposerTriggersOverride'
	| 'setRecapOverride'
	| 'setSpinnerTipsOverride'
	| 'setTurnDurationOverride'
	| 'conversationFoldersRef'
	| 'terminalFoldersRef'
	| 'restoredFoldersRef'
	| 'removedFoldersRef'
	| 'settingsProfile'
	| 'runProbe'
>

export function useTrust(app: TrustScope) {
	const { initialCtx, trustedCwdRef, ctx, setCtx, ctxRef, activateTrustedProject, stdout } = app
	const { writeStdout, clipboard, phase, setPhase, setStartupExplained, session } = app
	const { shellRecordDir, copyPickerRef, setCopyPicker, choicePickerRef, setEditorMode } = app
	const { handoffParkRef, setHandoffPark, trustShownAtRef, trustGrants, scopeRef } = app
	const { pushMessage, pushCommandResult, pushSystem, setComposerTriggersOverride } = app
	const { setRecapOverride, setSpinnerTipsOverride, setTurnDurationOverride } = app
	const { conversationFoldersRef, terminalFoldersRef, restoredFoldersRef } = app
	const { removedFoldersRef, settingsProfile, runProbe } = app

	// Said inside the trust box when the trusted folders list exists but does not read.
	const [trustListNotice, setTrustListNotice] = useState<string | undefined>(undefined)

	// A trusted folder's new or changed hooks and tool servers are asked about one at a time,
	// before anything of its configuration is in use.
	const [entryReview, setEntryReview] = useState<{
		readonly entries: readonly JudgedProjectEntry[]
		readonly index: number
	}>()
	const entryShownAtRef = useRef<number | null>(null)
	/** What the screen asked about, so the question cards do not ask again in the same run. */
	const entriesAskedRef = useRef(new Set<string>())
	/** Set once an answer changed what the folder may run, so its files are read again. */
	const entriesAnsweredRef = useRef(false)

	/** Takes a setting just saved into the running terminal, as far as the runtime allows. */
	/** The line under the settings screen's title, for a test notification. */
	const [configNotice, setConfigNotice] = useState<string>()
	const notificationTest = useNotificationTest({
		method: () => ctxRef.current.tui?.notificationMethod ?? 'auto',
		output: () => ({ isTTY: stdout.isTTY, write: writeStdout }),
		focused: () => terminalFocus.state() === 'focused',
		report: (line) => {
			if (choicePickerRef.current?.kind === 'config-screen') setConfigNotice(line)
			else pushMessage('system', line)
		},
	})

	const applySettingLive = useCallback(
		(key: string) => {
			try {
				// What this session holds over the files follows the value now in force.
				const resolvedProfile = settingsProfile()
				const row = readSettingRow(key, {
					cwd: trustedCwdRef.current,
					...(resolvedProfile ? { resolvedProfile } : {}),
				})
				const value = row.effective ?? row.value ?? row.default
				// Turning notifications off takes back the test that is waiting.
				if (key === 'tui.notifications' && turnedOff(value) && notificationTest.pending()) {
					notificationTest.cancel()
					setConfigNotice(undefined)
				}
				// Turning off the wait for limits takes the timer off the reply that has one.
				if (key === 'tui.continueAtUsageLimit' && value === false) {
					const park = handoffParkRef.current
					const held = park ? withoutLimitWait(park) : null
					if (held) {
						setHandoffPark(held)
						if (park?.autoResume) pushMessage('system', 'Automatic continue cancelled.')
					}
				}
				if (key === 'tui.reducedMotion') chooseReducedMotion(value === true)
				if (key === 'tui.spinnerTips') setSpinnerTipsOverride(value !== false)
				if (key === 'tui.showTurnDuration') setTurnDurationOverride(value !== false)
				if (key === 'tui.editorMode') setEditorMode(value === 'vim' ? 'vim' : 'normal')
				if (key === 'tui.recap') setRecapOverride(value !== false)
				if (key === 'composerTriggers.enabled') setComposerTriggersOverride(value !== false)
				const fresh = refreshTrustedProjectContext(initialCtx, trustedCwdRef.current)
				// A context with no way to be read again keeps what it was built with.
				if (fresh === initialCtx) return
				const next = liveContext(ctxRef.current, fresh, key)
				ctxRef.current = next
				setCtx(next)
			} catch {
				// The files do not load now; the reload that needs them says why.
			}
		},
		[
			initialCtx,
			notificationTest,
			pushMessage,
			setHandoffPark,
			settingsProfile,
			ctxRef,
			handoffParkRef,
			setRecapOverride,
			trustedCwdRef,
			setTurnDurationOverride,
			setEditorMode,
			setSpinnerTipsOverride,
			setCtx,
			setComposerTriggersOverride,
		],
	)

	/** Put one part of a reply, or all of it, on the clipboard and say so. */
	const copyFromReply = useCallback(
		(target: CopyResponseTarget, provenance: CopyPickerState['provenance']) => {
			const origin =
				provenance === 'persisted'
					? 'the latest saved reply'
					: 'the latest normally completed answer'
			const whole = target.kind === 'whole' || target.kind === 'always'
			const selection = whole ? origin : `${target.label} from ${origin}`
			// The whole reply also goes as HTML, for documents; a block or a quote is its text.
			const rich = whole ? { html: markdownHtml(target.text) } : undefined
			void clipboard.copy(target.text, undefined, rich).then((outcome) => {
				if (!outcome) return
				const { text, ok } = describeCopy(outcome, bypassKey(process.env), selection)
				if (ok) pushMessage('system', text)
				else pushSystem('error', text)
			})
		},
		[clipboard, pushMessage, pushSystem],
	)

	const sendCopyRequest = useCallback(
		(index: number) => {
			const picker = copyPickerRef.current
			const target = picker?.targets[index]
			if (!picker || !target) return
			// Release the overlay synchronously before its transcript notice lands.
			// The queue pump still observes React state and can proceed only after
			// this event has finished publishing the result.
			setCopyPicker(null)
			if (target.kind === 'always') {
				const plan = planSettingChange(
					'tui.copyFullResponse',
					'on',
					settingsReadOptions(ctx.cwd, settingsProfile()),
				)
				try {
					if (!plan.ok) pushMessage('system', plan.error)
					else {
						pushCommandResult('/copy', plan.applyForScreen(appliesAtOnce('tui.copyFullResponse')))
						applySettingLive('tui.copyFullResponse')
					}
				} catch (error) {
					pushMessage('system', (error as Error).message)
				}
			}
			copyFromReply(target, picker.provenance)
		},
		[
			applySettingLive,
			copyFromReply,
			ctx.cwd,
			pushCommandResult,
			pushMessage,
			setCopyPicker,
			settingsProfile,
			copyPickerRef,
		],
	)

	/** `/permissions dirs` takes a folder away: from the session, what is saved, and the project. */
	const removeAddedFolder = (folder: string): string => {
		session?.directories?.remove?.(folder)
		removedFoldersRef.current.add(folder)
		terminalFoldersRef.current.delete(folder)
		restoredFoldersRef.current.delete(folder)
		const current = conversationFoldersRef.current
		current.folders = current.folders.filter((one) => one !== folder)
		const record = shellRecordDir(scopeRef.current?.sessionId as SessionId)
		const unsaved = record !== undefined && !forgetSavedFolder(record, folder)
		const forgot = forgetFolder(ctx.cwd, folder, isTrusted(ctx.cwd))
		if (forgot?.ok) applySettingLive('additionalDirectories')
		const configured = ctxRef.current.additionalDirectories?.includes(folder)
		return [
			`From the next reply the file tools no longer reach ${folder}.`,
			...(forgot ? [forgot.message] : []),
			...(unsaved
				? ['This conversation’s saved list could not be written, so a resume brings it back.']
				: []),
			...(configured ? ['Your settings or --add-dir still add it to new conversations.'] : []),
		].join(' ')
	}

	const startTrustedProject = useCallback(() => {
		setPhase('probing')
		try {
			if (entriesAnsweredRef.current) {
				const fresh = refreshTrustedProjectContext(initialCtx, trustedCwdRef.current)
				ctxRef.current = fresh
				setCtx(fresh)
			} else activateTrustedProject()
			void runProbe()
		} catch (err) {
			setPhase('unhealthy')
			setStartupExplained(err instanceof ConfigLoadError && err.complete)
			pushMessage('system', projectSettingsFailure(err), false, STARTUP_STOP_GLYPH)
		}
	}, [
		activateTrustedProject,
		initialCtx,
		pushMessage,
		runProbe,
		ctxRef,
		setPhase,
		trustedCwdRef,
		setCtx,
		setStartupExplained,
	])

	const openTrustedProject = useCallback(() => {
		const options = initialCtx.configOptions
		const waiting = options
			? readFolderEntries({ ...options, cwd: trustedCwdRef.current }).filter(
					(entry) => entry.state === 'waiting',
				)
			: []
		if (waiting.length > 0 && stdout.isTTY) {
			entryShownAtRef.current = Date.now()
			for (const entry of waiting) entriesAskedRef.current.add(entryId(entry))
			setEntryReview({ entries: waiting, index: 0 })
			setPhase('review')
			return
		}
		const left = waitingEntriesMessage(waiting)
		if (left) pushMessage('system', left)
		startTrustedProject()
	}, [initialCtx, pushMessage, startTrustedProject, stdout.isTTY, setPhase, trustedCwdRef])

	/** `later` leaves every entry still unanswered waiting and starts the session. */
	const answerEntry = useCallback(
		(answer: 'run' | 'off' | 'next' | 'later') => {
			const review = entryReview
			const entry = review?.entries[review.index]
			const options = initialCtx.configOptions
			if (!review || !entry || !options) return
			if (answer === 'run' || answer === 'off') {
				try {
					answerFolderEntries({ ...options, cwd: trustedCwdRef.current }, answer, [entry])
					entriesAnsweredRef.current = true
				} catch (err) {
					// Not fatal: the entry stays waiting and is asked about again.
					pushSystem('error', explainFailure(err, 'Your answer was not saved.'))
				}
			}
			if (answer !== 'later' && review.index + 1 < review.entries.length) {
				entryShownAtRef.current = Date.now()
				setEntryReview({ entries: review.entries, index: review.index + 1 })
				return
			}
			setEntryReview(undefined)
			startTrustedProject()
		},
		[entryReview, initialCtx, pushSystem, startTrustedProject, trustedCwdRef],
	)

	// Trust gate runs first: don't touch the folder until the user trusts it.
	useEffect(() => {
		if (isTrusted(trustedCwdRef.current)) {
			openTrustedProject()
			try {
				const { pending } = pendingProjectMcpServers({
					cwd: trustedCwdRef.current,
				})
				if (pending.length > 0 && !stdout.isTTY) {
					pushMessage('system', pendingServersMessage(pending))
				}
			} catch {
				// A broken .mcp.json is reported by the load itself.
			}
		} else {
			// A list that exists but does not read trusts nothing: the box says so, since it
			// asks again about a folder the person may already have trusted.
			const problem = trustListProblem()
			setTrustListNotice(problem ? unreadableTrustListNotice(problem) : undefined)
			setPhase('trust')
		}
	}, [openTrustedProject, pushMessage, stdout.isTTY, setPhase, trustedCwdRef])

	// Starts the settle window when the gate is on screen, and clears it when it
	// leaves so a later stray key can never be measured against a stale one.
	useEffect(() => {
		trustShownAtRef.current = phase === 'trust' ? Date.now() : null
	}, [phase, trustShownAtRef])

	const acceptTrust = useCallback(
		(newList = false) => {
			try {
				if (newList) {
					// Asked for by name in the box: the old list is kept, and read back, before it goes.
					const { kept } = startNewTrustList(trustedCwdRef.current)
					if (kept)
						pushMessage(
							'system',
							`Started a new trusted folders list with this folder. The old list is kept in ${homePath(kept)}.`,
						)
				} else trustDir(trustedCwdRef.current)
			} catch (err) {
				// Not fatal: the folder is trusted for this session. The reason it was not
				// remembered is said once, because the next start will ask again.
				pushSystem('error', explainFailure(err, 'Trusted for this session only.'))
			}
			try {
				// Accepting answers for the servers the gate showed in full; ones it
				// only counted, and ones added later, stay pending.
				approveShownMcpServers(
					resolveNamzuHome(),
					trustedCwdRef.current,
					shownToolServers(trustGrants),
				)
				const options = initialCtx.configOptions
				if (options) {
					approveEntriesOnTrust(
						{ ...options, cwd: trustedCwdRef.current },
						shownFolderEntries(trustGrants),
					)
					entriesAnsweredRef.current = true
				}
			} catch (err) {
				// Not fatal: what was not saved stays waiting and is asked about.
				pushSystem('error', explainFailure(err, 'The approvals were not saved.'))
			}
			// What the screen only counted, or could not show, is asked about one at a time.
			openTrustedProject()
		},
		[initialCtx, openTrustedProject, pushMessage, pushSystem, trustGrants, trustedCwdRef],
	)

	return {
		trustListNotice,
		entryReview,
		entryShownAtRef,
		entriesAskedRef,
		entriesAnsweredRef,
		configNotice,
		setConfigNotice,
		notificationTest,
		applySettingLive,
		copyFromReply,
		sendCopyRequest,
		removeAddedFolder,
		answerEntry,
		acceptTrust,
	}
}
