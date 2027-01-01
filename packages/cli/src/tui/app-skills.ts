/** Skills and plugins: the offer to save one from a reply, what follows a reply that asked for it, a change on the plugin screen. */

import { skillProposalStands } from '../integrations/decision/skill.js'
import { resolveNamzuHome } from '../integrations/state/home.js'
import { learnSkillPrompt } from '../skills/save.js'
import type { AppScope } from './app-scope.js'
import type { StreamState } from './app-state.js'
import { explainFailure } from './plain-failure.js'
import {
	type PluginScreenState,
	type ScreenEffect,
	waiting as pluginScreenWaiting,
	refreshScreen,
	withNotice,
} from './plugin-screen.js'
import {
	SUGGESTIONS_STOPPED_NOTICE,
	judgeSkillSuggestion,
	skillSuggestionNotice,
} from './skills/learning.js'
import {
	admitSuggestion,
	readSuggestionLedger,
	writeSuggestionLedger,
} from './skills/suggestion-ledger.js'
import { tokenColor } from './theme.js'
import { unavailable as triggerUnavailable } from './triggers/detect.js'

/** What App hands over, by the names it has there. */
type OfferSkillSuggestionScope = Pick<
	AppScope,
	| 'ctxRef'
	| 'permissionModeRef'
	| 'pushMessage'
	| 'skillSuggestOverrideRef'
	| 'conversationLearning'
	| 'skillSuggestedThisSessionRef'
	| 'decisionPointsRef'
>

export function offerSkillSuggestionIn(app: OfferSkillSuggestionScope, st: StreamState) {
	const { ctxRef, permissionModeRef, pushMessage, skillSuggestOverrideRef } = app
	const { conversationLearning, skillSuggestedThisSessionRef, decisionPointsRef } = app

	if (!st.learning || skillSuggestedThisSessionRef.current) return
	const conversation = conversationLearning()
	const config = ctxRef.current.skills
	const verdict = judgeSkillSuggestion(st.learning, {
		suggest: skillSuggestOverrideRef.current ?? config?.suggest,
		...(config?.suggestMinToolCalls !== undefined
			? { minToolCalls: config.suggestMinToolCalls }
			: {}),
		planMode: st.startedInPlanMode === true || permissionModeRef.current === 'plan',
		skillUsedInConversation: conversation.skillUsed,
		proposedInConversation: conversation.proposed,
		skillFlowTurn: st.skillFlow === true,
	})
	if (!verdict.suggest) return
	const show = () => {
		const home = resolveNamzuHome()
		const admission = admitSuggestion(readSuggestionLedger(home))
		if (admission.show === 'nothing') return
		conversation.proposed = true
		skillSuggestedThisSessionRef.current = true
		writeSuggestionLedger(home, admission.next)
		pushMessage(
			'system',
			admission.show === 'proposal'
				? skillSuggestionNotice(verdict.steps, verdict.tools)
				: SUGGESTIONS_STOPPED_NOTICE,
			false,
			'✻',
			undefined,
			tokenColor('text.muted'),
		)
	}
	const points = decisionPointsRef.current
	// A decision model may withdraw a proposal the rule made (`decision.points.skill`);
	// with the point off, or no answer in time, the proposal stands as it always did.
	if (!points || points.mode('skill') === 'off' || !st.request) {
		show()
		return
	}
	void skillProposalStands(points, {
		request: st.request,
		tools: [...st.learning.tools],
		steps: verdict.steps,
	}).then((stands) => {
		if (stands) show()
	})
}

/** What App hands over, by the names it has there. */
type RunPluginEffectScope = Pick<
	AppScope,
	| 'state'
	| 'session'
	| 'permission'
	| 'pluginScreenRef'
	| 'setPluginScreen'
	| 'setChoicePicker'
	| 'appLifetime'
	| 'conversationGenRef'
	| 'pluginScreenInputs'
	| 'handleSubmitRef'
>

/** The one thing a key on the plugin screen can ask the session for: turn a plugin on or off, or remember its state. */
export function runPluginEffectIn(
	app: RunPluginEffectScope,
	screen: PluginScreenState,
	effect: ScreenEffect,
): void {
	const { state, session, permission, pluginScreenRef, setPluginScreen, setChoicePicker } = app
	const { appLifetime, conversationGenRef, pluginScreenInputs, handleSubmitRef } = app

	// A server's action is the command of the same name, so it waits and reports as typed.
	if (effect.kind === 'mcp') {
		setPluginScreen(null)
		setChoicePicker(null)
		handleSubmitRef.current?.(`/mcp ${effect.verb} ${effect.name}`, undefined, 'submit', {
			source: 'keybinding',
		})
		return
	}
	const owner = session
	if (!owner?.plugins) return
	if (state !== 'idle' || permission) {
		setPluginScreen(
			withNotice(screen, 'Wait for the current reply and permission prompts to finish.'),
		)
		return
	}
	const pending = pluginScreenWaiting(
		screen,
		effect.kind === 'plugin-remember'
			? 'Saving plugin setting…'
			: effect.enabled
				? 'Enabling plugin…'
				: 'Disabling plugin…',
	)
	setPluginScreen(pending)
	const generation = conversationGenRef.current
	const change =
		effect.kind === 'plugin-remember'
			? owner.plugins.rememberState(effect.name)
			: owner.plugins.setEnabled(effect.name, effect.enabled)
	const stillHere = () =>
		!appLifetime.signal.aborted &&
		conversationGenRef.current === generation &&
		pluginScreenRef.current === pending
	void change.then(
		() => {
			if (!stillHere()) return
			setPluginScreen(withNotice(refreshScreen(pending, pluginScreenInputs(owner)), undefined))
		},
		(error: unknown) => {
			if (!stillHere()) return
			setPluginScreen(
				withNotice(
					refreshScreen(pending, pluginScreenInputs(owner)),
					explainFailure(error, 'Could not change plugin.'),
				),
			)
		},
	)
}

/** What App hands over, by the names it has there. */
type TriggerFollowUpsScope = Pick<
	AppScope,
	'roundQueueRef' | 'replaceQueued' | 'pushSystem' | 'triggerContextNow' | 'conversationLearning'
>

// A turn's after-turn triggers, when it ends. Save as skill runs exactly the
// prompt `/skills save` sends, at the front of the queue, only when the
// turn completed, did tool work, did not already save a skill, and saving
// is still possible now. Otherwise one row says why, and `/skills save`
// still works. Returns whether the turn had one, so the proposal to save
// it is not also printed.
export function triggerFollowUpsIn(
	app: TriggerFollowUpsScope,
	st: StreamState,
	ending: 'completed' | 'stopped' | 'paused' | 'cancelled' | 'failed',
) {
	const { roundQueueRef, replaceQueued, pushSystem, triggerContextNow } = app
	const { conversationLearning } = app

	const followUps = st.followUps ?? []
	st.followUps = []
	if (!followUps.includes('save-skill')) return false
	const reason =
		ending === 'cancelled'
			? 'the reply was cancelled'
			: ending === 'failed'
				? 'the reply failed'
				: ending === 'paused'
					? 'the reply paused'
					: ending === 'stopped'
						? 'the reply stopped before it finished'
						: !st.learning || st.learning.steps < 1
							? 'the reply did no tool work'
							: st.learning.savedSkill
								? 'the reply already saved a skill'
								: triggerUnavailable('save-skill', triggerContextNow())
	if (reason) {
		pushSystem(
			'notice',
			`Namzu did not offer to save a skill: ${reason}. /skills save saves one anyway.`,
		)
		return true
	}
	// The proposal was taken up, as `/skills save` records it.
	conversationLearning().proposed = true
	const home = resolveNamzuHome()
	const ledger = readSuggestionLedger(home)
	if (ledger.unanswered > 0) writeSuggestionLedger(home, { ...ledger, unanswered: 0 })
	replaceQueued([
		{ kind: 'human', text: learnSkillPrompt(), skillFlow: true },
		...roundQueueRef.current.items(),
	])
	pushSystem('notice', 'Saving a skill from this reply.')
	return true
}
