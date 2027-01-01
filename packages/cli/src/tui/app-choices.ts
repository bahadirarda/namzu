/** What an answer does: a row chosen in a picker, a line typed into a prompt. */

import { type ReasoningEffort, turnContextEntries } from '@namzu/sdk'

import type { ApiKeyLogoutTarget, SubscriptionProviderId } from '../integrations/providers/index.js'
import { setTitle } from '../integrations/sessions/store.js'
import {
	DELETE_ALL,
	DELETE_ALL_RECORDED,
	type ManagedMemory,
	RECALLED_MEMORY_KEY,
	deleteAllLine,
	deleteOutcomeLine,
	deleteRecordedLine,
	historyHoldsAnyMemory,
	memoryLabel,
	recordedMemories,
	renderMemoryDetail,
	restoreOutcomeLine,
} from '../memory/manage.js'
import { memoryRow } from '../memory/screen-rows.js'
import type { RecentBlock } from '../permissions/auto-classifier.js'
import { acknowledgeBypass } from '../permissions/consent.js'
import type { PermissionMode } from '../permissions/mode.js'
import {
	HYPERMODE_VALUE,
	memoryActionsPicker,
	memoryAllConfirm,
	memoryDeleteConfirm,
	memoryRecordedConfirm,
	permissionPicker,
} from './app-pickers.js'
import type { AppScope } from './app-scope.js'
import { chooseKeymap } from './keymap-flow.js'
import { appliesAtOnce } from './live-settings.js'
import { explainFailure } from './plain-failure.js'
import { choosePreset, presetWritten } from './preset-flow.js'
import { reviewRequest, withReviewMethod } from './review-request.js'
import { settingsReadOptions } from './scope-choice.js'
import { type CommandPickerEntry, commitReviewPrompt } from './slashCommands.js'
import type { ThemeSetting } from './theme-palettes.js'
import { TURN_LIMIT_FIELDS } from './turn-limits-settings.js'
import { type ReviewCommit, listReviewBranches, listReviewCommits } from './workspace-review.js'

/** What App hands over, by the names it has there. */
type ApplyChoiceSelectionScope = Pick<
	AppScope,
	| 'ctx'
	| 'modelHistoryRef'
	| 'session'
	| 'permissionModeRef'
	| 'effortScopeRef'
	| 'hypermodeRef'
	| 'sandboxShellRef'
	| 'roundQueueRef'
	| 'setQueuePause'
	| 'choicePickerRef'
	| 'commandPickerSubmitRef'
	| 'mainCommandConfirmedRef'
	| 'setSelectedChoice'
	| 'chooseModelRef'
	| 'setChoicePicker'
	| 'textPromptTokenRef'
	| 'presetHostRef'
	| 'memoryHostRef'
	| 'keymapHostRef'
	| 'decisionChooseRef'
	| 'setTextPrompt'
	| 'setComposerDraft'
	| 'composerDraftTokenRef'
	| 'workflowRunsRef'
	| 'openWorkflowFromRail'
	| 'reviewOptionsRef'
	| 'reviewAsk'
	| 'reviewChoiceInFlightRef'
	| 'appLifetime'
	| 'sendReview'
	| 'sendReviewWhenReady'
	| 'scopeRef'
	| 'peersRef'
	| 'networkRef'
	| 'pushMessage'
	| 'pushCommandResult'
	| 'pushSystem'
	| 'applyThemeChoice'
	| 'permissionAvailability'
	| 'commitPermissionMode'
	| 'applyPermissionMode'
	| 'settingsProfile'
	| 'applyEffortChoice'
	| 'recordFeedback'
	| 'removeStoredCredential'
	| 'archiveCurrentConversation'
	| 'runConversationExport'
	| 'applySettingLive'
	| 'accountActionsRef'
>

export function applyChoiceSelectionIn(app: ApplyChoiceSelectionScope, index: number): void {
	const { ctx, modelHistoryRef, session, permissionModeRef, effortScopeRef, hypermodeRef } = app
	const { sandboxShellRef, roundQueueRef, setQueuePause, choicePickerRef } = app
	const { commandPickerSubmitRef, mainCommandConfirmedRef, setSelectedChoice } = app
	const { chooseModelRef, setChoicePicker, textPromptTokenRef, presetHostRef } = app
	const { memoryHostRef, keymapHostRef, decisionChooseRef, setTextPrompt, setComposerDraft } = app
	const { composerDraftTokenRef, workflowRunsRef, openWorkflowFromRail, reviewOptionsRef } = app
	const { reviewAsk, reviewChoiceInFlightRef, appLifetime, sendReview, sendReviewWhenReady } = app
	const { scopeRef, peersRef, networkRef, pushMessage, pushCommandResult, pushSystem } = app
	const { applyThemeChoice, permissionAvailability, commitPermissionMode } = app
	const { applyPermissionMode, settingsProfile, applyEffortChoice, recordFeedback } = app
	const { removeStoredCredential, archiveCurrentConversation, runConversationExport } = app
	const { applySettingLive, accountActionsRef } = app

	const picker = choicePickerRef.current
	if (!picker) return
	const value = picker.values[index]
	if (index < 0 || index >= picker.values.length) return
	if (picker.options[index]?.disabledReason) return
	if (picker.kind === 'panel') {
		picker.panel.choose(value as string)
		return
	}
	if (
		picker.kind === 'keymap' ||
		picker.kind === 'keymap-action' ||
		picker.kind === 'keymap-replace' ||
		picker.kind === 'keymap-conflict'
	) {
		if (keymapHostRef.current) chooseKeymap(keymapHostRef.current, picker, index)
		return
	}
	if (picker.kind === 'preset-slot' || picker.kind === 'preset-confirm') {
		if (presetHostRef.current) choosePreset(presetHostRef.current, picker, value as string)
		return
	}
	if (picker.kind === 'memory') {
		if (picker.owner !== session) return
		const manage = picker.owner.storedMemories
		if (!manage) return
		const finish = (text: string): void => {
			setChoicePicker(null)
			pushMessage('system', text)
		}
		const failed = (err: unknown): void => {
			setChoicePicker(null)
			pushSystem('error', explainFailure(err, 'Could not change memory.'))
		}
		const inHistory = (items: readonly ManagedMemory[]): boolean =>
			historyHoldsAnyMemory(turnContextEntries(modelHistoryRef.current, RECALLED_MEMORY_KEY), items)
		if (picker.step === 'list') {
			const row = memoryRow(value as string)
			if (row?.kind === 'switch') {
				memoryHostRef.current?.toggle(row.key, picker.owner, picker.items, index)
				return
			}
			if (row?.kind === 'file') {
				setChoicePicker(null)
				memoryHostRef.current?.edit(row.path)
				return
			}
			setSelectedChoice(0)
			if (value === DELETE_ALL) {
				setChoicePicker({
					...memoryAllConfirm(picker.owner, picker.items),
					back: picker,
				})
				return
			}
			if (value === DELETE_ALL_RECORDED) {
				setChoicePicker({
					...memoryRecordedConfirm(picker.owner, picker.items),
					back: picker,
				})
				return
			}
			const item = picker.items.find((entry) => entry.id === value)
			if (item)
				setChoicePicker({
					...memoryActionsPicker(picker.owner, picker.items, item),
					back: picker,
				})
			return
		}
		const target = picker.target
		if (picker.step === 'actions' && target) {
			if (value === 'restore' && manage.restore) {
				void manage
					.restore(target)
					.then((outcome) => finish(restoreOutcomeLine(target, outcome)), failed)
				return
			}
			if (value === 'show') {
				void manage
					.read(target)
					.then(
						(body) =>
							finish(
								body === undefined
									? `“${memoryLabel(target)}” is already gone.`
									: renderMemoryDetail(target, body),
							),
						failed,
					)
				return
			}
			setSelectedChoice(1)
			setChoicePicker({
				...memoryDeleteConfirm(picker.owner, picker.items, target),
				back: picker,
			})
			return
		}
		if (picker.step === 'confirm' && target) {
			if (value !== 'delete') {
				setChoicePicker(null)
				return
			}
			void manage
				.remove(target)
				.then((outcome) => finish(deleteOutcomeLine(target, outcome, inHistory([target]))), failed)
			return
		}
		if (picker.step === 'confirm-recorded') {
			if (value !== 'delete') {
				setChoicePicker(null)
				return
			}
			const recorded = recordedMemories(picker.items)
			void manage
				.removeRecorded(picker.items)
				.then((result) => finish(deleteRecordedLine(result, inHistory(recorded))), failed)
			return
		}
		if (picker.step === 'confirm-all') {
			if (value !== 'delete') {
				setChoicePicker(null)
				return
			}
			void manage
				.removeAll(picker.items)
				.then((result) => finish(deleteAllLine(result, inHistory(picker.items))), failed)
		}
		return
	}
	if (picker.kind === 'review-preset') {
		if (reviewChoiceInFlightRef.current) return
		if (value === 'custom') {
			// The review keeps its place ahead of what waits while it is being worded.
			if (roundQueueRef.current.items().length > 0 && roundQueueRef.current.pause() === null)
				setQueuePause({ outcome: 'stopped', source: 'operator-interrupt', writing: true })
			setChoicePicker(null)
			composerDraftTokenRef.current += 1
			const { level, fix, comment } = reviewOptionsRef.current
			setComposerDraft({
				token: composerDraftTokenRef.current,
				// What was typed with the command stands in front of the instructions.
				typed: true,
				text: `/review ${[level, fix && '--fix', comment && '--comment']
					.filter(Boolean)
					.map((word) => `${word} `)
					.join('')}`,
			})
			return
		}

		const operation = {}
		reviewChoiceInFlightRef.current = operation
		void (async () => {
			try {
				if (value === 'base-branch') {
					const listing = await listReviewBranches(ctx.cwd)
					if (
						appLifetime.signal.aborted ||
						reviewChoiceInFlightRef.current !== operation ||
						choicePickerRef.current !== picker
					)
						return
					if (!listing || listing.branches.length === 0) {
						setChoicePicker(null)
						pushMessage(
							'system',
							'No local branch is available for comparison in this working directory.',
						)
						return
					}
					setSelectedChoice(0)
					setChoicePicker({
						kind: 'review-branch',
						back: picker,
						title: 'Select a base branch',
						notice: `Current branch: ${listing.current}`,
						values: listing.branches,
						options: listing.branches.map((branch) => ({
							label: branch,
							description: `${listing.current} → ${branch}`,
						})),
					})
					return
				}
				if (value === 'commit') {
					const commits = await listReviewCommits(ctx.cwd)
					if (
						appLifetime.signal.aborted ||
						reviewChoiceInFlightRef.current !== operation ||
						choicePickerRef.current !== picker
					)
						return
					if (!commits || commits.length === 0) {
						setChoicePicker(null)
						pushMessage('system', 'No commit is available to review in this working directory.')
						return
					}
					setSelectedChoice(0)
					setChoicePicker({
						kind: 'review-commit',
						back: picker,
						title: 'Select a commit to review',
						values: commits,
						options: commits.map((commit) => ({
							label: commit.title,
							description: commit.sha.slice(0, 12),
						})),
					})
					return
				}

				const review = await reviewRequest(ctx.cwd, { kind: 'uncommitted' }, reviewAsk())
				if (
					appLifetime.signal.aborted ||
					reviewChoiceInFlightRef.current !== operation ||
					choicePickerRef.current !== picker
				)
					return
				if ('reason' in review) {
					setChoicePicker(null)
					pushMessage('system', review.reason)
					return
				}
				sendReview({ kind: 'human', text: review.prompt })
				setChoicePicker(null)
			} finally {
				if (reviewChoiceInFlightRef.current === operation) {
					reviewChoiceInFlightRef.current = null
				}
			}
		})()
		return
	}
	if (picker.kind === 'review-branch') {
		if (reviewChoiceInFlightRef.current) return
		const branch = value as string
		const operation = {}
		reviewChoiceInFlightRef.current = operation
		void (async () => {
			try {
				const review = await reviewRequest(ctx.cwd, { kind: 'branch', branch }, reviewAsk())
				if (
					appLifetime.signal.aborted ||
					reviewChoiceInFlightRef.current !== operation ||
					choicePickerRef.current !== picker
				)
					return
				if ('reason' in review) {
					setChoicePicker(null)
					pushSystem('error', review.reason)
					return
				}
				sendReview({ kind: 'human', text: review.prompt })
				setChoicePicker(null)
			} finally {
				if (reviewChoiceInFlightRef.current === operation) {
					reviewChoiceInFlightRef.current = null
				}
			}
		})()
		return
	}
	if (picker.kind === 'review-commit') {
		const { sha } = value as ReviewCommit
		setChoicePicker(null)
		sendReviewWhenReady(
			withReviewMethod(ctx.cwd, commitReviewPrompt(sha), { kind: 'commit', sha }, reviewAsk()),
		)
		return
	}
	setChoicePicker(null)
	if (picker.kind === 'denied-calls') {
		const block = value as RecentBlock
		pushMessage(
			'system',
			session?.autoMode?.approveRetry?.(block) === true
				? `Approved one retry of ${block.tool}: ${block.summary}. Auto mode still checks it when the model asks again.`
				: 'That call is no longer listed.',
		)
		return
	}
	if (picker.kind === 'model-live') {
		const scope = effortScopeRef.current
		effortScopeRef.current = 'default'
		chooseModelRef.current(
			`${picker.provider}/${value as string}`,
			picker.saves ? scope : undefined,
		)
		return
	}
	if (picker.kind === 'decision-setup') {
		decisionChooseRef.current?.(value as string, picker.step)
		return
	}
	if (picker.kind === 'resume-goal') {
		if (value === 'resume' && scopeRef.current?.sessionId === picker.sessionId)
			commandPickerSubmitRef.current('/goal resume')
		return
	}
	if (picker.kind === 'command') {
		const command = value as CommandPickerEntry
		if (command.problem) {
			pushMessage('system', `Cannot run /${command.name}: ${command.problem}`)
			return
		}
		commandPickerSubmitRef.current(`/${command.name}`)
		const child = choicePickerRef.current
		if (child) setChoicePicker({ ...child, back: picker })
		return
	}
	if (picker.kind === 'peers-network') {
		const action = picker.actions[Number(value)]
		const control = networkRef.current?.control
		const peers = peersRef.current
		const said = (text: string) => pushMessage('system', text)
		const failed = (error: unknown) =>
			pushSystem('error', explainFailure(error, 'That did not work.'))
		if (!action) return
		switch (action.kind) {
			case 'cancel-join':
				void control
					?.cancelJoin()
					.then((was) =>
						said(was ? 'Withdrew the request to join.' : 'No request to join is waiting.'),
					)
					.catch(failed)
				break
			case 'join-nearby':
				void control
					?.add(`${action.network.host}:${action.network.port}`)
					.then(() =>
						said(
							`Asked ${action.network.host} to let this machine join. Allow it on one of your other machines.`,
						),
					)
					.catch(failed)
				break
			case 'allow-join':
				void control
					?.allow(action.request.requestId)
					.then(() => said(`Allowed ${action.request.name} to join your Namzu network.`))
					.catch(failed)
				break
			case 'allow-join-trust':
				void control
					?.allow(action.request.requestId, { trust: action.name })
					.then(() =>
						said(
							`Allowed ${action.request.name} to join your Namzu network. This network is trusted as "${action.name}": new machines here join without asking. /peers lists it; "Stop trusting" removes it.`,
						),
					)
					.catch(failed)
				break
			case 'untrust-network':
				void control
					?.untrust(action.network.name)
					.then(() =>
						said(
							`Stopped trusting ${action.network.name}. New machines on it will ask for an Allow again.`,
						),
					)
					.catch(failed)
				break
			case 'deny-join':
				void control
					?.deny(action.request.requestId)
					.then(() => said(`Denied ${action.request.name}.`))
					.catch(failed)
				break
			case 'allow-held-remote':
				void control
					?.allowHeld(action.mail.id)
					.then(() => said('Allowed once: the message was delivered.'))
					.catch(failed)
				break
			case 'deny-held-remote':
				void control
					?.denyHeld(action.mail.id)
					.then(() => said('Denied: the sender was told.'))
					.catch(failed)
				break
			case 'allow-held-local':
				said(
					peers?.allowHeld(action.mail.id)
						? 'Allowed once: the message is in the inbox.'
						: 'That message is no longer waiting.',
				)
				break
			case 'deny-held-local':
				peers?.denyHeld(action.mail.id)
				said('Denied: the sender was told.')
				break
		}
		return
	}
	if (picker.kind === 'workflow-runs') {
		const run = workflowRunsRef.current.find((item) => item.runId === value)
		if (run && !openWorkflowFromRail(run.groupId)) {
			pushMessage('system', 'That workflow has nothing to show yet.')
		}
		return
	}
	if (picker.kind === 'leave') {
		setSelectedChoice(0)
		setChoicePicker(null)
		if (value === 'stop') picker.leave()
		return
	}
	if (picker.kind === 'archive-conversation') {
		if (value === 'archive') archiveCurrentConversation()
		return
	}
	if (picker.kind === 'config-setting-change') {
		if (value === 'cancel') {
			pushMessage('system', 'Not changed.')
			return
		}
		void import('../config/setting-cli.js').then(({ planSettingChange }) => {
			const plan = planSettingChange(
				picker.change.key,
				picker.change.text,
				settingsReadOptions(ctx.cwd, settingsProfile()),
			)
			if (!plan.ok) {
				pushMessage('system', plan.error)
				return
			}
			try {
				pushCommandResult('/config', plan.applyForScreen(appliesAtOnce(picker.change.key)))
				applySettingLive(picker.change.key)
			} catch (error) {
				pushMessage('system', (error as Error).message)
			}
		})
		return
	}
	if (picker.kind === 'export-destination') {
		if (value === 'clipboard') {
			runConversationExport({ kind: 'clipboard' })
			return
		}
		const sessionId = scopeRef.current?.sessionId
		if (!sessionId) {
			pushMessage('system', 'Cannot export this conversation because it is not being saved.')
			return
		}
		textPromptTokenRef.current += 1
		setTextPrompt({
			token: textPromptTokenRef.current,
			kind: 'export-file',
			title: 'Save conversation',
			placeholder: 'Type a Markdown filename and press Enter',
			emptyNotice: 'A filename is required. Press Esc to cancel.',
			initialValue: `namzu-conversation-${sessionId}.md`,
			sessionId,
		})
		return
	}
	if (picker.kind === 'bypass-consent') {
		if (value === 'accept') {
			try {
				acknowledgeBypass()
			} catch {
				// An unwritable home costs a repeat of the question next time.
			}
			commitPermissionMode('bypass', picker.announce)
		}
		return
	}
	if (picker.kind === 'permission-mode') {
		if (value === 'more') {
			const child = permissionPicker(
				permissionModeRef.current,
				true,
				permissionAvailability(),
				sandboxShellRef.current,
			)
			setSelectedChoice(
				Math.max(
					0,
					child.options.findIndex((option) => option.current),
				),
			)
			setChoicePicker({ ...child, back: picker })
			return
		}
		if (value === 'rules') {
			commandPickerSubmitRef.current('/permissions rules')
			return
		}
		applyPermissionMode(value as PermissionMode)
		return
	}
	if (picker.kind === 'agent-view-command') {
		if (value !== 'run') return
		// The draft held the line while the question was open; the command
		// takes it now.
		composerDraftTokenRef.current += 1
		setComposerDraft({ token: composerDraftTokenRef.current, text: '' })
		mainCommandConfirmedRef.current = picker.line
		commandPickerSubmitRef.current(picker.line)
		return
	}
	if (picker.kind === 'theme') {
		applyThemeChoice(value as ThemeSetting)
		return
	}
	if (picker.kind === 'feedback-rating') {
		recordFeedback(picker.sessionId, picker.messageId, value as 'good' | 'bad')
		return
	}
	if (picker.kind === 'credential-logout') {
		removeStoredCredential(value as SubscriptionProviderId | 'google' | ApiKeyLogoutTarget)
		return
	}
	if (
		picker.kind === 'account' ||
		picker.kind === 'account-add' ||
		picker.kind === 'account-provider' ||
		picker.kind === 'account-remove'
	) {
		accountActionsRef.current?.choose(picker, value as string)
		return
	}
	// The skills screen has its own keys and never reaches here.
	if (
		picker.kind === 'footer-setup' ||
		picker.kind === 'config-screen' ||
		picker.kind === 'hooks-list' ||
		picker.kind === 'hook-review' ||
		picker.kind === 'keymap-capture' ||
		picker.kind === 'warnings' ||
		picker.kind === 'presets' ||
		picker.kind === 'skills-manager' ||
		picker.kind === 'plugin-screen' ||
		picker.kind === 'schedule-screen'
	)
		return
	// Read once: a pick that ends here, the hypermode row included, leaves Enter as the next.
	const scope = effortScopeRef.current
	effortScopeRef.current = 'default'
	if (picker.kind === 'reasoning-effort' && value === HYPERMODE_VALUE) {
		// Choosing the row means on, and choosing it again keeps it on. When Tab
		// flipped the row first, Enter applies what the row now shows.
		applyEffortChoice({
			command: '/effort',
			hypermode: picker.hypermodeTabbed === true ? (picker.hypermodePending ?? true) : true,
			...(picker.selectedSession ? { selectedSession: picker.selectedSession } : {}),
		})
		return
	}
	const pending =
		picker.kind === 'reasoning-effort' ? (picker.hypermodePending ?? hypermodeRef.current) : false
	applyEffortChoice({
		command: '/effort',
		effort: (value as ReasoningEffort | undefined) ?? null,
		...(picker.kind === 'reasoning-effort' && picker.saves ? { scope } : {}),
		...(pending !== hypermodeRef.current ? { hypermode: pending } : {}),
		...(picker.kind === 'reasoning-effort' && picker.selectedSession
			? { selectedSession: picker.selectedSession }
			: {}),
	})
}

/** What App hands over, by the names it has there. */
type SubmitTextPromptScope = Pick<
	AppScope,
	| 'scheduleValueRef'
	| 'commandPickerSubmitRef'
	| 'textPromptRef'
	| 'presetHostRef'
	| 'panelQuestionRef'
	| 'decisionSubmitRef'
	| 'setTextPrompt'
	| 'sessionsRef'
	| 'scopeRef'
	| 'setConversationNames'
	| 'pushMessage'
	| 'pushSystem'
	| 'runConversationExport'
	| 'accountActionsRef'
>

export function submitTextPromptIn(app: SubmitTextPromptScope, value: string) {
	const { scheduleValueRef, commandPickerSubmitRef, textPromptRef, presetHostRef } = app
	const { panelQuestionRef, decisionSubmitRef, setTextPrompt, sessionsRef, scopeRef } = app
	const { setConversationNames, pushMessage, pushSystem, runConversationExport } = app
	const { accountActionsRef } = app

	const prompt = textPromptRef.current
	if (!prompt) return
	const scheduleEdit = prompt.kind === 'schedule-edit' ? prompt.scheduleEdit : undefined
	if (scheduleEdit) {
		// The screen underneath must not read this Enter too: the prompt keeps the keys
		// until every listener has seen it.
		queueMicrotask(() => {
			if (textPromptRef.current !== prompt) return
			setTextPrompt(null)
			scheduleValueRef.current(scheduleEdit, value)
		})
		return
	}
	if (prompt.kind === 'panel-value') {
		const question = panelQuestionRef.current
		// The list this opens must not read the same Enter.
		queueMicrotask(() => {
			if (textPromptRef.current !== prompt) return
			setTextPrompt(null)
			question?.answer(value)
		})
		return
	}
	setTextPrompt(null)

	if (prompt.kind === 'preset') {
		const { slot, label } = prompt.preset ?? {}
		if (presetHostRef.current)
			presetWritten(presetHostRef.current, {
				...(slot !== undefined ? { slot } : {}),
				preset: { input: value, ...(label !== undefined ? { label } : {}) },
			})
		return
	}
	if (prompt.kind === 'account-step') {
		accountActionsRef.current?.submitStep(value)
		return
	}
	if (prompt.kind === 'decision-step' && prompt.decisionStep) {
		decisionSubmitRef.current?.(prompt.decisionStep, value)
		return
	}

	const scope = scopeRef.current
	if (!scope || scope.sessionId !== prompt.sessionId) {
		pushMessage(
			'system',
			'The conversation changed while this editor was open. Reopen the command in the current conversation.',
		)
		return
	}
	if (prompt.kind === 'turn-limit') {
		const field = TURN_LIMIT_FIELDS.find((field) => field.key === prompt.limitKey)
		if (field) commandPickerSubmitRef.current(`/config limits ${field.name} ${value.trim()}`)
		return
	}
	if (prompt.kind === 'goal-create' || prompt.kind === 'goal-edit') {
		if (value.trim())
			commandPickerSubmitRef.current(
				`/goal ${prompt.kind === 'goal-create' ? 'set' : 'edit'} ${value.trim()}`,
			)
		return
	}
	if (prompt.kind === 'export-file') {
		runConversationExport({ kind: 'file', path: value })
		return
	}

	const sessions = sessionsRef.current
	if (!sessions) {
		pushMessage('system', 'Conversation history is unavailable in this folder.')
		return
	}
	void setTitle(sessions, prompt.sessionId, value).then(
		() => {
			if (scopeRef.current?.sessionId === prompt.sessionId) {
				setConversationNames(value.trim() === '' ? {} : { named: value.trim() })
			}
			pushMessage('system', `Named "${value.trim()}".`)
		},
		(error: unknown) => pushSystem('error', explainFailure(error, 'Could not save the name.')),
	)
}
