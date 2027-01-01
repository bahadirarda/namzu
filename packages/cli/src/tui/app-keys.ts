/** Keyboard routing: which open screen, question or picker a key belongs to, and what it does there. */

import type { BackgroundJobOutput } from '@namzu/sdk'

import type { SkillOverride } from '../config/schema.js'
import { hypermodeRefusal } from '../config/session-options.js'
import { setUserConfigValue } from '../config/user-config.js'
import { resumeCallText } from '../integrations/workflows/resume.js'
import { saveSkillOverrides } from '../skills/overrides.js'
import {
	agentCockpitIsWide,
	agentPhasePageSize,
	agentPickerPageSize,
	agentTranscriptPageSize,
	agentViewPageRows,
	agentWorkflowPageSize,
	agentWorkflows,
	cockpitEntryFocus,
	maxAgentTranscriptTailOffset,
	maxAgentViewTailOffset,
	railActionFor,
	railShowsMain,
	railStep,
	railTypedText,
	railWorkflowActionFor,
} from './AgentExplorer.js'
import {
	backgroundJobOutputPageSize,
	backgroundJobsPageSize,
	maxBackgroundJobTailOffset,
} from './BackgroundJobsPanel.js'
import {
	type PermissionChoice,
	permissionAnswers,
	permissionReviewSource,
} from './PermissionOverlay.js'
import { maxScroll as pluginScreenMaxScroll } from './PluginScreen.js'
import { scheduleScreenBounds } from './ScheduleScreen.js'
import { ADD_ACCOUNT_VALUE } from './account-flow.js'
import { canResumeRun, choicePickerSearchable, withHypermodePending } from './app-pickers.js'
import type { AppScope } from './app-scope.js'
import { SCREEN_MARGIN } from './app-screen.js'
import { SHELLS_FOCUS } from './app-state.js'
import { boxLine, endsTurnOnNo } from './app-words.js'
import { listedBackgroundRows } from './background-eviction.js'
import { isRowRunning } from './background-view.js'
import {
	choicePickerWindowSize,
	filterChoiceOptions,
	moveChoiceSelection,
} from './choice-selection.js'
import { configKey } from './config-flow.js'
import { consentPress } from './consent-timing.js'
import { footerSetupKey } from './footer-items.js'
import { useInput } from './held-keys.js'
import {
	answerWaiting,
	changeHook,
	hookReviewKey,
	openHooksList,
	waitingEntry,
} from './hooks-flow.js'
import { captureKey, keymapBack } from './keymap-flow.js'
import { isAction, isChordAction, isChordLead } from './keymap.js'
import { describeSignInCopy } from './login-prompt.js'
import { appendTypedReason, noWithReason, plainNo } from './per-call-review.js'
import { permissionReviewRows, reviewPageRows } from './permission-review.js'
import { explainFailure } from './plain-failure.js'
import { type ScreenKey, step as stepPluginScreen } from './plugin-screen.js'
import { presetBack, presetListKey } from './preset-flow.js'
import { editLine } from './resume-picker-state.js'
import { rewindKey } from './rewind.js'
import { editRuleDraft } from './rule-field.js'
import { stepScreen as stepScheduleScreen } from './schedule/screen.js'
import { SESSION_KEY } from './scope-choice.js'
import { moveSelection } from './selection-window.js'
import {
	type ManagerKey,
	closingLine,
	manage as manageSkills,
	pendingChanges as pendingSkillChanges,
} from './skills-manager.js'
import { parseSlash } from './slashCommands.js'
import {
	TEAM_IDLE_FOLD_FOCUS,
	TEAM_STOP_CONFIRM_MS,
	teamStopStep,
	teamViewEscHint,
} from './team-view.js'
import { eraseLastChoiceGrapheme } from './terminal-choice-text.js'
import { terminalFocus } from './terminal-focus.js'
import { dismissedByClosing, warningsKey } from './warnings.js'

/** What App hands over, by the names it has there. */
type AppKeysScope = Pick<
	AppScope,
	| 'ctx'
	| 'setCtx'
	| 'ctxRef'
	| 'clipboard'
	| 'terminal'
	| 'fullscreenControl'
	| 'fullscreenSearching'
	| 'rightPaste'
	| 'setMessages'
	| 'setTranscriptScreen'
	| 'sidePane'
	| 'readingScreen'
	| 'scrollOpen'
	| 'palDefinitionRef'
	| 'state'
	| 'phase'
	| 'setPhase'
	| 'startupInputRef'
	| 'setStartupWaiting'
	| 'session'
	| 'permission'
	| 'permissionReviewOffsetRef'
	| 'permissionDetailsOpenRef'
	| 'setPermissionDetailsOpen'
	| 'setPermissionReviewOffset'
	| 'permissionChoiceRef'
	| 'setPermissionChoice'
	| 'effortScopeRef'
	| 'hypermodeRef'
	| 'wakeLedgerRef'
	| 'setJobSnapshot'
	| 'backgroundJobs'
	| 'timerSnapshot'
	| 'setTimerSnapshot'
	| 'shellRunRef'
	| 'composerTakesEscapeRef'
	| 'composerShortcutsOpenRef'
	| 'setChecklistExpanded'
	| 'setChecklistPinned'
	| 'checklistOpenRef'
	| 'settleAllRef'
	| 'enqueueQueued'
	| 'resumeQuery'
	| 'setResumeQuery'
	| 'resumeRenaming'
	| 'setResumeRenaming'
	| 'renamingRowRef'
	| 'setResumeNotice'
	| 'resumeList'
	| 'resumeDeletingRef'
	| 'setResumeDeleting'
	| 'selectedResumeRef'
	| 'setSelectedResume'
	| 'setEditList'
	| 'rewindRef'
	| 'rewindGenRef'
	| 'setRewindView'
	| 'editCommittedRef'
	| 'copyPicker'
	| 'copyPickerRef'
	| 'copyPickerCommittedRef'
	| 'selectedCopyRef'
	| 'setSelectedCopy'
	| 'setCopyPicker'
	| 'skillsManagerRef'
	| 'setSkillsManager'
	| 'pluginScreenRef'
	| 'setPluginScreen'
	| 'scheduleScreenRef'
	| 'setScheduleScreen'
	| 'providerSetup'
	| 'choicePicker'
	| 'choicePickerRef'
	| 'setChoiceQuery'
	| 'choiceQueryRef'
	| 'choicePickerCommittedRef'
	| 'selectedChoiceRef'
	| 'setSelectedChoice'
	| 'setChoicePicker'
	| 'textPrompt'
	| 'textPromptRef'
	| 'setSessionWarnings'
	| 'sessionWarningsRef'
	| 'presetHostRef'
	| 'configHostRef'
	| 'configRowsRef'
	| 'configParentRef'
	| 'configReturnRef'
	| 'keymapHostRef'
	| 'hooksHostRef'
	| 'accountLoginRef'
	| 'sideChat'
	| 'setComposerDraft'
	| 'composerHasDraft'
	| 'composerShell'
	| 'composerSearchingRef'
	| 'vimOwnsEscapeRef'
	| 'handoffParkRef'
	| 'setHandoffPark'
	| 'limitHitsRef'
	| 'autoResumeAttemptRef'
	| 'limitTriesRef'
	| 'signInAutoResumesRef'
	| 'pausedTurnMayBeWaitingRef'
	| 'selfMendingPauseRowRef'
	| 'composerDraftTokenRef'
	| 'cardGate'
	| 'subagentsRef'
	| 'workflowRunsRef'
	| 'agentSurface'
	| 'teamFoldedRef'
	| 'railFocusRef'
	| 'shellCountRef'
	| 'setRailFocus'
	| 'setDismissedAgents'
	| 'railRowsRef'
	| 'railWorkflowsRef'
	| 'railJustFocusedRef'
	| 'railChordRef'
	| 'teamSnapRef'
	| 'setTeamStopAsked'
	| 'teamStopArmedRef'
	| 'teamStopTimerRef'
	| 'viewingAgentRef'
	| 'viewRailRowsRef'
	| 'setViewNotice'
	| 'jobSurface'
	| 'jobSurfaceRef'
	| 'jobSurfaceCommittedRef'
	| 'setJobSurface'
	| 'agentSurfaceRef'
	| 'agentSurfaceCommittedRef'
	| 'setAgentSurface'
	| 'openBackgroundTasks'
	| 'activateRailRow'
	| 'reviewChoiceInFlightRef'
	| 'abortRef'
	| 'admissionRef'
	| 'pendingModelSwitchRef'
	| 'lastKeyAtRef'
	| 'previousSessionRef'
	| 'permissionResolveRef'
	| 'permissionRuleRef'
	| 'setPermissionRule'
	| 'permissionReasonRef'
	| 'setPermissionReason'
	| 'stoppedAtPromptRef'
	| 'permissionOpenedAtRef'
	| 'trustShownAtRef'
	| 'scheduleRef'
	| 'saveSkillPrompt'
	| 'saveSkillPromptRef'
	| 'planPrompt'
	| 'planPromptRef'
	| 'scheduleReviewPrompt'
	| 'scheduleReviewPromptRef'
	| 'questionDialog'
	| 'questionDialogRef'
	| 'aside'
	| 'boxContentRef'
	| 'exitWithSummary'
	| 'notices'
	| 'disarmExit'
	| 'clearComposerRef'
	| 'armExit'
	| 'conversationGenRef'
	| 'hasUnsettledTurn'
	| 'externalEditorRequest'
	| 'resumeCommittedRef'
	| 'resetTranscript'
	| 'printLiveRowsBeforeClear'
	| 'pushMessage'
	| 'requestStopAllAgents'
	| 'takeAllPendingIntoBox'
	| 'saveFooterItems'
	| 'cyclePermissionMode'
	| 'runPluginEffect'
	| 'scheduleModelName'
	| 'closeScheduleScreen'
	| 'runScheduleScreen'
	| 'applyChoiceSelection'
	| 'trustListNotice'
	| 'entryShownAtRef'
	| 'entriesAnsweredRef'
	| 'sendCopyRequest'
	| 'answerEntry'
	| 'acceptTrust'
	| 'abandonActiveTurn'
	| 'resumeActiveTurn'
	| 'continueSpentAllowance'
	| 'toggleResumeScope'
	| 'toggleResumeOrder'
	| 'moves'
	| 'permissionAnswerOptions'
	| 'resolvePermission'
	| 'interruptTurn'
	| 'interruptWithRow'
	| 'resumeConversation'
	| 'restoreArchivedConversation'
	| 'recordDecisionAnswer'
	| 'runRewindChoice'
	| 'accountActionsRef'
	| 'composerHasDraftRef'
	| 'applyPermissionAnswer'
>

export function useAppKeys(app: AppKeysScope) {
	const { sidePane } = app
	const { ctx, setCtx, ctxRef, clipboard, terminal, fullscreenControl, fullscreenSearching } = app
	const { rightPaste, setMessages, setTranscriptScreen, readingScreen, scrollOpen } = app
	const { palDefinitionRef, state, phase, setPhase, startupInputRef, setStartupWaiting } = app
	const { session, permission, permissionReviewOffsetRef, permissionDetailsOpenRef } = app
	const { setPermissionDetailsOpen, setPermissionReviewOffset, permissionChoiceRef } = app
	const { setPermissionChoice, effortScopeRef, hypermodeRef, wakeLedgerRef, setJobSnapshot } = app
	const { backgroundJobs, timerSnapshot, setTimerSnapshot, shellRunRef } = app
	const { composerTakesEscapeRef, composerShortcutsOpenRef, setChecklistExpanded } = app
	const { setChecklistPinned, checklistOpenRef, settleAllRef, enqueueQueued, resumeQuery } = app
	const { setResumeQuery, resumeRenaming, setResumeRenaming, renamingRowRef } = app
	const { setResumeNotice, resumeList, resumeDeletingRef, setResumeDeleting } = app
	const { selectedResumeRef, setSelectedResume, setEditList, rewindRef, rewindGenRef } = app
	const { setRewindView, editCommittedRef, copyPicker, copyPickerRef } = app
	const { copyPickerCommittedRef, selectedCopyRef, setSelectedCopy, setCopyPicker } = app
	const { skillsManagerRef, setSkillsManager, pluginScreenRef, setPluginScreen } = app
	const { scheduleScreenRef, setScheduleScreen, providerSetup, choicePicker } = app
	const { choicePickerRef, setChoiceQuery, choiceQueryRef, choicePickerCommittedRef } = app
	const { selectedChoiceRef, setSelectedChoice, setChoicePicker, textPrompt, textPromptRef } = app
	const { setSessionWarnings, sessionWarningsRef, presetHostRef, configHostRef } = app
	const { configRowsRef, configParentRef, configReturnRef, keymapHostRef, hooksHostRef } = app
	const { accountLoginRef, sideChat, setComposerDraft, composerHasDraft, composerShell } = app
	const { composerSearchingRef, vimOwnsEscapeRef, handoffParkRef, setHandoffPark } = app
	const { limitHitsRef, autoResumeAttemptRef, limitTriesRef, signInAutoResumesRef } = app
	const { pausedTurnMayBeWaitingRef, selfMendingPauseRowRef, composerDraftTokenRef } = app
	const { cardGate, subagentsRef, workflowRunsRef, agentSurface, teamFoldedRef } = app
	const { railFocusRef, shellCountRef, setRailFocus, setDismissedAgents, railRowsRef } = app
	const { railWorkflowsRef, railJustFocusedRef, railChordRef, teamSnapRef } = app
	const { setTeamStopAsked, teamStopArmedRef, teamStopTimerRef, viewingAgentRef } = app
	const { viewRailRowsRef, setViewNotice, jobSurface, jobSurfaceRef } = app
	const { jobSurfaceCommittedRef, setJobSurface, agentSurfaceRef, agentSurfaceCommittedRef } = app
	const { setAgentSurface, openBackgroundTasks, activateRailRow, reviewChoiceInFlightRef } = app
	const { abortRef, admissionRef, pendingModelSwitchRef, lastKeyAtRef, previousSessionRef } = app
	const { permissionResolveRef, permissionRuleRef, setPermissionRule, permissionReasonRef } = app
	const { setPermissionReason, stoppedAtPromptRef, permissionOpenedAtRef, trustShownAtRef } = app
	const { scheduleRef, saveSkillPrompt, saveSkillPromptRef, planPrompt, planPromptRef } = app
	const { scheduleReviewPrompt, scheduleReviewPromptRef, questionDialog, questionDialogRef } = app
	const { aside, boxContentRef, exitWithSummary, notices, disarmExit, clearComposerRef } = app
	const { armExit, conversationGenRef, hasUnsettledTurn, externalEditorRequest } = app
	const { resumeCommittedRef, resetTranscript, printLiveRowsBeforeClear, pushMessage } = app
	const { requestStopAllAgents, takeAllPendingIntoBox, saveFooterItems } = app
	const { cyclePermissionMode, runPluginEffect, scheduleModelName, closeScheduleScreen } = app
	const { runScheduleScreen, applyChoiceSelection, trustListNotice, entryShownAtRef } = app
	const { entriesAnsweredRef, sendCopyRequest, answerEntry, acceptTrust, abandonActiveTurn } = app
	const { resumeActiveTurn, continueSpentAllowance, toggleResumeScope, toggleResumeOrder } = app
	const { moves, permissionAnswerOptions, resolvePermission, interruptTurn } = app
	const { interruptWithRow, resumeConversation, restoreArchivedConversation } = app
	const { recordDecisionAnswer, runRewindChoice, accountActionsRef, composerHasDraftRef } = app
	const { applyPermissionAnswer } = app

	const sideChatActive =
		sideChat !== null &&
		phase === 'ready' &&
		!readingScreen &&
		!fullscreenSearching &&
		!scrollOpen &&
		jobSurface === null &&
		permission === null &&
		saveSkillPrompt === null &&
		planPrompt === null &&
		questionDialog === null &&
		scheduleReviewPrompt === null &&
		textPrompt === null &&
		choicePicker === null &&
		copyPicker === null &&
		externalEditorRequest === null &&
		(agentSurface === null || viewingAgentRef.current !== null)

	useInput(
		(input, key) => {
			lastKeyAtRef.current = Date.now()
			terminalFocus.noteInput()
			if (sideChatActive || sidePane.takes(input, key)) return
			if (readingScreen || (scrollOpen && permission === null)) return
			// The fullscreen search line owns typed keys; only Esc (closes it) and
			// Ctrl+C (interrupt) stay the App's.
			if (fullscreenSearching && !key.escape && !isAction('app:interrupt', input, key)) return
			// The save-skill screen owns its keys, Esc and Ctrl+C included: neither
			// may interrupt the turn that is waiting on its answer. A permission
			// request (an agent's, say) takes the screen over it and gets the keys.
			if (
				(saveSkillPromptRef.current ||
					planPromptRef.current ||
					questionDialogRef.current ||
					scheduleReviewPromptRef.current) &&
				permission === null
			)
				return
			if (aside.expandedRef.current && !isAction('app:interrupt', input, key)) return
			// Esc while a message waits for the start: it stays unsent and goes back in the box.
			if (key.escape && startupInputRef.current.has()) {
				const waiting = startupInputRef.current.take()
				setStartupWaiting(false)
				if (waiting) {
					composerDraftTokenRef.current += 1
					setComposerDraft({
						token: composerDraftTokenRef.current,
						...boxLine(waiting.value, waiting.meta),
						...(waiting.attachments && waiting.attachments.length > 0
							? { attachments: [...waiting.attachments] }
							: {}),
					})
				}
				return
			}
			// Startup has refused admission, so there is no draft or active turn to
			// protect with the ready screen's two-press exit ladder.
			if (phase === 'unhealthy') {
				if (key.escape || isAction('app:interrupt', input, key)) exitWithSummary()
				return
			}
			// The provider picker owns its own keyboard — arrows, digits, enter,
			// esc and the typed-key screen are all its business. Ctrl+C is not: it
			// is the one key that must work on every screen, and this handler used
			// to be switched off for the whole picker phase. Ink runs with
			// `exitOnCtrlC: false` and raw mode means the tty raises no SIGINT, so
			// nothing else was going to answer it.
			//
			// One press, not the two the ready screen asks for. The ladder works by
			// printing "press again" into the transcript, and the transcript is not
			// rendered during the picker — so the old behaviour was not quite "the
			// key is dead" but the worse "the first press does something invisible
			// and the second exits", with nothing on screen naming either.
			if (phase === 'picker') {
				if (isAction('app:interrupt', input, key)) exitWithSummary()
				return
			}
			// The rewind dialog owns the keyboard while open.
			if (phase === 'edit') {
				if (editCommittedRef.current) return
				const view = rewindRef.current
				const closeRewind = () => {
					rewindGenRef.current += 1
					setEditList([])
					setRewindView(null)
					setPhase('ready')
				}
				if (!view) {
					closeRewind()
					return
				}
				if (isAction('app:interrupt', input, key) && !view.state.busy) {
					closeRewind()
					return
				}
				const step = rewindKey(view.state, input, key, {
					rows: view.rows,
					canSummarize: Boolean(session?.compactRange),
				})
				if (step.effect?.kind === 'close') {
					closeRewind()
					return
				}
				if (step.state !== view.state) setRewindView({ ...view, state: step.state })
				if (step.effect?.kind === 'choose') {
					void runRewindChoice(step.effect.row, step.effect.option, step.effect.context)
				}
				return
			}
			// Resume picker owns the keyboard while open.
			if (phase === 'resume' || phase === 'unarchive') {
				// Once a conversation is being read, the keyboard does nothing here.
				// The choice is already being acted on; a second Enter would start a
				// second read and an Esc would hand back a screen that is about to be
				// replaced regardless.
				if (resumeCommittedRef.current) return
				if (moves.questionKey(input, key)) return
				// A preview still being read is for the row that was highlighted when it was asked.
				if (!(key.ctrl && input === 't')) moves.giveUpPreview()
				// A name being typed owns the keys until it is saved or put away.
				if (resumeRenaming !== null) {
					if (key.escape || isAction('app:interrupt', input, key)) setResumeRenaming(null)
					else if (key.return) {
						// The row the name was asked for, though the list may have been reordered since.
						const target = renamingRowRef.current
						const value = resumeRenaming
						setResumeRenaming(null)
						if (target) void moves.rename(target, value)
					} else {
						const next = editLine(resumeRenaming, { ...key, input })
						if (next !== null) setResumeRenaming(next)
					}
					return
				}
				// The key after ctrl+x answers it: ctrl+x again deletes, anything else keeps.
				const deleting = resumeDeletingRef.current
				if (deleting !== null) {
					setResumeDeleting(null)
					const target = resumeList[selectedResumeRef.current]
					if (key.ctrl && input === 'x' && target?.id === deleting) void moves.remove(target)
					return
				}
				if (key.ctrl && input === 'x') {
					const target = resumeList[selectedResumeRef.current]
					if (!target) return
					if (palDefinitionRef.current) {
						setResumeNotice('A Pal conversation cannot be deleted here.')
						return
					}
					setResumeNotice(undefined)
					setResumeDeleting(target.id)
					return
				}
				if (phase === 'resume' && key.ctrl && input === 'a') {
					void toggleResumeScope()
					return
				}
				if (phase === 'resume' && key.ctrl && input === 'r') {
					const target = resumeList[selectedResumeRef.current]
					if (!target) return
					setResumeNotice(undefined)
					renamingRowRef.current = target
					setResumeRenaming(target.named ? target.title : '')
					return
				}
				if (phase === 'resume' && key.ctrl && (input === 'g' || input === 'o')) {
					const target = resumeList[selectedResumeRef.current]
					if (!target) return
					setResumeNotice(undefined)
					void (input === 'g' ? moves.archive(target) : moves.fork(target))
					return
				}
				if (key.ctrl && input === 't') {
					const target = resumeList[selectedResumeRef.current]
					if (target) void moves.openPreview(target)
					return
				}
				if (key.leftArrow || key.rightArrow) {
					void toggleResumeOrder()
					return
				}
				if (key.home || key.end || key.pageUp || key.pageDown) {
					setSelectedResume((index) =>
						moveSelection(
							index,
							resumeList.length,
							key.home ? 'first' : key.end ? 'last' : key.pageUp ? 'previous-page' : 'next-page',
						),
					)
				} else if (key.upArrow)
					setSelectedResume((index) => moveSelection(index, resumeList.length, 'previous'))
				else if (key.downArrow)
					setSelectedResume((index) => moveSelection(index, resumeList.length, 'next'))
				else if (key.return) {
					const conv = resumeList[selectedResumeRef.current]
					if (conv?.folder !== undefined) {
						moves.openOtherRow(conv)
						return
					}
					if (conv)
						void (phase === 'unarchive'
							? restoreArchivedConversation(conv)
							: resumeConversation(conv))
				} else if (key.escape || isAction('app:interrupt', input, key)) {
					setPhase('ready')
				} else {
					// Anything else typed narrows the list.
					const next = editLine(resumeQuery, { ...key, input })
					if (next !== null) {
						setResumeQuery(next)
						setResumeNotice(undefined)
						setSelectedResume(0)
					}
				}
				return
			}
			// One new or changed hook or tool server at a time. Leaving it is never an approval.
			if (phase === 'review') {
				const ch = input.toLowerCase()
				// Ctrl+C leaves, as on the trust screen; Esc starts without what was not answered.
				if (isAction('app:interrupt', input, key)) {
					exitWithSummary()
					return
				}
				if (key.escape) {
					answerEntry('later')
					return
				}
				// A key already on its way when the question appeared answers nothing.
				if (!consentPress(entryShownAtRef, Date.now())) return
				if (ch === 'y') answerEntry('run')
				else if (ch === 'x') answerEntry('off')
				else if (ch === 'n' || key.return) answerEntry('next')
				return
			}
			// Trust gate owns the keyboard until the folder is trusted or we exit.
			if (phase === 'trust') {
				const ch = input.toLowerCase()
				if (moves.trustKey(input, key)) return
				// Refusal answers on the first press and is never deferred. It only
				// exits: nothing is written, nothing has run, and a relaunch costs a
				// second — so an accidental refusal is the recoverable direction,
				// and making the escape hatch hesitate on the program's first screen
				// would read as a hang.
				if (ch === 'n' || key.escape || isAction('app:interrupt', input, key)) {
					exitWithSummary()
					return
				}
				// Enter is deliberately NOT trust, for the reason it is not approval
				// at the tool prompt — and more so here. The operator reached this
				// screen by typing `namzu` and pressing Enter, so a key repeat or an
				// impatient second press arrives while the gate is still painting;
				// this is the one moment in the program where an in-flight Enter is
				// close to expected. And the decision is durable: `acceptTrust`
				// writes the folder into `~/.namzu/trust.json`, which covers every
				// subfolder, so a stray keystroke grants standing permission to a
				// whole tree rather than to one call.
				if (!consentPress(trustShownAtRef, Date.now())) return
				if (ch === 'y') acceptTrust()
				// Offered only while the list cannot be read: a new list with this folder in it.
				else if (ch === 's' && trustListNotice !== undefined) acceptTrust(true)
				// The focus rests on the exit choice, so a deliberate Enter exits. It
				// can only leave: the in-flight Enter above is still ignored, and
				// nothing here grants trust.
				else if (key.return) exitWithSummary()
				return
			}
			// A pending permission prompt owns the keyboard: y/n/a decide it.
			if (permissionResolveRef.current) {
				const ch = input.toLowerCase()
				// A refusal being typed owns the keys until it is sent or put away.
				// Sending it is a refusal, so it is never held back by the settle window.
				const typing = permissionReasonRef.current
				if (typing !== null) {
					if (isAction('app:interrupt', input, key)) {
						interruptTurn(true)
						return
					}
					if (key.escape) {
						setPermissionReason(null)
						return
					}
					if (key.return) {
						const refusal = noWithReason(typing)
						if (refusal) resolvePermission(refusal)
						return
					}
					if (key.backspace || key.delete) {
						setPermissionReason(Array.from(typing).slice(0, -1).join(''))
						return
					}
					if (!key.ctrl && !key.meta && !key.tab && !key.upArrow && !key.downArrow) {
						setPermissionReason(appendTypedReason(typing, input))
					}
					return
				}
				// On the answer with the rule's field, what is typed writes in it. The keys that move
				// between answers, page the review, answer and stop keep their meaning.
				const inField =
					permission &&
					!key.escape &&
					!key.return &&
					!key.tab &&
					!key.upArrow &&
					!key.downArrow &&
					!key.pageUp &&
					!key.pageDown &&
					!key.home &&
					!key.end &&
					!isAction('app:interrupt', input, key)
						? permissionAnswers(permission.toolCalls, permissionAnswerOptions(permission))[
								permissionChoiceRef.current
							]?.rule
						: undefined
				// Every press that is not a refusal counts against the settle window: keys that keep
				// coming start it again, so typing into the message box cannot reach an approval. In
				// the rule's field `n` is a letter like any other.
				const mayGrant =
					isAction('app:interrupt', input, key) ||
					(ch === 'n' && !inField) ||
					key.escape ||
					consentPress(permissionOpenedAtRef, Date.now())
				if (inField) {
					const draft = permissionRuleRef.current ?? {
						value: inField.text,
						cursor: inField.text.length,
					}
					const next = editRuleDraft(draft, input, key)
					if (next) setPermissionRule(next)
					return
				}
				if (permission && ch === 'd') {
					setPermissionReviewOffset(0)
					setPermissionDetailsOpen(!permissionDetailsOpenRef.current)
					return
				}
				if (permission && (key.upArrow || key.downArrow)) {
					const current = permissionChoiceRef.current
					const last =
						permissionAnswers(permission.toolCalls, permissionAnswerOptions(permission)).length - 1
					const next = key.upArrow ? Math.max(0, current - 1) : Math.min(last, current + 1)
					setPermissionChoice(next as PermissionChoice)
					return
				}
				if (permission && (key.pageUp || key.pageDown || key.home || key.end)) {
					const answerCount = permissionAnswers(
						permission.toolCalls,
						permissionAnswerOptions(permission),
					).length
					const pageRows = Math.max(
						1,
						reviewPageRows(permission.toolCalls, terminal.rows, answerCount),
					)
					const count = permissionReviewRows(
						permissionReviewSource({
							summary: permission.summary,
							review: permission.review,
							detailsOpen: permissionDetailsOpenRef.current,
							single: permission.toolCalls.length === 1,
							columns: terminal.columns,
							pageRows,
						}),
						terminal.columns,
					).length
					const maxOffset = Math.max(0, count - pageRows)
					const current = Math.min(permissionReviewOffsetRef.current, maxOffset)
					const next = key.home
						? 0
						: key.end
							? maxOffset
							: key.pageUp
								? Math.max(0, current - pageRows)
								: Math.min(maxOffset, current + pageRows)
					setPermissionReviewOffset(next)
					return
				}
				// Refusing is never deferred or gated — it is the direction a
				// mistake is recoverable in, so it answers on the first press.
				if (isAction('app:interrupt', input, key)) {
					// At a question of the person's own turn, Ctrl+C ends like a plain No:
					// the kernel settles every call and the turn closes with one row.
					if (permission && endsTurnOnNo(permission)) {
						// Not an answer to the question: the rows for these calls say so.
						for (const call of permission.toolCalls) stoppedAtPromptRef.current.add(call.id)
						resolvePermission(plainNo(true))
						return
					}
					interruptWithRow(true)
					return
				}
				const noDecision = permission ? plainNo(endsTurnOnNo(permission)) : plainNo(false)
				if (ch === 'n' || key.escape) {
					// The person's own No is recorded as theirs, so the step reads "You declined
					// this" and not the refusal text the model was given.
					resolvePermission(noDecision)
					return
				}
				const answers = permission
					? permissionAnswers(permission.toolCalls, permissionAnswerOptions(permission))
					: []
				// Tab on the No row opens the person's own words for this one call.
				if (key.tab && !key.shift) {
					if (answers[permissionChoiceRef.current]?.kind === 'reject') setPermissionReason('')
					return
				}
				// Every approval waits out the settle window: `y`, `a`, a digit and
				// Enter alike. Enter confirms the answer the cursor is on, which
				// opens on "Yes" — the prompt an operator knows from elsewhere — so
				// the window is what stands between an in-flight Enter and a call
				// the operator never looked at. Refusals above never wait.
				if (!mayGrant) return
				// The answers on screen, so a digit or Enter means what it is next
				// to: a batch-only prompt (a scheduled run) has no "allow all", and
				// neither its `a` nor a `3` answers it.
				const numbered = /^[1-9]$/.test(ch) ? Number(ch) - 1 : null
				const chosen = key.return ? permissionChoiceRef.current : numbered
				// Shift+Tab is the "accept edits" answer where one is offered.
				const answer =
					key.tab && key.shift
						? answers.find((candidate) => candidate.kind === 'approve-edits')
						: ch === 'y'
							? answers[0]
							: chosen !== null
								? answers[chosen]
								: undefined
				if (!answer) return
				applyPermissionAnswer(answer, noDecision)
				return
			}
			// The Background dialog lists this AgentSession's commands and monitors and
			// this conversation's subagents. Consent always takes precedence above; the
			// composer stays mounted but hidden below.
			const shellView = jobSurfaceRef.current
			if (shellView) {
				if (shellView.ownerSession !== session) {
					setJobSurface(null)
					return
				}
				// The Return that submitted /tasks must not also inspect or stop a
				// row before the new screen has painted.
				if (jobSurfaceCommittedRef.current !== shellView) return
				if (isAction('app:interrupt', input, key)) {
					setJobSurface(null)
					return
				}
				const entries = listedBackgroundRows(
					backgroundJobs,
					subagentsRef.current,
					timerSnapshot,
					Date.now(),
					shellView.detailKey,
				)
				// A selected row that has left the list is not a selection: the panel draws the first row listed, so keys act on that one.
				const selectedId =
					shellView.detailKey ??
					(entries.some((entry) => entry.key === shellView.selectedKey)
						? shellView.selectedKey
						: entries[0]?.key)
				const selectedEntry = entries.find((entry) => entry.key === selectedId)
				if (shellView.detailKey) {
					// Detail: ← goes back to the list; esc, enter and space close the dialog.
					if (key.leftArrow) {
						setJobSurface({ ...shellView, detailKey: null, tailOffset: 0, notice: undefined })
						return
					}
					if (key.escape || key.return || input === ' ') {
						setJobSurface(null)
						return
					}
				} else if (key.escape) {
					setJobSurface(null)
					return
				}
				if (input.toLowerCase() === 'x' && selectedEntry && isRowRunning(selectedEntry)) {
					if (selectedEntry.kind === 'timer') {
						// The same timer the model's timer_cancel reaches: it is gone from timer_list too.
						const id = selectedEntry.timer.id
						const scheduler = scheduleRef.current?.timers
						if (!scheduler) return
						void scheduler.cancel(id).then((found) => {
							const current = jobSurfaceRef.current
							if (!current || current.ownerSession !== shellView.ownerSession) return
							const left = scheduler.list()
							setTimerSnapshot(left)
							const remaining = listedBackgroundRows(
								backgroundJobs,
								subagentsRef.current,
								left,
								Date.now(),
							)
							setJobSurface({
								...current,
								detailKey: null,
								selectedKey: remaining.some((row) => row.key === current.selectedKey)
									? current.selectedKey
									: (remaining[0]?.key ?? null),
								notice: found ? 'Timer cancelled.' : 'That timer had already fired.',
							})
						})
						return
					}
					if (selectedEntry.kind === 'agent') {
						// The row moves to Completed by itself once the child reports its end.
						session?.stopSubagent?.(selectedEntry.agent.viewId)
						return
					}
					const selectedJob = selectedEntry.job
					if (!session?.stopJob || shellView.busyJobId) return
					const owner = session
					const stopJob = owner.stopJob
					if (!stopJob) return
					setJobSurface({
						...shellView,
						busyJobId: selectedJob.id,
						notice: undefined,
					})
					void stopJob(selectedJob.id).then(
						(result) => {
							if (previousSessionRef.current !== owner) return
							setJobSnapshot({
								ownerSession: owner,
								jobs: owner.jobs?.() ?? [],
							})
							const current = jobSurfaceRef.current
							if (current?.busyJobId === selectedJob.id)
								setJobSurface({
									...current,
									busyJobId: undefined,
									notice:
										result.status === 'killed'
											? 'Stopped.'
											: result.status === 'exited'
												? `Already finished (exit code ${result.exitCode ?? '?'}).`
												: 'The stop request did not finish.',
								})
						},
						(error) => {
							if (previousSessionRef.current !== owner) return
							const current = jobSurfaceRef.current
							if (current?.busyJobId === selectedJob.id)
								setJobSurface({
									...current,
									busyJobId: undefined,
									notice: explainFailure(error, 'Could not stop the command.'),
								})
						},
					)
					return
				}
				if (shellView.detailKey && selectedEntry?.kind === 'job') {
					let output: BackgroundJobOutput | undefined
					try {
						output = session?.readJob?.(selectedEntry.job.id)
					} catch {
						output = undefined
					}
					const max = maxBackgroundJobTailOffset(
						output,
						terminal.rows,
						Math.max(1, terminal.columns - SCREEN_MARGIN),
					)
					const page = backgroundJobOutputPageSize(terminal.rows)
					const offset = Math.min(shellView.tailOffset, max)
					const next =
						key.home || input === 'g'
							? max
							: key.end || input === 'G'
								? 0
								: key.pageUp
									? Math.min(max, offset + page)
									: key.pageDown
										? Math.max(0, offset - page)
										: key.upArrow
											? Math.min(max, offset + 1)
											: key.downArrow
												? Math.max(0, offset - 1)
												: null
					if (next !== null)
						setJobSurface({
							...shellView,
							tailOffset: next,
							notice: undefined,
						})
					return
				}
				if (key.return && selectedEntry) {
					if (selectedEntry.kind === 'timer') {
						// The whole prompt is read in the detail view; the list row cuts it short.
						setJobSurface({
							...shellView,
							selectedKey: selectedEntry.key,
							detailKey: selectedEntry.key,
							tailOffset: 0,
							notice: undefined,
						})
						return
					}
					if (selectedEntry.kind === 'agent') {
						// A subagent opens in the transcript view the agents rail uses.
						setJobSurface(null)
						setAgentSurface({
							kind: 'transcript',
							selectedPhaseId: selectedEntry.agent.phaseId,
							selectedId: selectedEntry.agent.viewId,
							returnFocus: 'agents',
							tailOffset: 0,
						})
						return
					}
					setJobSurface({
						...shellView,
						selectedKey: selectedEntry.key,
						detailKey: selectedEntry.key,
						tailOffset: 0,
						notice: undefined,
					})
					return
				}
				if (key.home || key.end || key.pageUp || key.pageDown || key.upArrow || key.downArrow) {
					const current = Math.max(
						0,
						entries.findIndex((entry) => entry.key === shellView.selectedKey),
					)
					const page = backgroundJobsPageSize(terminal.rows)
					const next = key.home
						? 0
						: key.end
							? entries.length - 1
							: key.pageUp
								? Math.max(0, current - page)
								: key.pageDown
									? Math.min(entries.length - 1, current + page)
									: key.upArrow
										? Math.max(0, current - 1)
										: Math.min(entries.length - 1, current + 1)
					const entry = entries[next]
					if (entry)
						setJobSurface({
							...shellView,
							selectedKey: entry.key,
							notice: undefined,
						})
				}
				return
			}
			// The active child count already advertises this key beside Working.
			// Open the same retained cockpit as `/agent`; Enter then drills into a
			// child's transcript. Keep the shortcut below consent so it can never
			// hide an approval that owns the keyboard.
			// The agents rail owns the arrows, Enter, x and Esc while it is focused.
			// Any other key hands the keyboard back to the composer.
			const railTarget = railFocusRef.current
			if (railTarget !== null && railJustFocusedRef.current) return
			if (railTarget !== null) {
				const rows = railRowsRef.current
				const flows = railWorkflowsRef.current
				const chordPending = railChordRef.current
				railChordRef.current = null
				// `main` (only beside agent rows), then the agents, then the workflows:
				// the order they are drawn in.
				const ids = [
					...(shellCountRef.current > 0 ? [SHELLS_FOCUS] : []),
					...(railShowsMain(
						rows.length + (teamFoldedRef.current > 0 ? 1 : 0),
						viewingAgentRef.current,
					)
						? ['main']
						: []),
					...rows.map((agent) => agent.viewId),
					...(teamFoldedRef.current > 0 ? [TEAM_IDLE_FOLD_FOCUS] : []),
					...flows.map((f) => f.focusId),
				]
				const at = Math.max(0, ids.indexOf(railTarget))
				const selected = rows.find((agent) => agent.viewId === railTarget)
				const selectedWorkflow = flows.find((flow) => flow.focusId === railTarget)
				if (
					ids.length === 0 ||
					(ids.length === 1 && ids[0] === 'main' && viewingAgentRef.current === null) ||
					(agentSurfaceRef.current && viewingAgentRef.current === null)
				) {
					setRailFocus(null)
				} else if (key.escape) {
					setRailFocus(null)
					return
				} else if (isChordLead(input, key)) {
					railChordRef.current = { input, key }
					return
				} else if (chordPending && isChordAction('chat:killAgents', input, key, chordPending)) {
					// Background agents only; workflows are stopped one at a time with `x`.
					requestStopAllAgents()
					return
				} else if ((key.leftArrow || key.rightArrow) && !key.ctrl && !key.meta && !key.shift) {
					// The footer's items are the tasks (the shell pill, `main` and the agents) and the
					// workflows: → goes to the first workflow, ← back to the first task. Neither leaves
					// the rows; Esc does.
					const inWorkflows = flows.some((flow) => flow.focusId === railTarget)
					if (key.rightArrow && !inWorkflows && flows[0]) setRailFocus(flows[0].focusId)
					else if (key.leftArrow && inWorkflows && ids.length > flows.length)
						setRailFocus(ids[0] ?? null)
					return
				} else if (railStep(input, key) !== undefined) {
					const step = railStep(input, key)
					if (step === -1 && at === 0) {
						// Up from the first stop hands the keyboard back to the box; the
						// draft and caret are untouched because the composer never lost them.
						setRailFocus(null)
						return
					}
					if (step === 1 && at === ids.length - 1 && railTarget === SHELLS_FOCUS) {
						// Nothing follows the shell pill: Down opens what Enter would.
						setRailFocus(null)
						openBackgroundTasks()
						return
					}
					const index = at + (step ?? 0)
					setRailFocus(ids[Math.max(0, Math.min(ids.length - 1, index))] ?? ids[0] ?? null)
					return
				} else if (key.return) {
					activateRailRow(railTarget)
					return
				} else if (input === 'x' && !key.ctrl && !key.meta) {
					if (selectedWorkflow) {
						if (railWorkflowActionFor(selectedWorkflow) === 'stop') {
							if (selectedWorkflow.runId !== undefined) {
								// A run is stopped as a whole: queued agents never start.
								session?.workflows?.stop(selectedWorkflow.runId)
								return
							}
							// Every member still going is stopped the way `x` on its own
							// row would; the row settles by itself as they report their end.
							for (const member of selectedWorkflow.agents) {
								if (!['completed', 'failed', 'cancelled'].includes(member.status)) {
									session?.stopSubagent?.(member.viewId)
								}
							}
						} else {
							setDismissedAgents((current) => new Set(current).add(selectedWorkflow.focusId))
							setRailFocus(ids[at + 1] ?? ids[at - 1] ?? null)
						}
						return
					}
					if (!selected) return
					const teammate = teamSnapRef.current.members.find((m) => m.viewId === selected.viewId)
					if (teammate && railActionFor(selected, teammate) === 'stop') {
						// A teammate is a long-lived member, so stopping it asks once more: the same key again.
						if (teamStopStep(teamStopArmedRef.current, selected.viewId, Date.now()) === 'ask') {
							teamStopArmedRef.current = { viewId: selected.viewId, at: Date.now() }
							setTeamStopAsked(selected.viewId)
							if (teamStopTimerRef.current) clearTimeout(teamStopTimerRef.current)
							teamStopTimerRef.current = setTimeout(() => {
								teamStopArmedRef.current = null
								setTeamStopAsked(null)
							}, TEAM_STOP_CONFIRM_MS)
							return
						}
						teamStopArmedRef.current = null
						setTeamStopAsked(null)
						session?.stopSubagent?.(selected.viewId)
					} else if (railActionFor(selected, teammate) === 'stop') {
						// The row turns into a finished one by itself once the child
						// reports its end; nothing else to update here.
						session?.stopSubagent?.(selected.viewId)
					} else {
						setDismissedAgents((current) => new Set(current).add(selected.viewId))
						setRailFocus(ids[at + 1] ?? ids[at - 1] ?? null)
					}
					return
				} else {
					setRailFocus(null)
					// The key that leaves the rail is not lost: a character goes to the
					// input box, so a command can be typed without pressing Esc first.
					const typed = railTypedText(input, key)
					if (typed !== undefined) {
						if (!composerHasDraftRef.current) {
							composerDraftTokenRef.current += 1
							setComposerDraft({
								token: composerDraftTokenRef.current,
								text: typed,
							})
						}
						return
					}
				}
			}
			// The shortcut being recorded may be this very key.
			if (
				choicePickerRef.current?.kind !== 'keymap-capture' &&
				isAction('app:toggleTodos', input, key)
			) {
				const next = !checklistOpenRef.current
				setChecklistExpanded(next)
				setChecklistPinned(next)
				// Saved like the other display choices; a file that cannot be written
				// still leaves the checklist as pressed for this run.
				try {
					setUserConfigValue(['tui', 'showExpandedTodos'], next)
				} catch {}
				return
			}
			// Child observation owns navigation, but never outranks consent: the
			// permission branch above preempts it if a child or parent call asks.
			const agentView = agentSurfaceRef.current
			if (agentView) {
				// The Return that opened `/agent` cannot also drill into the
				// highlighted child before the list has appeared on screen.
				if (agentSurfaceCommittedRef.current !== agentView) return
				const agents = subagentsRef.current
				if (agentView.kind === 'cockpit') {
					const workflows = agentWorkflows(agents, workflowRunsRef.current)
					const workflowIndex = Math.max(
						0,
						workflows.findIndex((workflow) =>
							workflow.phases.some((phase) => phase.id === agentView.selectedPhaseId),
						),
					)
					const workflow = workflows[workflowIndex]
					const phases = workflow?.phases ?? []
					const phaseIndex = Math.max(
						0,
						phases.findIndex((phase) => phase.id === agentView.selectedPhaseId),
					)
					const phase = phases[phaseIndex]
					const phaseAgents = phase?.agents ?? []
					const agentIndex = Math.max(
						0,
						phaseAgents.findIndex((agent) => agent.viewId === agentView.selectedId),
					)
					const selected = phaseAgents[agentIndex]
					// A phase a workflow declared that nothing has started in has no
					// agent: it can be looked at, not drilled into.
					if (!phase || (!selected && workflow?.runId === undefined)) {
						setAgentSurface(null)
						return
					}
					const hasPhaseLevel = workflow ? cockpitEntryFocus(workflow) === 'phases' : false
					if (isAction('app:interrupt', input, key) || input.toLowerCase() === 'q') {
						setAgentSurface(null)
						return
					}
					if (key.escape) {
						if (agentView.railReturn !== undefined) {
							// Opened from a workflow row: one step up inside the workflow,
							// then back to the row — never out to the list of workflows.
							if (agentView.focus === 'agents' && hasPhaseLevel) {
								setAgentSurface({ ...agentView, focus: 'phases' })
								return
							}
							// Closing hands the keyboard back to the message box, as the
							// view replaced it while open.
							setAgentSurface(null)
							setRailFocus(null)
							return
						}
						if (agentView.focus === 'agents' && hasPhaseLevel) {
							setAgentSurface({ ...agentView, focus: 'phases' })
							return
						}
						setAgentSurface(
							workflows.length > 1 && agentView.focus !== 'workflows'
								? { ...agentView, focus: 'workflows' }
								: null,
						)
						return
					}
					// Left walks one level up, as Esc does, and closes the view at the top.
					if (key.leftArrow) {
						if (agentView.focus === 'agents' && hasPhaseLevel) {
							setAgentSurface({ ...agentView, focus: 'phases' })
						} else if (agentView.focus !== 'workflows') {
							if (agentView.railReturn !== undefined) {
								setAgentSurface(null)
								setRailFocus(null)
							} else if (workflows.length > 1) {
								setAgentSurface({ ...agentView, focus: 'workflows' })
							} else {
								setAgentSurface(null)
							}
						} else {
							setAgentSurface(null)
						}
						return
					}
					// `x` stops what the level lists: the whole workflow on the phases,
					// the one agent on its agents.
					if (input === 'x' && !key.ctrl && !key.meta && agentView.focus !== 'workflows') {
						if (workflow?.runId !== undefined) {
							// A run: the phases level stops the whole run, an agent's level
							// skips that one agent and the script goes on without it.
							if (agentView.focus === 'phases') session?.workflows?.stop(workflow.runId)
							else if (selected?.workflowAgentIndex !== undefined)
								session?.workflows?.skipAgent(workflow.runId, selected.workflowAgentIndex)
							return
						}
						const targets = agentView.focus === 'phases' ? (workflow?.agents ?? []) : [selected]
						for (const member of targets) {
							if (!member) continue
							if (!['completed', 'failed', 'cancelled'].includes(member.status)) {
								session?.stopSubagent?.(member.viewId)
							}
						}
						return
					}
					if (key.rightArrow || key.return) {
						if (agentView.focus === 'workflows') {
							setAgentSurface({
								...agentView,
								focus: workflow ? cockpitEntryFocus(workflow) : 'agents',
							})
							return
						}
						if (agentView.focus === 'phases') {
							setAgentSurface({ ...agentView, focus: 'agents' })
							return
						}
						if (!selected) return
						setAgentSurface({
							kind: 'transcript',
							selectedPhaseId: phase.id,
							selectedId: selected.viewId,
							returnFocus: agentView.focus,
							tailOffset: 0,
							...(agentView.railReturn !== undefined ? { railReturn: agentView.railReturn } : {}),
						})
						return
					}
					// `j` and `k` move as Down and Up do; Space closes the view.
					const plainJ = input === 'j' && !key.ctrl && !key.meta
					const plainK = input === 'k' && !key.ctrl && !key.meta
					if (input === ' ' && !key.ctrl && !key.meta) {
						setAgentSurface(null)
						return
					}
					if (
						key.home ||
						key.end ||
						key.pageUp ||
						key.pageDown ||
						key.upArrow ||
						key.downArrow ||
						plainJ ||
						plainK
					) {
						const movement = key.home
							? 'first'
							: key.end
								? 'last'
								: key.pageUp
									? 'previous-page'
									: key.pageDown
										? 'next-page'
										: key.upArrow || plainK
											? 'previous'
											: 'next'
						if (agentView.focus === 'workflows') {
							const next = moveSelection(
								workflowIndex,
								workflows.length,
								movement,
								agentWorkflowPageSize(terminal.rows),
							)
							const targetPhase = workflows[next]?.phases[0]
							const targetAgent = targetPhase?.agents[0]
							if (targetPhase && (targetAgent || workflows[next]?.runId !== undefined)) {
								setAgentSurface({
									...agentView,
									selectedPhaseId: targetPhase.id,
									selectedId: targetAgent?.viewId ?? '',
								})
							}
						} else if (agentView.focus === 'phases') {
							const next = moveSelection(
								phaseIndex,
								phases.length,
								movement,
								agentPhasePageSize(terminal.rows, agentCockpitIsWide(terminal.columns)),
							)
							const targetPhase = phases[next]
							const targetAgent = targetPhase?.agents[0]
							if (targetPhase && (targetAgent || workflow?.runId !== undefined)) {
								setAgentSurface({
									...agentView,
									selectedPhaseId: targetPhase.id,
									selectedId: targetAgent?.viewId ?? '',
								})
							}
						} else {
							const next = moveSelection(
								agentIndex,
								phaseAgents.length,
								movement,
								agentPickerPageSize(terminal.rows, agentCockpitIsWide(terminal.columns)),
							)
							const target = phaseAgents[next]
							if (target) setAgentSurface({ ...agentView, selectedId: target.viewId })
						}
					}
					return
				}

				const selected = agents.find((agent) => agent.viewId === agentView.selectedId)
				if (!selected) {
					setAgentSurface(null)
					return
				}

				if (viewingAgentRef.current === selected.viewId) {
					// Viewing: the main composer is live and owns the typing, so only
					// the keys it does not use are read here.
					//
					// Esc on a running agent stops it and stays in the view; on one that
					// has ended it goes back to the conversation (its row lingers, the
					// draft stays in the composer). Ctrl+C never ends the agent: it
					// clears what is typed, else goes back, and interrupts the
					// conversation's own turn too if one is running.
					if (key.escape) {
						// Esc leaves a teammate's transcript for the lead's; it never stops a member of the team.
						const teammate = teamSnapRef.current.members.find((m) => m.viewId === selected.viewId)
						if (!teammate && railActionFor(selected) === 'stop') {
							session?.stopSubagent?.(selected.viewId)
							return
						}
						// A working teammate has its turn cut short and stays on the team; the next Esc, once it is idle, goes back.
						if (teammate?.state === 'working' && session?.interruptTeammate?.(selected.viewId)) {
							setViewNotice(undefined)
							return
						}
						setAgentSurface(null)
						setViewNotice(undefined)
						return
					}
					if (isAction('app:interrupt', input, key)) {
						if (!abortRef.current && clearComposerRef.current?.()) return
						setAgentSurface(null)
						setViewNotice(undefined)
						if (abortRef.current) interruptWithRow(true)
						return
					}
					if (key.pageUp || key.pageDown || key.home || key.end) {
						const rows = agentViewPageRows(terminal.rows, viewRailRowsRef.current)
						const max = maxAgentViewTailOffset(
							selected,
							rows,
							Math.max(1, terminal.columns - SCREEN_MARGIN),
							teamSnapRef.current.members.some((m) => m.viewId === selected.viewId)
								? {
										name: '',
										hint: teamViewEscHint(
											teamSnapRef.current.members.find((m) => m.viewId === selected.viewId)?.state,
										),
									}
								: undefined,
						)
						const offset = Math.min(agentView.tailOffset, max)
						const next = key.home
							? max
							: key.end
								? 0
								: key.pageUp
									? Math.min(max, offset + rows)
									: Math.max(0, offset - rows)
						setAgentSurface({ ...agentView, tailOffset: next })
						return
					}
					// Everything else belongs to the composer and the rail below.
				} else {
					if (
						(!agentView.composing && input.toLowerCase() === 'q') ||
						isAction('app:interrupt', input, key)
					) {
						setAgentSurface(null)
						return
					}
					if (key.escape && agentView.fromRail) {
						setAgentSurface(null)
						setRailFocus(selected.viewId)
						return
					}
					if (key.escape) {
						setAgentSurface({
							kind: 'cockpit',
							selectedPhaseId: agentView.selectedPhaseId,
							selectedId: selected.viewId,
							focus: agentView.returnFocus,
							...(agentView.railReturn !== undefined ? { railReturn: agentView.railReturn } : {}),
						})
						return
					}
					if (key.tab && key.shift) {
						cyclePermissionMode()
						return
					}
					if (key.home || key.end || key.pageUp || key.pageDown || key.upArrow || key.downArrow) {
						// Reserving the replayed banner's row here too keeps one PgDn a
						// screenful of what is actually visible.
						const historyRows = terminal.rows
						const page = agentTranscriptPageSize(historyRows, selected.replayed ? 1 : 0)
						const max = maxAgentTranscriptTailOffset(selected, historyRows, terminal.columns)
						const offset = Math.min(agentView.tailOffset, max)
						const next = key.home
							? max
							: key.end
								? 0
								: key.pageUp
									? Math.min(max, offset + page)
									: key.pageDown
										? Math.max(0, offset - page)
										: key.upArrow
											? Math.min(max, offset + 1)
											: Math.max(0, offset - 1)
						setAgentSurface({ ...agentView, tailOffset: next })
					}
					return
				}
			}
			// A host-owned text prompt has its own input hook. This synchronous ref
			// claims the interval before React paints it too, so App cannot read a
			// key repeat as an interrupt, exit ladder, or finite-menu choice.
			if (textPromptRef.current) return
			// Finite slash-command choices own the keyboard below a live permission
			// request and above the ordinary composer. Their values are a captured
			// menu, so a provider/session change cannot silently reinterpret Enter.
			if (choicePickerRef.current) {
				const picker = choicePickerRef.current
				// Composer publishes a chooser while handling Return. App receives the
				// same input dispatch (and key repeat can arrive before the commit), so
				// the synchronous ref is an ownership fence but not yet an actionable
				// menu. Only the exact object React committed may consume a choice.
				if (choicePickerCommittedRef.current !== picker) return
				// The stop key leaves every screen: the settings screen is not drawn again after it.
				if (isAction('app:interrupt', input, key)) configReturnRef.current = null
				if (picker.kind === 'footer-setup') {
					const step = footerSetupKey(picker.setup, input, key)
					if (step.kind === 'show') setChoicePicker({ ...picker, setup: step.state })
					else {
						setChoicePicker(null)
						if (step.kind === 'save') saveFooterItems(picker.setup.surface, step.items)
					}
					return
				}
				if (picker.kind === 'config-screen') {
					const host = configHostRef.current
					const interrupt = isAction('app:interrupt', input, key)
					configParentRef.current = picker.back
					if (interrupt || (key.escape && picker.screen.query === null)) {
						setSelectedChoice(0)
						setChoicePicker(key.escape ? (picker.back ?? null) : null)
						return
					}
					if (host) configKey(host, configRowsRef.current, picker.screen, input, key)
					return
				}
				if (picker.kind === 'hook-review') {
					const host = hooksHostRef.current
					if (!host) return
					const interrupt = isAction('app:interrupt', input, key)
					const answer = hookReviewKey(input, key, interrupt, picker.shownAt, Date.now())
					if (answer === null) return
					const { rows, selected } = picker.list
					const row = rows[selected]
					if (answer === 'back' || !row) {
						host.show(picker.list)
						return
					}
					try {
						answerWaiting(host, rows, row, picker.entry, answer)
					} catch (error) {
						host.say(explainFailure(error, 'Your answer was not saved.'))
						host.show(picker.list)
						return
					}
					entriesAnsweredRef.current = true
					host.show(picker.list)
					void host.read().then(
						(report) => {
							if (choicePickerRef.current?.kind === 'hooks-list')
								openHooksList(host, report, picker.list, selected)
						},
						(error: unknown) => host.say(explainFailure(error, 'The hooks could not be read.')),
					)
					return
				}
				if (picker.kind === 'hooks-list') {
					const host = hooksHostRef.current
					if (!host) return
					const { rows, selected } = picker.list
					const move = (to: number) =>
						host.show({ ...picker.list, selected: Math.max(0, Math.min(rows.length - 1, to)) })
					if (key.escape || isAction('app:interrupt', input, key)) host.show(null)
					else if (key.upArrow || (key.ctrl && input === 'p')) move(selected - 1)
					else if (key.downArrow || (key.ctrl && input === 'n')) move(selected + 1)
					else if (input === 't' && !key.ctrl && !key.meta) {
						const entry = waitingEntry(picker.list, rows[selected])
						if (!entry) return
						setChoicePicker({
							kind: 'hook-review',
							title: 'Hooks',
							values: [],
							options: [],
							list: picker.list,
							entry,
							shownAt: { current: Date.now() },
						})
					} else if (input === ' ' || key.return) {
						const row = rows[selected]
						if (!row) return
						try {
							if (!changeHook(host, rows, row)) return
						} catch (error) {
							host.say(explainFailure(error, 'The hook was not changed.'))
							return
						}
						void host.read().then(
							(report) => {
								// The list may have been closed while it was read again.
								if (choicePickerRef.current?.kind === 'hooks-list')
									openHooksList(host, report, picker.list, selected)
							},
							(error: unknown) => host.say(explainFailure(error, 'The hooks could not be read.')),
						)
					}
					return
				}
				// The next key is the answer here, so nothing else reads it.
				if (picker.kind === 'keymap-capture') {
					if (keymapHostRef.current) captureKey(keymapHostRef.current, picker, input, key)
					return
				}
				if (picker.kind === 'presets') {
					if (key.escape || isAction('app:interrupt', input, key)) setChoicePicker(null)
					else if (!key.ctrl && !key.meta && presetHostRef.current)
						presetListKey(presetHostRef.current, picker.presets, input)
					return
				}
				if (picker.kind === 'warnings') {
					const step = warningsKey(
						picker.view,
						input,
						key,
						Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN - 4),
					)
					if (step.kind === 'view') {
						if (step.view !== picker.view) setChoicePicker({ ...picker, view: step.view })
					} else if (step.kind === 'copy') {
						void clipboard.copy(step.text).then((outcome) => {
							notices.add({
								key: 'warning-copied',
								text: describeSignInCopy(outcome, 'warning'),
								priority: 'immediate',
								timeoutMs: 3000,
							})
						})
					} else {
						// Closing dismisses what was drawn and not kept.
						const gone = dismissedByClosing(step.view)
						sessionWarningsRef.current = sessionWarningsRef.current.filter(
							(warning) => !gone.has(warning.id),
						)
						setSessionWarnings(sessionWarningsRef.current)
						setChoicePicker(null)
					}
					return
				}
				if (picker.kind === 'plugin-screen') {
					const screen = pluginScreenRef.current
					if (!screen) return
					if (isAction('app:interrupt', input, key)) {
						setPluginScreen(null)
						setChoicePicker(null)
						return
					}
					const columns = Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)
					const outcome = stepPluginScreen(
						screen,
						{
							input,
							up: key.upArrow,
							down: key.downArrow,
							left: key.leftArrow,
							right: key.rightArrow,
							pageUp: key.pageUp,
							pageDown: key.pageDown,
							home: key.home,
							end: key.end,
							escape: key.escape,
							return: key.return,
							backspace: key.backspace,
							delete: key.delete,
							ctrl: key.ctrl,
							meta: key.meta,
						} satisfies ScreenKey,
						pluginScreenMaxScroll(screen, columns, terminal.rows ?? 24),
					)
					if (outcome.close) {
						setPluginScreen(null)
						setChoicePicker(null)
						return
					}
					setPluginScreen(outcome.state)
					if (outcome.effect) runPluginEffect(outcome.state, outcome.effect)
					return
				}
				if (picker.kind === 'schedule-screen') {
					const screen = scheduleScreenRef.current
					if (!screen) return
					if (isAction('app:interrupt', input, key)) {
						closeScheduleScreen()
						return
					}
					const outcome = stepScheduleScreen(
						screen,
						{
							input,
							up: key.upArrow,
							down: key.downArrow,
							pageUp: key.pageUp,
							pageDown: key.pageDown,
							home: key.home,
							end: key.end,
							escape: key.escape,
							return: key.return,
							ctrl: key.ctrl,
							meta: key.meta,
						},
						scheduleScreenBounds(
							screen,
							Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN),
							terminal.rows ?? 24,
						),
						scheduleModelName(),
					)
					if (outcome.close) {
						closeScheduleScreen()
						return
					}
					setScheduleScreen(outcome.state)
					if (outcome.effect) runScheduleScreen(outcome.effect)
					return
				}
				if (picker.kind === 'skills-manager') {
					const manager = skillsManagerRef.current
					if (!manager) return
					if (isAction('app:interrupt', input, key)) {
						// Ctrl+C leaves without saving; Esc is what saves.
						setSkillsManager(null)
						setChoicePicker(null)
						return
					}
					const step = manageSkills(manager, {
						input,
						up: key.upArrow,
						down: key.downArrow,
						pageUp: key.pageUp,
						pageDown: key.pageDown,
						home: key.home,
						end: key.end,
						escape: key.escape,
						return: key.return,
						backspace: key.backspace,
						delete: key.delete,
						ctrl: key.ctrl,
						meta: key.meta,
					} satisfies ManagerKey)
					if (!step.close) {
						setSkillsManager(step.state)
						return
					}
					const changes = pendingSkillChanges(step.state)
					const saved = saveSkillOverrides(ctx.cwd, changes)
					setSkillsManager(null)
					setChoicePicker(null)
					if (saved.ok && saved.changed > 0) {
						// The next turn and `/skills <name>` read the new states at once.
						const overrides: Record<string, SkillOverride> = {
							...(ctxRef.current.skills?.overrides ?? {}),
						}
						for (const [name, wanted] of Object.entries(changes)) {
							if (wanted === null) delete overrides[name]
							else overrides[name] = wanted
						}
						// A name the weaker layers turn off needs an explicit `on` to stay on.
						const next = {
							...ctxRef.current,
							skills: { ...ctxRef.current.skills, overrides },
						}
						ctxRef.current = next
						setCtx(next)
					}
					const line = closingLine(
						saved.ok ? saved.changed : 0,
						saved.ok ? undefined : saved.message,
					)
					pushMessage('system', line.text)
					return
				}
				const searchable = choicePickerSearchable(picker)
				const options = filterChoiceOptions(picker.options, choiceQueryRef.current)
				const applyVisibleChoice = (index: number) => {
					const option = options[index]
					if (option) applyChoiceSelection(picker.options.indexOf(option))
				}
				if (key.escape && picker.kind === 'panel' && picker.panel.back) {
					picker.panel.back()
					return
				}
				if (
					key.escape &&
					(picker.kind === 'keymap' ||
						picker.kind === 'keymap-action' ||
						picker.kind === 'keymap-replace' ||
						picker.kind === 'keymap-conflict') &&
					keymapHostRef.current
				) {
					keymapBack(keymapHostRef.current, picker)
					return
				}
				if (
					key.escape &&
					(picker.kind === 'preset-slot' || picker.kind === 'preset-confirm') &&
					!picker.back &&
					presetHostRef.current &&
					presetBack(presetHostRef.current, picker)
				)
					return
				if (key.escape || isAction('app:interrupt', input, key)) {
					reviewChoiceInFlightRef.current = null
					setSelectedChoice(0)
					setChoicePicker(key.escape ? (picker.back ?? null) : null)
					// Leaving the offer or the connect picker is "Not now": it asks again at most once a day.
					if (picker.kind === 'decision-setup') {
						try {
							// With a step to go back to, the flow goes on and keeps its record.
							recordDecisionAnswer('later', picker.back === undefined)
						} catch {
							// An unwritable record costs one more question.
						}
					}
					return
				}
				if (
					picker.kind === 'account' &&
					key.ctrl &&
					(input === 'r' || input === 'x' || input === 'a')
				) {
					const chosen = options[selectedChoiceRef.current]
					const id = chosen ? picker.values[picker.options.indexOf(chosen)] : undefined
					if (id && id !== ADD_ACCOUNT_VALUE) {
						accountActionsRef.current?.manage(
							input === 'r' ? 'rename' : input === 'x' ? 'remove' : 'auto',
							id,
						)
					}
					return
				}
				if (key.home || key.end || key.pageUp || key.pageDown) {
					const pageSize = choicePickerWindowSize({
						rows: terminal.rows,
						columns: Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN),
						searchable,
						notice: Boolean(picker.notice),
						selectedDescription: options.some((option) =>
							Boolean(option.selectedDescription || option.disabledReason),
						),
						windowSize: picker.kind === 'command' ? picker.windowSize : undefined,
					})
					setSelectedChoice((index) =>
						moveChoiceSelection(
							options,
							index,
							key.home ? 'first' : key.end ? 'last' : key.pageUp ? 'previous-page' : 'next-page',
							pageSize,
						),
					)
					return
				}
				if (key.upArrow || (key.leftArrow && picker.kind === 'reasoning-effort')) {
					setSelectedChoice((index) => moveChoiceSelection(options, index, 'previous'))
					return
				}
				if (key.rightArrow && picker.kind === 'reasoning-effort') {
					setSelectedChoice((index) => moveChoiceSelection(options, index, 'next'))
					return
				}
				if (key.tab && picker.kind === 'reasoning-effort') {
					// Tab flips the pending hypermode state at whatever effort is highlighted
					// and redraws the row; nothing is written and the picker stays open. Enter
					// commits it with the level.
					if (picker.workflowsOff) {
						const refusal = hypermodeRefusal(ctx)
						if (refusal) pushMessage('system', refusal)
						return
					}
					setChoicePicker(
						withHypermodePending(picker, !(picker.hypermodePending ?? hypermodeRef.current)),
					)
					return
				}
				if (key.downArrow) {
					setSelectedChoice((index) => moveChoiceSelection(options, index, 'next'))
					return
				}
				if (key.return) {
					applyVisibleChoice(selectedChoiceRef.current)
					return
				}
				if (
					picker.kind === 'model-live' &&
					input === '/' &&
					!picker.searching &&
					choiceQueryRef.current === ''
				) {
					setChoicePicker({ ...picker, searching: true })
					return
				}
				if (
					(picker.kind === 'reasoning-effort' ||
						(picker.kind === 'model-live' && !picker.searching && choiceQueryRef.current === '')) &&
					picker.saves &&
					// With no row under it, as while the list is on its way, `s` is a letter.
					options[selectedChoiceRef.current] !== undefined &&
					input === SESSION_KEY &&
					!key.ctrl &&
					!key.meta
				) {
					effortScopeRef.current = 'conversation'
					applyVisibleChoice(selectedChoiceRef.current)
					return
				}
				if (searchable && !key.ctrl && !key.meta && (key.backspace || key.delete || input)) {
					const next =
						key.backspace || key.delete
							? eraseLastChoiceGrapheme(choiceQueryRef.current)
							: choiceQueryRef.current + input.replace(/\p{Cc}/gu, '')
					choiceQueryRef.current = next
					setChoiceQuery(next)
					setSelectedChoice(
						moveChoiceSelection(filterChoiceOptions(picker.options, next), 0, 'first'),
					)
					return
				}
				if (picker.kind === 'workflow-runs' && input === 'r' && !key.ctrl && !key.meta) {
					// Does not start anything itself: it asks the model to make the `workflow`
					// call, so the operator approves the resume in the usual review.
					const chosen = options[selectedChoiceRef.current]
					const runId = chosen ? picker.values[picker.options.indexOf(chosen)] : undefined
					const run = workflowRunsRef.current.find((item) => item.runId === runId)
					if (run && canResumeRun(run)) {
						setChoicePicker(null)
						wakeLedgerRef.current.noteWorkflowEnd(
							`resume:${run.runId}`,
							`The person asked to resume workflow ${JSON.stringify(run.name)} (run ${run.runId}) from /workflows. Call ${resumeCallText(run.scriptPath, run.runId)} now. Agents whose prompt and options are unchanged return their saved results. They will review and approve the resume before it starts.`,
						)
						pushMessage('system', `Asking to resume ${run.name}.`)
						enqueueQueued({
							kind: 'notice',
							text: `Resume workflow ${run.name}.`,
							generation: conversationGenRef.current,
						})
					}
					return
				}
				if (picker.kind === 'workflow-runs' && input === 'x' && !key.ctrl && !key.meta) {
					// Stops the highlighted run when it is still going; a finished one has nothing to stop.
					const chosen = options[selectedChoiceRef.current]
					const runId = chosen ? picker.values[picker.options.indexOf(chosen)] : undefined
					const run = workflowRunsRef.current.find((item) => item.runId === runId)
					if (run?.status === 'running') {
						session?.workflows?.stop(run.runId)
						setChoicePicker(null)
						pushMessage('system', `Stopping ${run.name}.`)
					}
					return
				}
				// The slots are numbered as the keys are, `0` last; a confirmation takes Enter only.
				if (picker.kind === 'preset-slot' && input === '0') {
					applyVisibleChoice(options.length - 1)
					return
				}
				if (picker.kind === 'preset-confirm') return
				if (/^[1-9]$/.test(input)) {
					const index = Number(input) - 1
					if (options[index]) applyVisibleChoice(index)
					return
				}
				// The reasoning menu that follows a model pick was not asked for by a
				// command, so a command typed over it is the person's next move: the menu
				// is left (the model keeps its default effort, as with Esc) and the text
				// goes to the composer, not into the menu where Enter would then pick a level.
				if (
					picker.kind === 'reasoning-effort' &&
					picker.selectedSession !== undefined &&
					!key.ctrl &&
					!key.meta &&
					/^\/\S*$/.test(input)
				) {
					setChoicePicker(null)
					composerDraftTokenRef.current += 1
					setComposerDraft({ token: composerDraftTokenRef.current, text: input })
				}
				return
			}
			// `/copy` holds a source snapshot, not a lifecycle phase. Permission
			// stays above it in this handler so an approval request that arrives
			// while the picker is open cannot have its keys stolen by the chooser.
			if (copyPickerRef.current) {
				// The Return that submitted `/copy` is an ownership fence, not a
				// selection made against a picker the operator has not seen yet.
				if (copyPickerCommittedRef.current !== copyPickerRef.current) return
				const targets = copyPickerRef.current.targets
				if (key.escape || isAction('app:interrupt', input, key)) {
					setCopyPicker(null)
					return
				}
				if (key.home || key.end || key.pageUp || key.pageDown) {
					setSelectedCopy((index) =>
						moveSelection(
							index,
							targets.length,
							key.home ? 'first' : key.end ? 'last' : key.pageUp ? 'previous-page' : 'next-page',
						),
					)
					return
				}
				if (key.upArrow) {
					setSelectedCopy((index) => moveSelection(index, targets.length, 'previous'))
					return
				}
				if (key.downArrow) {
					setSelectedCopy((index) => moveSelection(index, targets.length, 'next'))
					return
				}
				if (key.return) {
					sendCopyRequest(selectedCopyRef.current)
					return
				}
				if (/^[1-9]$/.test(input)) {
					const index = Number(input) - 1
					// The row that saves a setting is taken with Enter only, not by a typed digit.
					if (targets[index] && targets[index].kind !== 'always') sendCopyRequest(index)
				}
				return
			}
			// Terminal-native display clear. It deliberately shares `/clear-screen`'s
			// view-only boundary: model history, durable history and the active
			// conversation remain untouched. A live turn is refused instead of
			// erasing the only visible account of work that is still changing.
			if (isAction('chat:clearScreen', input, key)) {
				if (state !== 'idle' || abortRef.current || hasUnsettledTurn()) {
					pushMessage('system', 'Ctrl+L is unavailable while a reply is in progress.')
					return
				}
				void printLiveRowsBeforeClear().then(() => {
					settleAllRef.current = false
					setMessages([])
					resetTranscript({ closeSidePane: true })
				})
				return
			}
			// ctrl+shift+c is the copy chord many terminals use: it copies a selection (in the
			// fullscreen view) and is never the interrupt, so with nothing selected it does nothing.
			if (key.ctrl && key.shift && input === 'c') {
				fullscreenControl.current?.takeCopy()
				return
			}
			// The keys `?` shows are open: this Esc only closes them. The reply goes on and a
			// selection stays held.
			if (key.escape && composerShortcutsOpenRef.current) return
			// Fullscreen: Esc closes the search or lets go of a selection before it is
			// anything else, and ctrl+c copies a selection that was not copied on release.
			if (fullscreenControl.current) {
				if (key.escape && fullscreenControl.current.takeEscape()) return
				if (isAction('app:interrupt', input, key) && fullscreenControl.current.takeCopy()) return
			}
			// A Codex sign-in is waiting on the browser: Esc cancels it and removes
			// the half-made account folder.
			if (key.escape && accountLoginRef.current) {
				accountLoginRef.current.abort()
				return
			}
			// A right click's text is still on its way: the box is not empty by intent.
			if (key.return && rightPaste.pending()) return
			// A turn a tool paused for a person: Enter on an empty composer
			// continues it, Esc stops it (the turn is abandoned, like /abandon).
			// Typing a message continues it too, with that message as the answer
			// (the submit path). Esc stops it even with a draft in the box.
			if (
				handoffParkRef.current &&
				phase === 'ready' &&
				state === 'idle' &&
				!abortRef.current &&
				// The Esc that leaves vim's INSERT or VISUAL mode is the message box's, not the turn's.
				((key.return && !composerHasDraft) ||
					(key.escape &&
						!vimOwnsEscapeRef.current &&
						!(composerHasDraft && handoffParkRef.current.reopened)))
			) {
				const parked = handoffParkRef.current
				// Still asking when the limit opens, with nothing offered: Enter has nothing to do yet.
				if (
					key.return &&
					parked.spentAllowance?.others === false &&
					!parked.spentAllowance.manual &&
					!parked.autoResume
				)
					return
				setHandoffPark(null)
				pausedTurnMayBeWaitingRef.current = false
				signInAutoResumesRef.current = 0
				if (parked.spentAllowance) {
					// The reply stopped on a spent allowance: Enter opens the account list
					// and runs the same reply again on the one chosen; Esc leaves it.
					if (!key.return) return
					if (parked.spentAllowance.others === false) {
						autoResumeAttemptRef.current = 0
						limitHitsRef.current = 0
						limitTriesRef.current = 0
						continueSpentAllowance(parked)
					} else accountActionsRef.current?.open(parked.spentAllowance)
					return
				}
				if (key.return) {
					autoResumeAttemptRef.current = 0
					limitHitsRef.current = 0
					limitTriesRef.current = 0
					selfMendingPauseRowRef.current.forget()
					void resumeActiveTurn({ handoffReason: parked.reason, explain: true, park: parked })
				} else if (!parked.reopened)
					void abandonActiveTurn('The operator stopped the turn a tool paused for them.')
				return
			}
			// No park is on screen but the conversation's turn is paused (the park
			// was lost, or the pause came from another window): Enter on an empty
			// composer still continues it, and says so when there is nothing to.
			if (
				key.return &&
				!composerHasDraft &&
				!handoffParkRef.current &&
				phase === 'ready' &&
				state === 'idle' &&
				!abortRef.current &&
				pausedTurnMayBeWaitingRef.current
			) {
				pausedTurnMayBeWaitingRef.current = false
				void resumeActiveTurn({ explain: true })
				return
			}
			// One Esc stops what is running, the reply first and then a `!` command
			// beside it. Stopping the reply puts the messages still waiting back in
			// the box; nothing starts by itself.
			const shellRun = shellRunRef.current
			if (
				key.escape &&
				!vimOwnsEscapeRef.current &&
				(shellRun || abortRef.current || admissionRef.current || pendingModelSwitchRef.current)
			) {
				if (!abortRef.current && !admissionRef.current && !pendingModelSwitchRef.current) {
					// A menu, a search or shell mode in the box takes this Esc first. Otherwise
					// the command stops; its row says so and no turn follows.
					if (!composerTakesEscapeRef.current) shellRun?.abort()
					return
				}
				// Messages are not joined onto a `/` or `!` line being typed: then they
				// stay in the waiting list, held.
				const box = boxContentRef.current.text
				// A reply not begun yet gives its own message back; what waits behind it stays held.
				const recalled =
					!admissionRef.current &&
					!composerShell &&
					!box.startsWith('!') &&
					parseSlash(box) === null &&
					takeAllPendingIntoBox(true)
				interruptWithRow(true, { always: true, recalled })
				return
			}
			// With nothing running, Esc on an empty box takes waiting messages back.
			if (
				key.escape &&
				!vimOwnsEscapeRef.current &&
				!composerHasDraft &&
				!composerSearchingRef.current &&
				takeAllPendingIntoBox()
			)
				return
			// Ctrl+O opens the detailed transcript: every row whole, thinking
			// included. It replaces the composer until a key closes it.
			if (isAction('app:toggleTranscript', input, key)) {
				setTranscriptScreen(true)
				return
			}
			// Ctrl+D on an empty composer arms the same exit Ctrl+C does; with
			// anything typed it stays the composer's delete-forward key.
			if (
				isAction('app:exit', input, key) &&
				phase === 'ready' &&
				!composerHasDraft &&
				permission === null &&
				textPrompt === null &&
				choicePickerRef.current === null &&
				copyPicker === null
			) {
				armExit('Ctrl-D')
				return
			}
			if (isAction('app:interrupt', input, key) && composerSearchingRef.current) return
			if (isAction('app:interrupt', input, key)) {
				// A card waiting for the box has not been seen. With nothing running, this press
				// clears the box, which draws the card, and does not close it.
				if (
					cardGate.holding &&
					!abortRef.current &&
					!admissionRef.current &&
					!pendingModelSwitchRef.current
				) {
					// A `!` command is what this press stops, and the card stays.
					if (shellRunRef.current) {
						shellRunRef.current.abort()
						return
					}
					if (clearComposerRef.current?.()) {
						disarmExit()
						return
					}
				}
				// A turn is running → first Ctrl+C interrupts it, not exits.
				// Drops the ref, so a second Ctrl+C arms exit instead of re-aborting
				// (which spammed "Interrupted." lines).
				// Messages still waiting are held, never dropped by this key.
				if (interruptWithRow(true)) return
				// No reply left: Ctrl+C stops a running `!` command, as Esc does.
				if (shellRunRef.current) {
					shellRunRef.current.abort()
					return
				}
				// Something in the box: it is cleared, Up brings it back, and the press
				// does not count towards leaving. Background agents are left alone.
				if (clearComposerRef.current?.()) {
					disarmExit()
					return
				}
				armExit('Ctrl-C')
			}
		},
		// Active on every phase. It was gated off during the picker, which is what
		// left that screen without a usable exit; the picker branch above returns
		// immediately, so the Picker still owns everything except Ctrl+C.
		{ isActive: externalEditorRequest === null && !providerSetup },
	)

	return { sideChatActive }
}
