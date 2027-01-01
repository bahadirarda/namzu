/**
 * The shapes of what App keeps while it runs: the open question or picker, the reply being streamed,
 * the prompts waiting for it.
 */

import type {
	Message,
	MessageAttachment,
	ReasoningEffort,
	SessionId,
	TurnId,
	TurnOutcome,
} from '@namzu/sdk'

import type { TurnGuardKey } from '../config/turn-guards.js'
import type { RunProgram } from '../integrations/decision/local-setup.js'
import type { MachineDeps } from '../integrations/decision/machine-profile.js'
import type { ConnectionTestDeps } from '../integrations/decision/setup.js'
import type { PeersAction } from '../integrations/network/format.js'
import type { TerminalNotification } from '../integrations/notifications/terminal.js'
import type {
	ApiKeyLogoutTarget,
	ProviderChoice,
	ProviderId,
	SubscriptionProviderId,
} from '../integrations/providers/index.js'
import type { JudgedProjectEntry } from '../integrations/trust/project-entries.js'
import type { ManagedMemory } from '../memory/manage.js'
import type { RecentBlock } from '../permissions/auto-classifier.js'
import type { PermissionMode } from '../permissions/mode.js'
import type {
	QueuePauseOutcome,
	ActiveTurnInbox as RoundActiveTurnInbox,
	HandoffPark as RoundHandoffPark,
	HumanQueuedPrompt as RoundHumanQueuedPrompt,
	LiveInput as RoundLiveInput,
	QueuedPrompt as RoundQueuedPrompt,
} from '../rounds/types.js'
import type { AgentCockpitFocus } from './AgentExplorer.js'
import type { ChoicePickerOption } from './ChoicePicker.js'
import type { ComposerSubmitMode, SubmitMeta } from './Composer.js'
import type { ActiveTool } from './LiveActivity.js'
import type { AddKind } from './account-flow.js'
import type { AgentEvent, AgentSession, ScreenPermissionRequest } from './agent.js'
import type { ConfigScreenState } from './config-flow.js'
import type { CopyResponseTarget } from './copy-targets.js'
import type { DecisionStep } from './decision-setup-flow.js'
import type { ProposedChange } from './diff-rows.js'
import type { FooterSetupState } from './footer-items.js'
import type { HooksListState } from './hooks-flow.js'
import type { KeymapPickerState } from './keymap-flow.js'
import type { UsedMemory } from './memory-used-row.js'
import type { Panel } from './panel.js'
import type { WithheldCall, buildPermissionSummary } from './permission-review.js'
import type { PresetPickerState } from './preset-flow.js'
import type { PresetSlot } from './presets.js'
import type { FoldOp } from './read-search-group.js'
import type { ScheduledResumeParams } from './schedule/resume.js'
import type { EditField } from './schedule/screen.js'
import type { TurnActivity } from './skills/learning.js'
import type { CommandPickerEntry } from './slashCommands.js'
import type { ThemeSetting } from './theme-palettes.js'
import type { TriggerId } from './triggers/registry.js'
import type { WarningsViewState } from './warnings.js'
import type { WebActivity } from './web-activity.js'
import type { ReviewCommit } from './workspace-review.js'

export interface DecisionSetupHost {
	/** The OS home the user config and credential store live under (testing). */
	readonly home?: string
	readonly env?: NodeJS.ProcessEnv
	readonly now?: () => number
	/** Reaches the decision service (testing). */
	readonly test?: ConnectionTestDeps
	readonly fetch?: typeof fetch
	/** Reaches the servers on this computer and the machine itself (testing). */
	readonly local?: {
		readonly fetch?: typeof fetch
		readonly run?: RunProgram
		/** The rest of the machine check (testing). */
		readonly machine?: Omit<MachineDeps, 'run' | 'dataDir'>
	}
}

export type PendingPermission = ScreenPermissionRequest & {
	readonly review: string
	readonly summary: ReturnType<typeof buildPermissionSummary>
	/** `site rule: <origin> → <level> · profile <p> · <engine>`, one per browser call. */
	readonly siteNotes?: readonly string[]
	/** Calls whose input the review leaves partly out; approving them is one-time only. */
	readonly withheld: readonly WithheldCall[]
	/** The request the SDK holds and will execute: what the person approves is this object. */
	readonly source: ScreenPermissionRequest
	/** Hash of the true batch when it was shown; checked again when it is approved. */
	readonly envelopeHash: string
}

export type LifecyclePhase =
	| 'trust'
	| 'review'
	| 'probing'
	| 'picker'
	| 'ready'
	| 'unhealthy'
	| 'resume'
	| 'unarchive'
	| 'edit'

export type ConversationMutation = 'fork' | 'edit' | 'new' | 'archive' | 'materialize' | 'move'

export interface PendingModelSwitch {
	readonly turnToken: object
	readonly generation: number
	readonly sessionId: SessionId | undefined
	readonly ownerSession: AgentSession
	readonly controller: AbortController
	readonly signal: AbortSignal
	selection?: ProviderChoice & { readonly model: string }
}

export type AgentSurface =
	| {
			readonly kind: 'cockpit'
			readonly selectedPhaseId: string
			readonly selectedId: string
			readonly focus: AgentCockpitFocus
			/** Opened from a workflow row on the rail: Esc goes back to that row. */
			readonly railReturn?: string
	  }
	| {
			readonly kind: 'transcript'
			readonly selectedId: string
			readonly selectedPhaseId: string
			readonly returnFocus: AgentCockpitFocus
			readonly tailOffset: number
			readonly composing?: boolean
			/** Opened from the agents rail: Esc goes back to the rail, not the cockpit. */
			readonly fromRail?: boolean
			/** The workflow row the cockpit this came from was opened from. */
			readonly railReturn?: string
	  }

export type PendingExternalEditor = {
	readonly token: object
	readonly seed: string
	readonly file?: string
	readonly pressed?: string
	readonly controller: AbortController
	readonly resolve: (text: string) => void
	readonly reject: (error: unknown) => void
}

export type CopyPickerState = {
	readonly targets: readonly CopyResponseTarget[]
	readonly provenance: 'normal-completion' | 'persisted'
}

export type ReviewPreset = 'base-branch' | 'uncommitted' | 'commit' | 'custom'

export type ScheduleValue = {
	readonly key: string
	readonly field: EditField
	readonly hold: boolean
}

export type TextPromptState = {
	readonly token: number
	readonly kind:
		| 'conversation-title'
		| 'export-file'
		| 'goal-create'
		| 'goal-edit'
		| 'turn-limit'
		| 'account-step'
		| 'decision-step'
		| 'schedule-edit'
		| 'preset'
		| 'panel-value'
	/** Which slot a preset being written belongs to, and the label it keeps. */
	readonly preset?: { readonly slot?: PresetSlot; readonly label?: string }
	/** The job, field and timing a value typed for `/schedule` belongs to. */
	readonly scheduleEdit?: ScheduleValue
	readonly decisionStep?: DecisionStep
	readonly limitKey?: TurnGuardKey
	/** Show the typed value as dots (an API key). */
	readonly mask?: boolean
	/** An empty answer is an answer (an optional step). */
	readonly allowEmpty?: boolean
	readonly title: string
	readonly placeholder: string
	readonly emptyNotice: string
	readonly initialValue: string
	readonly sessionId: SessionId
}

export type ConversationExportDestination =
	| { readonly kind: 'clipboard' }
	| { readonly kind: 'file'; readonly path: string }

/**
 * The footer's shell pill as a stop in the rail's focus order: before `main`
 * and the agents: the shells pill comes before the agents.
 * It cannot collide with a view id or a `workflow:` focus id.
 */
export const SHELLS_FOCUS = 'shells'

/** The stop-all chord's armed notice; the second press removes it. */
export const STOP_ALL_CONFIRM_KEY = 'kill-agents-confirm'

export type ChoicePickerState = {
	readonly back?: ChoicePickerState
	readonly request?: object
} & (
	| PresetPickerState
	| KeymapPickerState
	| {
			/**
			 * `/memory`: the project's stored memories, one memory's actions, and the
			 * confirmations. `values` are memory ids or an action word.
			 */
			readonly kind: 'memory'
			readonly step: 'list' | 'actions' | 'confirm' | 'confirm-recorded' | 'confirm-all'
			readonly title: string
			readonly notice?: string
			readonly owner: AgentSession
			readonly items: readonly ManagedMemory[]
			readonly target?: ManagedMemory
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** The decision-model offer after a model pick, and the choice of what to connect. */
			readonly kind: 'decision-setup'
			readonly step:
				| 'offer'
				| 'cu-offer'
				| 'use-found'
				| 'where'
				| 'kind'
				| 'model'
				| 'local'
				| 'pull'
			readonly title: string
			readonly notice?: string
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** `/peers`: what waits for the person (join requests, held messages); `values` index `actions`. */
			readonly kind: 'peers-network'
			readonly title: string
			readonly notice?: string
			/** The `/peers` screen, drawn under the title. */
			readonly body?: readonly string[]
			readonly actions: readonly PeersAction[]
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'resume-goal'
			readonly title: string
			readonly notice: string
			readonly sessionId: string
			readonly values: readonly ('resume' | 'later')[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'command'
			readonly title: string
			readonly notice?: string
			readonly values: readonly CommandPickerEntry[]
			readonly options: readonly ChoicePickerOption[]
			readonly windowSize: number
	  }
	| {
			/** `/statusline` and `/title`: the list of what to show, with its own keys. */
			readonly kind: 'footer-setup'
			readonly title: string
			readonly notice?: string
			readonly values: readonly never[]
			readonly options: readonly ChoicePickerOption[]
			readonly setup: FooterSetupState
	  }
	| {
			/** `/config`: the settings screen (`config-flow.ts`), with its own keys. */
			readonly kind: 'config-screen'
			readonly title: string
			readonly notice?: string
			readonly values: readonly never[]
			readonly options: readonly ChoicePickerOption[]
			readonly screen: ConfigScreenState
	  }
	| {
			/** `/hooks`: the list of hooks, with its own keys. */
			readonly kind: 'hooks-list'
			readonly title: string
			readonly notice?: string
			readonly values: readonly never[]
			readonly options: readonly ChoicePickerOption[]
			readonly list: HooksListState
	  }
	| {
			/** `t` in `/hooks`: the folder-entry review of one hook that waits for a yes. */
			readonly kind: 'hook-review'
			readonly title: string
			readonly notice?: string
			readonly values: readonly never[]
			readonly options: readonly ChoicePickerOption[]
			readonly list: HooksListState
			readonly entry: JudgedProjectEntry
			readonly shownAt: { current: number | null }
	  }
	| {
			/** A list a flow in its own file owns (`panel.ts`); the flow reads what was chosen. */
			readonly kind: 'panel'
			readonly title: string
			readonly notice?: string
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
			readonly panel: Panel
	  }
	| {
			/** `/warnings`: one warning at a time, with its own keys. */
			readonly kind: 'warnings'
			readonly title: string
			readonly notice?: string
			readonly values: readonly never[]
			readonly options: readonly ChoicePickerOption[]
			readonly view: WarningsViewState
	  }
	| {
			/** `/approve`: the calls auto mode refused; picking one approves one retry of it. */
			readonly kind: 'denied-calls'
			readonly title: string
			readonly notice?: string
			readonly subtitle: string
			readonly values: readonly RecentBlock[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** `/workflows`: the runs of this conversation; `values` are their run ids. */
			readonly kind: 'workflow-runs'
			readonly title: string
			readonly notice?: string
			/** `1 running, 2 finished`, counted when the list opened. */
			readonly subtitle?: string
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** `/config <key> <value>` for a setting that asks first: the same sentence Desktop asks. */
			readonly kind: 'config-setting-change'
			readonly title: string
			readonly notice?: string
			readonly values: readonly ('cancel' | 'change')[]
			readonly options: readonly ChoicePickerOption[]
			readonly change: { readonly key: string; readonly text?: string }
	  }
	| {
			/** Asked before leaving while work runs: stop it and leave, or stay. */
			readonly kind: 'leave'
			readonly title: string
			readonly notice?: string
			readonly values: readonly ('stop' | 'stay')[]
			readonly options: readonly ChoicePickerOption[]
			readonly leave: () => void
	  }
	| {
			readonly kind: 'archive-conversation'
			readonly title: string
			readonly notice?: string
			readonly values: readonly ('cancel' | 'archive')[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'export-destination'
			readonly title: string
			readonly notice?: string
			readonly values: readonly ('clipboard' | 'file')[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'permission-mode'
			readonly title: string
			readonly notice?: string
			readonly values: readonly (PermissionMode | 'more' | 'rules')[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** The first switch into bypass: asked once, then remembered. */
			readonly kind: 'bypass-consent'
			readonly title: string
			readonly notice?: string
			/** Whether the switch was asked for by name (and so gets a reply line). */
			readonly announce: boolean
			readonly values: readonly ('decline' | 'accept')[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/**
			 * `/model` typed while a reply is being written: the current provider's
			 * models, opened beside the stream. A pick takes effect on the next
			 * request; another provider is typed as `/model provider/model`.
			 */
			readonly kind: 'model-live'
			readonly title: string
			readonly notice?: string
			readonly provider: ProviderId
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
			/** Said in place of the rows until the provider's list arrives. */
			readonly loading?: string
			/** Enter saves the model as the default and `s` keeps it to this conversation. */
			readonly saves: boolean
			/** `/` began a search, so the next `s` is a letter of it. */
			readonly searching?: boolean
	  }
	| {
			readonly kind: 'reasoning-effort'
			readonly title: string
			readonly notice?: string
			/** The published model whose paused queue this follow-up may configure. */
			readonly selectedSession?: AgentSession
			/** The last entry is the hypermode row, below a rule; never a `ReasoningEffort`. */
			readonly values: readonly (ReasoningEffort | undefined | 'hypermode')[]
			readonly options: readonly ChoicePickerOption[]
			/**
			 * Hypermode as the picker would leave it: Tab flips it and Enter on a level
			 * commits it with the level. Starts as the state in force.
			 */
			readonly hypermodePending?: boolean
			/** Tab flipped the hypermode row in this picker, so Enter on that row applies what it shows. */
			readonly hypermodeTabbed?: boolean
			/** Workflows are off in Settings, so the hypermode row cannot be turned on. */
			readonly workflowsOff?: boolean
			/** Enter saves the level as the default and `s` keeps it to this conversation. */
			readonly saves?: boolean
	  }
	| {
			/**
			 * A command that acts on the conversation, typed while an agent is
			 * viewed: asks once, then runs it against the conversation.
			 */
			readonly kind: 'agent-view-command'
			readonly title: string
			readonly notice?: string
			readonly line: string
			readonly values: readonly ('cancel' | 'run')[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** `/theme`: `values` are the settings, in the order of the rows. */
			readonly kind: 'theme'
			readonly title: string
			readonly notice?: string
			readonly values: readonly ThemeSetting[]
			readonly options: readonly ChoicePickerOption[]
			readonly windowSize: number
	  }
	| {
			readonly kind: 'feedback-rating'
			readonly title: string
			readonly notice?: string
			readonly messageId: string
			readonly sessionId: SessionId
			readonly values: readonly ('good' | 'bad')[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** Bare `/plugin`: the state lives in `pluginScreen`, the keys are read there. */
			readonly kind: 'plugin-screen'
			readonly title: string
			readonly notice?: string
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** Bare `/skills`: the state lives in `skillsManager`, the keys are read there. */
			readonly kind: 'skills-manager'
			readonly title: string
			readonly notice?: string
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** Bare `/schedule`: the state lives in `scheduleScreen`, the keys are read there. */
			readonly kind: 'schedule-screen'
			readonly title: string
			readonly notice?: string
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'credential-logout'
			readonly title: string
			readonly notice?: string
			readonly values: readonly (SubscriptionProviderId | 'google' | ApiKeyLogoutTarget)[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'review-preset'
			readonly title: string
			readonly notice?: string
			readonly values: readonly ReviewPreset[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'review-branch'
			readonly title: string
			readonly notice?: string
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'review-commit'
			readonly title: string
			readonly notice?: string
			readonly values: readonly ReviewCommit[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** `/auth`: the accounts this conversation can run on. */
			readonly kind: 'account'
			readonly title: string
			readonly notice?: string
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
			/** Opened by a spent allowance: the reply it stopped, run again on the account chosen. */
			readonly limit?: { readonly resubmit: QueuedPrompt | null }
	  }
	| {
			readonly kind: 'account-add'
			readonly title: string
			readonly notice?: string
			readonly values: readonly AddKind[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'account-provider'
			readonly title: string
			readonly notice?: string
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'account-remove'
			readonly title: string
			readonly notice?: string
			readonly accountId: string
			readonly values: readonly ('cancel' | 'remove')[]
			readonly options: readonly ChoicePickerOption[]
	  }
)

/** How a turn ended, as the transcript and notifications describe it. */
type ConversationTurnOutcome = 'completed' | 'stopped' | 'failed' | 'cancelled'

/** A finished `!` command the model has not been given, and the conversation it ran in. */
export interface ShellRecord {
	readonly id: string
	/** Written to the conversation's folder, where another terminal may take it. */
	readonly stored?: boolean
	/** That folder: where it was written, and where it is claimed from. */
	readonly dir?: string
	readonly owner: SessionId | undefined
	/** For a conversation that has no id to go by: how many switches ago it was on screen. */
	readonly generation: number
	readonly text: string
}

export type StreamState = {
	lastUsage?: Extract<AgentEvent, { kind: 'usage' }>
	assistantId: string | null
	/** Provider message boundary, independent of the parent session. */
	sourceMessageId?: string
	sourceTextPartId?: string
	/** The next text comes from another message than the last: it starts a paragraph of `text`. */
	paragraphDue?: boolean
	text: string
	/** Where the reply being streamed began in `text`, so a restarted stream can cut it back. */
	messageTextStart?: number
	/** The rows the reply being streamed was drawn in, so a restarted stream can drop them all. */
	replyRows?: string[]
	/** The last reply is complete: the next text begins another. */
	messageEnded?: boolean
	/** The last complete reply had put text on screen. */
	endedWithText?: boolean
	/** A cut reply is being written again; said once the new one has begun. */
	droppedNotice?: boolean
	/** Exact provider-visible conversation state returned by the settled kernel run. */
	conversationMessages?: readonly Message[]
	/** The kernel's record of what the turn changed and checked, for a goal round's bookkeeping. */
	turnRecord?: TurnOutcome
	pending?: string
	/**
	 * When arrived text was last put on the screen, and the one timer that puts
	 * it there when it arrived too soon after. See `paceDecision`.
	 */
	releasedAt?: number
	releaseTimer?: ReturnType<typeof setTimeout>
	/** A row already told the person the model declined, so the settled stop line need not. */
	refusalRowShown?: boolean
	/** Another member of the chain took over: the selected provider's name no longer says who answers. */
	fellBack?: true
	/** The one `Used N memories` row of this run, so a later recall adds to it. */
	memoryRow?: { readonly id: string; readonly memories: readonly UsedMemory[] }
	/**
	 * A refusal that handed the message to another model. The row saying that
	 * model answered, and the switch to it, wait until it has: a fallback that
	 * is declined too must not claim an answer or change the conversation's model.
	 */
	pendingFallback?: {
		readonly row: string
		readonly detail: readonly string[]
		readonly model: string
		/** Set once the fallback produced text or a tool call; a stop before that claims nothing. */
		answered?: boolean
	}
	/** The fallback model that did answer, for the loop to switch the conversation to. */
	answeredFallbackModel?: string
	/** Only a normal turn end makes this text the next `/copy` target. */
	completed: boolean
	/** Exact durable turn outcome; notification wording is intentionally coarser. */
	outcome: ConversationTurnOutcome | null
	/** Durable conversation whose turn evidence this stream writes. */
	sessionId: SessionId | null
	/** More precise queue copy when a resumable SDK turn stopped. */
	queuePauseOutcome?: QueuePauseOutcome
	/** The person's own message this turn answers; absent for a timer's, a goal's or a loop's. */
	ownPrompt?: QueuedPrompt
	/** The turn was refused before it began: the conversation already had a reply. */
	refused?: true
	/** `false` once the session said that no turn was recorded for what was sent. */
	recorded?: boolean
	/** Terminal notice earned by this turn, or null when it was interrupted. */
	notification: TerminalNotification | null
	/** Names this stream's task blocks, so one turn never extends another's. */
	taskBlockKey?: string
	/** The plan changed during this turn: its final state is printed once when the turn ends. */
	planChanged?: true
	/** What the person asked this turn, for the skill decision point; set for a human turn only. */
	request?: string
	/** When this turn began, for the closing line of a turn that delegated. */
	startedAt?: number
	/** How long a reply going on had already run, for its closing line. */
	workedBeforeMs?: number
	/** What the pause clock read when this turn began, so waiting for the person is left out of its time. */
	pausedAtStart?: number
	/**
	 * Output tokens the provider has reported for this turn, and characters of
	 * reply and reasoning streamed since that report. Together they are the
	 * `↓ 1.1k tokens` on the Working row: the provider's count where it has
	 * given one, a characters-over-four estimate for what has arrived since.
	 */
	reportedOutputTokens?: number
	streamedChars?: number
	/**
	 * What this turn did, for the proposal to save it as a skill. Only an
	 * operator's own prompt carries it: a goal round and a resumed turn do not.
	 */
	learning?: TurnActivity
	/** Sent by `/skills save` or `/skills new`: already making a skill. */
	skillFlow?: boolean
	/** The permission mode the turn started in. */
	startedInPlanMode?: boolean
	/** After-turn composer triggers bound to this turn: run once when it ends, if it earned them. */
	followUps?: TriggerId[]
	/** namzu's words for this turn's triggers: request-only context, read at every iteration. */
	contextTexts?: string[]
}

/** Who set the permission mode in use. */
export type PermissionModeSource =
	| 'default'
	| 'auto-default'
	| 'launch-bypass'
	| 'launch-flag'
	| 'config-default'
	| 'session'

/** A running tool tracked internally: the live row's fields plus what we need
 *  to commit it on completion (the tool name for matching, the call-time diff). */
export type RunningTool = ActiveTool & {
	readonly activity?: 'exploration'
	/** A call that only looks: drawn in the counted line, not in the live tool list. */
	readonly fold?: FoldOp
	readonly taskId?: string
	readonly turnId?: string
	readonly toolName: string
	readonly detail?: readonly string[]
	/** A web search or fetch, named by its query or address. */
	readonly web?: WebActivity
	/** A shell call's full command; its presence is what draws the call as a command cell. */
	readonly command?: string
	/** What an edit or write asked for, drawn dimmed if the person refuses it. */
	readonly proposed?: ProposedChange
	/** The last few output lines the call has reported, oldest first. */
	readonly tail?: readonly string[]
}

export type QueuedPrompt = RoundQueuedPrompt<TriggerId>

/**
 * A paused reply going on from its saved step. It never waits in the queue; it is run by the code
 * that runs a new reply, so the session is handed the same things for both.
 */
export interface ResumePrompt {
	readonly kind: 'resume'
	readonly text: ''
	readonly turnId: TurnId
	/** Reserved before the saved step was read, so an Esc meanwhile stops it. */
	readonly controller: AbortController
	/** The hold already taken on the conversation, which is this reply's from here on. */
	readonly token: object
	/** A scheduled run goes on as its job runs: these stand in for what this screen would give. */
	readonly scheduled?: Omit<ScheduledResumeParams, 'browser'>
	/** What the model is told about going on, when there is something to tell. */
	readonly note?: string
	/** The reply's own words were lost in a dropped connection. */
	readonly cutReply: boolean
	readonly onEvent: (event: AgentEvent) => void
	/** The stream has ended; what became of it. */
	readonly onSettled: (st: StreamState) => void
}

/** What the composer handed over, kept as it was while the start finishes (`startup-input.ts`). */
export interface StartupSubmit {
	readonly value: string
	readonly attachments: readonly MessageAttachment[] | undefined
	readonly mode: ComposerSubmitMode
	readonly meta: SubmitMeta
}

export type HumanQueuedPrompt = RoundHumanQueuedPrompt<TriggerId>

export type LiveInput = RoundLiveInput<TriggerId>

export type ActiveTurnInbox = RoundActiveTurnInbox<TriggerId>

export type HandoffPark = RoundHandoffPark<TriggerId>

export interface AccountActions {
	readonly open: (limit?: {
		readonly resubmit: QueuedPrompt | null
		readonly label: string
	}) => void
	readonly choose: (picker: ChoicePickerState, value: string) => void
	readonly manage: (action: 'rename' | 'remove' | 'auto', id: string) => void
	readonly submitStep: (value: string) => void
	readonly noteSpentAllowance: (
		event: Extract<AgentEvent, { kind: 'error' }>,
		waiting: QueuedPrompt | undefined,
	) => void
	readonly startAdd: () => void
	readonly switchByName: (name: string) => void
}

export type JobSurface = {
	readonly ownerSession: AgentSession
	/** A row key from `backgroundRows`: `job:<id>` or `agent:<viewId>`. */
	readonly selectedKey: string | null
	readonly detailKey: string | null
	readonly tailOffset: number
	readonly busyJobId?: string
	readonly notice?: string
}
