import { Menu } from '@base-ui/react/menu'
import type { ReviewMode } from '@namzu/sdk'
import {
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useId,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react'
import { ATTACHMENT_PICKER_HINT } from '../shared/attachment-limits.js'
import { bindingHint, commandHint } from '../shared/commands.js'
import {
	type ComposerEnterBehavior,
	type FollowUpBehavior,
	composerBindings,
	enterBehaviorInUse,
	enterChords,
	followUpChords,
	ownQueueKey,
	stayChord,
} from '../shared/composer-sending.js'
import { starterDraft } from '../shared/project-threads.js'
import type {
	AttachmentView,
	ComposerModelSettings,
	DesktopCommand,
	DesktopMentions,
	DesktopSendOptions,
	HarnessView,
	ModelCatalogueView,
	PermissionResponse,
	PermissionView,
	ProjectFileList,
	ProjectView,
	ProviderView,
} from '../shared/protocol.js'
import type { ProjectBranchView } from '../shared/protocol.js'
import type { DesktopTurnHandoff } from '../shared/protocol.js'
import { usableProviders } from '../shared/provider-connections.js'
import type { QuestionResponse } from '../shared/question-protocol.js'
import { AttachmentList, useOrderAdded } from './attachment-list.js'
import { AttachmentSessionContext } from './attachment-picture.js'
import { type DraftEdit, REPLACED, useDraftEdits } from './command-intent.js'
import { useCommandShortcuts } from './command-shortcuts-context.js'
import { type AddMenuToolServers, ComposerAddMenu } from './composer-add-menu.js'
import { ComposerApproval } from './composer-approval.js'
import { useBoxFocus } from './composer-box-focus.js'
import type { BranchControl } from './composer-branch-menu.js'
import { caretAfterWords, caretPoint, copyBoxText } from './composer-caret.js'
import { ComposerHandoff } from './composer-handoff.js'
import {
	type EarlierMessageSearch,
	MessageSearchLine,
	useMessageSearch,
} from './composer-history-search-line.js'
import {
	type HistoryWalk,
	activeWalk,
	caretAfterStep,
	historyCounter,
	stepHistory,
} from './composer-history.js'
import {
	DRAFT_LIMIT,
	PASTE_FILED_NOTICE,
	PASTE_HELD_BACK_NOTICE,
	UNSUPPORTED_ATTACHMENTS_HINT,
	composerBoxDescription,
	composerPlaceholder,
	composerPlaceholderTitle,
	decidePaste,
	pasteAsFile,
	pasteOverflow,
	pasteOverflowNotice,
	queueKeyName,
	queueModifierName,
	stopTooltip,
} from './composer-input.js'
import { decideComposerKey, isComposing } from './composer-keys.js'
import { placeListMenu } from './composer-list-menu.js'
import { type MentionIndex, mentionList, mentionNames } from './composer-mention-list.js'
import { ComposerMentionMenu, MENTION_MENU_ID } from './composer-mention-menu.js'
import { useNamedMentions, withNamed } from './composer-mention-sources.js'
import {
	type ActiveMention,
	activeMention,
	applyMention,
	filterSlash,
	mentionPieces,
	mentionText,
	mirrorParts,
	moveHighlight,
	pickSlash,
	renamedSlash,
	slashLine,
	slashQuery,
} from './composer-menu-model.js'
import { defaultPermissionModes } from './composer-permissions.js'
import { ComposerPlanApproval } from './composer-plan-approval.js'
import {
	type ComposerPlugin,
	type ComposerPluginInventory,
	ComposerPlugins,
} from './composer-plugins.js'
import type { PrPanelControl } from './composer-pr-panel.js'
import { ComposerProjectPicker } from './composer-project-picker.js'
import { ComposerPullRequest } from './composer-pull-request.js'
import { ComposerQuestion } from './composer-question.js'
import { ComposerScheduleReview } from './composer-schedule-review.js'
import {
	type ComposerPermissionMode,
	ComposerPermissions,
	ComposerSettings,
} from './composer-settings.js'
import { ComposerSkillSave } from './composer-skill-save.js'
import { ComposerSlashMenu, SLASH_MENU_ID } from './composer-slash-menu.js'
import { ComposerSurface } from './composer-surface.js'
import { useTwoPartDock } from './composer-two-part.js'
import { anotherMenuOpen, unlessAnotherMenu } from './context-menu-rules.js'
import { leavesBox } from './early-keys.js'
import { heldListing, listingAge } from './file-listing.js'
import { prepareIndex } from './file-panel/file-search.js'
import { automaticChoiceNote } from './first-open-note.js'
import { type ComposerGoal, GoalChip } from './goal.js'
import { type EngineSurfaceControl, engineLabel } from './harness-picker.js'
import { HomeBelow, HomeHeading, useHomeTravel } from './home-screen.js'
import {
	ArrowUpIcon,
	ChevronDownIcon,
	FileDiffIcon,
	ListTodoIcon,
	LoaderCircleIcon,
	PaperclipIcon,
	PlusIcon,
	SearchIcon,
	TerminalIcon,
} from './icons.js'
import {
	type LineReference,
	QUOTE_LIMIT,
	QUOTE_SHORTENED,
	formatReferenceDraft,
	inProjectPath,
	liveReference,
	prReference,
	readReferenceDraft,
	referenceKey,
	referenceLabel,
	relativeToProject,
} from './line-reference.js'
import { MENU_OFFSET } from './menu-metrics.js'
import { modelCatalogueDisplayCacheForApi } from './model-catalogue-display-cache.js'
import { effortLabel, resolveEffort } from './model-choice.js'
import { modelNamed } from './model-name.js'
import { HYPERMODE_BLOCKED, type ModelChoice, ModelPicker } from './model-picker.js'
import { isMaterialPaste } from './paste-ranges.js'
import type { PendingMessages } from './pending-messages.js'
import { type PendingActions, PendingTail } from './pending-tail.js'
import { usePresence } from './presence.js'
import { DEFAULT_HOME_HEADING } from './project-home.js'
import { afterQuietPeriod } from './project-stage.js'
import { markCommand, marksOf, shellDraftKey } from './shell-mode.js'
import {
	type OwnSlashRow,
	type SlashHandlers,
	type SlashRefusals,
	type SlashRow,
	noEffortLevel,
	ownRows,
	refusedSlash,
	slashRows,
	slashRowsHeldBack,
} from './slash-actions.js'
import { type TurnProgress, TurnProgressStrip } from './turn-progress.js'
import { Button } from './ui/button.js'
import { floatingPadding } from './ui/floating.js'
import { Popover, PopoverPopup, PopoverTrigger } from './ui/popover.js'
import { Textarea } from './ui/textarea.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import { useStateKey } from './view-state.js'
import {
	dropBoxKey,
	dropKeyOnceMade,
	refuseDrops,
	waitingDropsFor,
	windowDrop,
} from './window-drop.js'
import './composer.css'
import './menu.css'
import { type ThreadUsage, outlivesTurn } from '../shared/projection.js'
import { readShellRecord, runningShellRecord } from '../shared/shell-record.js'
import { caretInCode, draftShape } from './composer-shape.js'
import type { ContextPanelSource } from './context-panel.js'
import { ContextReadout, ContextRing } from './context-ring-view.js'
import { UsageIndicator, type UsageLimitsControl } from './usage-limits-popover.js'

/**
 * The picker's modes are the ones this window offers. The kernel's old `auto`,
 * saved by earlier versions as Full access, is shown as Full access (`bypass`).
 */
function composerPermissionMode(mode: ReviewMode | undefined): ComposerPermissionMode {
	return mode === 'auto' ? 'bypass' : (mode ?? 'prompt')
}

const PROVIDER_EMPTY_HELP =
	'Namzu needs a model to reply. Sign in, or add a key, and it can answer. If you already use Claude Code or Codex here, Namzu will use that sign-in.'

/** The review state in plain words, for the pull request chip's tooltip and name. */
const DEFAULT_STARTERS = ['Explore this project', 'Review a change', 'Plan a task'] as const
const NO_COMMANDS: readonly DesktopCommand[] = []

/** What the waiting rows keep of a pane a card has filled: the list's floor in pending-tail.css. */
const PENDING_ROW = 44

const TOUCH_POINTER = '(pointer: coarse)'

/** Whether the main pointer is a finger, which has no Esc key to stop a reply with. */
function useTouchPointer(): boolean {
	return useSyncExternalStore(
		(changed) => {
			const query = window.matchMedia?.(TOUCH_POINTER)
			query?.addEventListener('change', changed)
			return () => query?.removeEventListener('change', changed)
		},
		() => window.matchMedia?.(TOUCH_POINTER).matches === true,
		() => false,
	)
}

/** Whether this run has already told the person how to take a suggestion. */
let suggestionHintGiven = false

/** Names what the "/" list left out; sending one of them says why. */
function commandProblems(commands: readonly DesktopCommand[]): string {
	const names = commands.filter((command) => command.problem).map((command) => `/${command.name}`)
	const named = names.slice(0, 3).join(', ')
	const more = names.length > 3 ? ` and ${names.length - 3} more` : ''
	return `Could not load ${named}${more}. Send one to see why.`
}

/** A press of the key for a composer control: which, and a count that rises with each. */
export interface ComposerKeyPress {
	action: 'mode' | 'effort' | 'raise-effort' | 'lower-effort' | 'toggle-plan-mode'
	count: number
}

/** Names a file of the "@" list in the message box, a folder with "/" after its name. */
export type NameInBox = (path: string) => void

export function Composer({
	draftDisabled = false,
	arriving = false,
	blockedNotice,
	inputRef,
	variant = 'default',
	draft: storedDraft,
	onDraftChange: saveDraft,
	commandTyped = false,
	suggestion,
	onOpenReference,
	onRemoveComment,
	onReplaceAttachment,
	onMaterialPaste,
	providers,
	connected,
	toolsAvailable = connected,
	pluginsSupported = true,
	modelSelectionReady = connected,
	providersLoading = false,
	onOpenModelSettings,
	catalogueReady,
	loadCatalogue,
	modelPending = false,
	startingEngine,
	startFailed,
	choice,
	onChoiceChange,
	auto,
	choiceUnchosen,
	allowRunningModelPick,
	deferredModel,
	running,
	stopping = false,
	history = [],
	earlier,
	liveInputSupported = false,
	enterBehavior,
	followUp,
	sending,
	pending,
	onEditPending,
	pendingActions,
	pendingEditing = null,
	usage,
	limits,
	contextPanel,
	pullRequest,
	onSend,
	onSendStay,
	onQueue,
	onNameModel,
	onStop,
	stoppable = false,
	holding = false,
	summarising = false,
	projectName,
	noProject,
	starters = DEFAULT_STARTERS,
	startersAfterGreeting = false,
	projectId,
	sessionId,
	projectPath,
	workFolder,
	worktreeSwitch,
	projects,
	onSelectProject,
	computerLabel = 'This computer',
	harnessView,
	harnessBusy = false,
	onHarnessChange,
	onRecheckEngines,
	attachmentsSupported = true,
	reviewModes,
	notice,
	topSlot,
	noticeSlot,
	progress,
	permissionEngine,
	permissionScope,
	draftOwner,
	shellOffered = false,
	shellPending = false,
	onLeaveProject,
	onOpenProject,
	onCreateProject,
	emptyHeading = DEFAULT_HOME_HEADING,
	emptyHeadingParts,
	starterText = starterDraft,
	opening = false,
	noFolderProjects = false,
	empty,
	permissions,
	palNames,
	palRunning,
	onApproval,
	onOpenScript,
	threadsToo,
	onOpenThread,
	onAnswerQuestion,
	handoff,
	onShowHandoffTab,
	onContinueHandoff,
	onStopHandoff,
	attachments,
	attachmentsBusy,
	onAttach,
	onAddFiles,
	onFilesWaiting,
	madeHere = false,
	onRemoveAttachment,
	settings,
	capabilities,
	onModelMenuOpen,
	onSettingsChange,
	onPermissionModePicked,
	plugins,
	pluginsLoading,
	onOpenPlugins,
	onSetPluginEnabled,
	speechControl,
	listening,
	speechStatus,
	surface,
	slashHandlers,
	slashRefusals,
	goal,
	userCommands = NO_COMMANDS,
	onAttachCopy,
	onCommandsWanted,
	loadProjectFiles,
	loadMentions,
	filesId,
	nameRef,
	toolServers,
	modelMenuRequest = 0,
	keyPress,
}: {
	/** Raised by one each time something outside the composer asks for the model menu to open. */
	modelMenuRequest?: number
	/** The last key that asked for one of the composer's controls. */
	keyPress?: ComposerKeyPress
	/** What the "/" list can run here; a command without a handler is not listed. */
	slashHandlers?: SlashHandlers
	/** Commands that cannot run now, and why: the line stays in the box and is never sent. */
	slashRefusals?: SlashRefusals
	/** Present where this conversation can have a goal. */
	goal?: ComposerGoal
	/** The person's own commands and skills, listed after the window's rows; picking one writes it. */
	userCommands?: readonly DesktopCommand[]
	/** The "/" menu opened: the list of the person's commands is read again. */
	onCommandsWanted?: () => void
	/** Attaches a copy of a file the draft names by path, in place of the name. */
	onAttachCopy?: (path: string) => void
	/** Reads a folder's file list for the "@" list; absent where files cannot be named. */
	loadProjectFiles?: (filesId: string) => Promise<ProjectFileList>
	/** What the "@" list reads when that is not the project: a conversation's own folder. */
	filesId?: string
	/** Reads the agents, skills, plugins and earlier conversations "@" can name besides files. */
	loadMentions?: () => Promise<DesktopMentions>
	/** Filled with the way to name a file from outside the box, while "@" is offered here. */
	nameRef?: RefObject<NameInBox | null>
	/** The plus menu's tool server list; absent where the project has none to show. */
	toolServers?: AddMenuToolServers
	speechControl?: ReactNode
	/** Voice input is on and hears the person. */
	listening?: boolean
	/** Voice lines (the one-time agreement, "Listening…", what just happened), drawn right above the box. */
	speechStatus?: ReactNode
	/** "Desktop | CLI": CLI sends open the engine's own command line in a terminal tab. */
	surface?: EngineSurfaceControl
	/** Why sending is blocked right now, in words, shown above the text the person may still type. */
	blockedNotice?: string
	inputRef: RefObject<HTMLTextAreaElement | null>
	variant?: 'default' | 'pal'
	draft: string
	/** `deliberate` says the person typed the change or picked it from the "/" list. */
	onDraftChange: (draft: string, edit?: DraftEdit) => void
	/** The draft's "/name" is one the person wrote, so sending may run it. */
	commandTyped?: boolean
	/** A next message Namzu suggested after its last reply; shown dimmed in the empty box. */
	suggestion?: string
	onOpenReference?: (reference: LineReference) => void
	/** Removes a comment on a passage of a reply. */
	onRemoveComment?: (reference: LineReference) => void
	/** Saves a marked copy over a picture in the box. */
	onReplaceAttachment?: (id: string, file: File, notes: string) => Promise<void>
	/** Text the person pasted that is long enough to be material, and where it went. */
	onMaterialPaste?: (paste: { start: number; text: string }) => void
	providers: ProviderView
	connected: boolean
	/** Chat admission does not imply that guest tools are available. */
	toolsAvailable?: boolean
	pluginsSupported?: boolean
	/** Catalogue access does not require a Pal's execution computer. */
	modelSelectionReady?: boolean
	providersLoading?: boolean
	/** Opens Settings ▸ Models; the empty state's one action when no provider can answer. */
	onOpenModelSettings?: () => void
	/**
	 * The catalogue may be read: it needs the providers, not the draft settings, so it starts
	 * while those still load. Defaults to `modelSelectionReady`.
	 */
	catalogueReady?: boolean
	/** Reads a model list without the project's engine, for a box that has none. */
	loadCatalogue?: ((provider: string) => Promise<ModelCatalogueView>) | undefined
	/** The model choice is still resolving, so the trigger draws no prompt and no raw id. */
	modelPending?: boolean
	startingEngine?: HarnessView['selected']
	/** The engine failed to answer, so "Starting…" would be a claim of progress that no longer holds. */
	startFailed?: boolean
	choice: ModelChoice
	/** Nothing was ever chosen for this pane; the picker settles on the recommended model. */
	choiceUnchosen?: boolean
	allowRunningModelPick?: boolean
	deferredModel?: boolean
	onChoiceChange: (choice: ModelChoice, source?: 'person') => void
	/** Auto (the model side decides per task) is offered for this conversation. */
	auto?: { active: boolean; onSelect: () => void }
	running: boolean
	/** Stop was asked for and the reply has not ended yet. */
	stopping?: boolean
	/** What the person sent in this conversation, oldest first, for the up arrow. */
	history?: readonly string[]
	/** Everything the person sent in this conversation, newest first, read when a search begins. */
	earlier?: EarlierMessageSearch
	liveInputSupported?: boolean
	sending: boolean
	/** Enter was pressed and the message waits for files or for the one before it: it goes by itself. */
	holding?: boolean
	/** When Enter sends, as the settings have it. */
	enterBehavior?: ComposerEnterBehavior
	/** What sending does while a reply runs, as the settings have it. */
	followUp?: FollowUpBehavior
	/** Messages typed while a reply runs; they are drawn in the conversation, the up arrow edits the newest. */
	pending: PendingMessages
	/** Opens a waiting message for editing in the conversation. */
	/** Opens a waiting message for editing; `null` closes the editor. */
	onEditPending: (id: string | null) => void
	/** What a waiting row can do. Without it the rows are not drawn. */
	pendingActions?: PendingActions
	/** The waiting message open for editing; the up arrow leaves the box alone meanwhile. */
	pendingEditing?: string | null
	/** How full the conversation is, as the engine last said; the ring is drawn only when it is complete. */
	usage?: ThreadUsage
	/** What the account behind the provider says about its limits; the indicator opens a popover with it. */
	limits?: UsageLimitsControl
	/** Lets the ring open the context panel; absent when the engine cannot say where the window goes. */
	contextPanel?: ContextPanelSource
	/** The project's branch and its pull request; absent when there is neither to show. */
	pullRequest?: ProjectBranchView & {
		onOpen: () => void
		branches?: BranchControl
		review?: PrPanelControl
	}
	onSend: () => void
	/** Set on the start screen: sends without opening the conversation it starts. */
	onSendStay?: () => void
	onQueue?: () => void
	/**
	 * A "/model <name>" is being looked up: a message sent meanwhile waits for it. The answer is
	 * called with the model it names, or with nothing where none is taken.
	 */
	onNameModel?: () => (found?: { provider: string; model: string }) => void
	onStop: () => void
	/** A message is on its way: Stop is offered before its reply starts. */
	stoppable?: boolean
	/** The conversation is being summarised, which is what Stop then stops. */
	summarising?: boolean
	projectName: string
	/** The conversation belongs to no project: its name is not one to show as a project's. */
	noProject?: boolean | undefined
	/** The ideas under an empty conversation; a chat without a project gets ones that need no files. */
	starters?: readonly [string, string, string]
	/**
	 * A project chat that holds only the welcome (or an older greeting) and nothing of the person's
	 * yet: the starters stay as a strip above the box, and a click fills the box, never sends.
	 */
	startersAfterGreeting?: boolean
	projectId: string
	sessionId?: string
	projectPath: string
	/** The folder the conversation works in, where that is a worktree and not the project's. */
	workFolder?: string
	/** The worktree switch of a new conversation, drawn beside its branch. */
	worktreeSwitch?: ReactNode
	projects?: readonly ProjectView[]
	onSelectProject?: (project: ProjectView) => void
	computerLabel?: string
	harnessView?: HarnessView
	harnessBusy?: boolean
	onHarnessChange?: (engine: HarnessView['selected']) => void
	/** Reads the engines again, after a program was installed. */
	onRecheckEngines?: () => Promise<unknown>
	attachmentsSupported?: boolean
	reviewModes?: readonly ComposerPermissionMode[]
	/** One line the app wants said under the box, such as a mode that was closed since last time. */
	notice?: string
	permissionEngine?: HarnessView['selected']
	permissionScope?: string
	/** Whose words the box holds: a conversation, or a new one's place. One box serves them all. */
	draftOwner?: string
	/** "!" typed into the empty box turns it into a command line, run as the terminal runs one. */
	shellOffered?: boolean
	/** The box is drawn before it is known whether commands run in its folder. */
	shellPending?: boolean
	onLeaveProject?: () => void
	onOpenProject: () => void
	onCreateProject?: () => void
	/** The line above an empty conversation. */
	emptyHeading?: string
	/** The heading in parts, when it names a project: the name is drawn in the display face. */
	emptyHeadingParts?: { before: string; name: string; after: string }
	/** What an idea of the new conversation puts in the box. */
	starterText?: (label: string) => string
	/** The project of this new conversation is still connecting; the model's place says so. */
	opening?: boolean
	/** No folder project exists yet: the project chip only adds one. */
	noFolderProjects?: boolean
	empty: boolean
	permissions: PermissionView[]
	/** Pal names by ID, for an approval that names a Pal only by ID. */
	palNames?: ReadonlyMap<string, string>
	palRunning?: ReadonlySet<string>
	onApproval: (permission: PermissionView, response: PermissionResponse) => unknown
	/** Opens the script a command's approval card names; absent where the shell cannot show a file. */
	onOpenScript?: (script: { name: string; path: string }) => void
	/** A project chat with threads: its standing yes covers them. */
	threadsToo?: boolean
	/** Opens the thread a card asks for. */
	onOpenThread?: (sessionId: string, name: string) => void
	/** Answers a question the agent put to the person; absent in a shell that cannot carry one. */
	onAnswerQuestion?:
		| ((permission: PermissionView, response: QuestionResponse) => unknown)
		| undefined
	/** A turn a tool paused for the person: the card offers Continue and Stop. */
	handoff?: DesktopTurnHandoff | undefined
	/** Reveals the agent's tab in the Browser pane; given only when the card sends the person there. */
	onShowHandoffTab?: (() => void) | undefined
	onContinueHandoff?: (() => unknown) | undefined
	onStopHandoff?: (() => unknown) | undefined
	/** A card above the box that is not an approval: a finished screen recording waiting for Send. */
	topSlot?: ReactNode
	/** A note above the box that stays mounted, out of sight, while an approval stands there. */
	noticeSlot?: ReactNode
	/** The running reply's plan step and changed lines; absent outside a running reply. */
	progress?: TurnProgress | undefined
	attachments: AttachmentView[]
	draftDisabled?: boolean
	/** The words are for a conversation that is not on screen yet: nothing is run from them here. */
	arriving?: boolean
	attachmentsBusy: boolean
	onAttach: () => void
	/** `waited`: these were dropped earlier and held until the box could take them. */
	onAddFiles: (files: File[], waited?: boolean) => void
	/** Files were dropped that the box holds for now. */
	onFilesWaiting?: () => void
	/** This conversation was made from the home's box, which was on screen until now. */
	madeHere?: boolean
	onRemoveAttachment: (id: string) => void
	settings: DesktopSendOptions
	capabilities: ComposerModelSettings | null
	/** Told each time the model menu opens. */
	onModelMenuOpen?: (() => void) | undefined
	onSettingsChange: (settings: DesktopSendOptions) => void
	/** The person chose a mode in the picker itself, which is remembered for the project. */
	onPermissionModePicked?: (mode: ComposerPermissionMode) => void
	plugins?: ComposerPluginInventory
	pluginsLoading: boolean
	onOpenPlugins: () => void
	onSetPluginEnabled: (plugin: ComposerPlugin, enabled: boolean) => Promise<void>
}) {
	const compact = variant === 'pal'
	const centered = empty && !compact
	// The tray only helps before the first message. It stays mounted for its short exit.
	const trayWanted = centered
	const commandShortcuts = useCommandShortcuts()
	const [trayPresent, trayDone] = usePresence(trayWanted, sessionId)
	const approvalDisabled = !connected || !toolsAvailable || draftDisabled || harnessBusy
	// Files arriving while an earlier add is still being prepared, while the conversation is still
	// opening or while a message is going out wait their turn here; they are not refused.
	const importDisabled = sending || draftDisabled || !connected || !attachmentsSupported
	// Only a real reason refuses a drop, and the middle of the overlay says it. A conversation still
	// opening, connecting or sending is not one: the files wait for it.
	const dropBlocked = !attachmentsSupported ? UNSUPPORTED_ATTACHMENTS_HINT : undefined
	const addFilesRef = useRef(onAddFiles)
	addFilesRef.current = onAddFiles
	const filesWaitingRef = useRef(onFilesWaiting)
	filesWaitingRef.current = onFilesWaiting
	const dropOwner = dropBoxKey(sessionId, draftOwner)
	const waitingDrops = useRef<{ sessionId: string | undefined; files: File[] }>({
		sessionId: dropOwner,
		files: [],
	})
	// Files that wait go with the box when it becomes a conversation's, as the words do.
	useLayoutEffect(() => {
		const waiting = waitingDrops.current
		waiting.sessionId = dropKeyOnceMade(waiting.sessionId, dropOwner, madeHere)
	}, [madeHere, dropOwner])
	const waitingTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
	// Given up on, and said; nor does a message go that was to take them along.
	const giveUpDrops = useRef(() => {})
	giveUpDrops.current = () => {
		clearTimeout(waitingTimer.current)
		if (!waitingDrops.current.files.length) return
		if (waitingDrops.current.sessionId === dropOwner) filesWaitingRef.current?.()
		waitingDrops.current = { sessionId: dropOwner, files: [] }
		if (dropBlocked) windowDrop.say(dropBlocked)
		else refuseDrops()
	}
	const importDisabledRef = useRef(importDisabled)
	importDisabledRef.current = importDisabled
	// The whole window takes the drop; this box is where the files land. One composer takes it, never Pal's.
	useEffect(() => {
		if (compact) return
		return windowDrop.register({
			blocked: dropBlocked,
			area: () => inputRef.current?.closest<HTMLElement>('.chat-stage') ?? null,
			onFiles: (files) => {
				if (!importDisabledRef.current) return addFilesRef.current(files)
				filesWaitingRef.current?.()
				waitingDrops.current = {
					sessionId: dropOwner,
					files: [...waitingDropsFor(waitingDrops.current, dropOwner), ...files],
				}
				// A conversation that never becomes ready says so instead of holding the files for ever.
				clearTimeout(waitingTimer.current)
				waitingTimer.current = setTimeout(() => giveUpDrops.current(), 10_000)
			},
		})
	}, [compact, dropBlocked, inputRef, dropOwner])
	useEffect(() => () => giveUpDrops.current(), [])
	// The conversation turned out to run on an engine that takes no files.
	useEffect(() => {
		if (dropBlocked) giveUpDrops.current()
	}, [dropBlocked])
	useEffect(() => {
		if (importDisabled) return
		clearTimeout(waitingTimer.current)
		const files = waitingDropsFor(waitingDrops.current, dropOwner)
		waitingDrops.current = { sessionId: dropOwner, files: [] }
		if (files.length) addFilesRef.current(files, true)
	}, [importDisabled, dropOwner])
	// Removal stays possible on engines that cannot take attachments, so a draft is never stranded.
	const removeDisabled = sending || attachmentsBusy || draftDisabled || !connected
	const attachmentsStranded = attachments.length > 0 && !attachmentsSupported
	const { text: draft, references } = useMemo(() => readReferenceDraft(storedDraft), [storedDraft])
	// Files named by reference and attached files share one strip, in the order each was added.
	const referenceChips: AttachmentView[] = onOpenReference
		? references.map((reference) => ({
				id: referenceKey(reference),
				name: referenceLabel(reference),
				kind: 'text',
				mediaType: 'text/plain',
				size: 0,
			}))
		: []
	const referenceIds = new Set(referenceChips.map((chip) => chip.id))
	const strip = useOrderAdded([...referenceChips, ...attachments], sessionId ?? '')
	const onDraftChange = (text: string, edit?: DraftEdit) =>
		saveDraft(formatReferenceDraft(text, references), edit)
	/** What a chip that is not a copy of a file says under its name; nothing for a file. */
	const describeReference = (id: string) => {
		const reference = references.find((item) => referenceKey(item) === id)
		// Numbered as their marks on the replies are.
		if (reference?.quote && reference.note !== undefined) {
			const number =
				references.filter((item) => item.quote && item.note !== undefined).indexOf(reference) + 1
			const short = reference.excerpt.endsWith(QUOTE_SHORTENED)
				? `, quote shortened to ${QUOTE_LIMIT.toLocaleString('en-US')} characters`
				: ''
			return {
				note: reference.note
					? `Comment ${number}${short}: ${reference.note}`
					: `Comment ${number}${short}`,
				title: reference.excerpt,
				words: true,
				openable: true,
			}
		}
		if (reference?.quote)
			return {
				note: reference.excerpt.endsWith(QUOTE_SHORTENED)
					? `Quote, shortened to ${QUOTE_LIMIT.toLocaleString('en-US')} characters`
					: 'Quote',
				title: reference.excerpt,
				words: true,
				openable: false,
			}
		if (reference?.terminal !== undefined)
			return {
				note: 'Excerpt',
				title: reference.excerpt,
				words: true,
				openable: false,
			}
		if (reference?.pr)
			return {
				note: 'From the pull request, not your words',
				title: reference.excerpt,
				words: true,
				openable: false,
			}
		if (reference?.note !== undefined)
			return {
				note: `Comment: ${reference.note}`,
				title: reference.note,
				openable: true,
			}
		if (!reference?.live) return undefined
		const { live, path } = reference
		return {
			note: live === 'folder' ? 'This folder, not a copy' : 'This file, not a copy',
			title: path,
			openable: live === 'file' && relativeToProject(path, workFolder ?? projectPath) !== undefined,
			...(live === 'file' && onAttachCopy
				? {
						action: {
							label: 'Attach a copy',
							onClick: () => onAttachCopy(path),
						},
					}
				: {}),
		}
	}
	const draftEdits = useDraftEdits()
	// What the box holds now, for an answer that arrives after more was written.
	const boxNow = useRef({ words: draft, sessionId, change: onDraftChange })
	// An answer that arrives later writes with what the box holds then, its quotes among it.
	boxNow.current = { words: draft, sessionId, change: onDraftChange }
	const cliMode = !compact && surface?.value === 'cli'
	// A terminal takes only words of the person's own: with a file or another's words in the box the
	// button sends here, and says so.
	const terminalSend =
		cliMode &&
		attachments.length === 0 &&
		!references.some((reference) => reference.pr || reference.terminal !== undefined)
	const boxOwner = draftOwner ?? sessionId ?? projectId
	const [shellSaved, setShellSaved] = useStateKey(shellDraftKey(boxOwner), marksOf(boxOwner))
	// The box holds a command, not a message: what a command cannot take is not offered with it.
	const shell = shellOffered && !compact && !cliMode && shellSaved === '1'
	// A "!" typed before that was known makes the box a command line once it is, as it would have then.
	// It counts only while every change since was an edit of the person's behind it.
	const earlyBang = useRef<{ owner: string; draft: string }>(undefined)
	// biome-ignore lint/correctness/useExhaustiveDependencies: looked at when the answer arrives.
	useEffect(() => {
		const early = earlyBang.current
		if (!shellOffered || early?.owner !== boxOwner) return
		earlyBang.current = undefined
		if (early.draft !== draft) return
		setShellSaved('1')
		onDraftChange(draft.slice(1))
	}, [shellOffered, boxOwner])
	const hasPrompt = storedDraft.trim().length > 0
	const hasDraft = storedDraft.length > 0 || attachments.length > 0
	// Something to send: text or an attachment. Until then the send button stands disabled.
	// A command takes only the words: what is quoted and the files stay for the next message.
	const hasContent = shell ? draft.trim().length > 0 : hasPrompt || attachments.length > 0
	const [pasteNotice, setPasteNotice] = useState<string>()
	// A notice written by a paste outlives the change event that paste causes, and nothing else.
	const keepPasteNotice = useRef(false)
	const [walk, setWalk] = useState<HistoryWalk | null>(null)
	// In the history a command stands as its record, so that walking back to it makes a command again.
	const historyValue = shell ? runningShellRecord(draft) : draft
	const walking = activeWalk(walk, historyValue)
	// Where the caret goes once a recalled message is in the box: its start after an older one, its end after a newer one.
	const caretAfterRecall = useRef<number | null>(null)
	// biome-ignore lint/correctness/useExhaustiveDependencies: the new text is what the caret waits for.
	useLayoutEffect(() => {
		const caret = caretAfterRecall.current
		if (caret === null) return
		caretAfterRecall.current = null
		inputRef.current?.setSelectionRange(caret, caret)
	}, [draft, inputRef])
	const mac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
	const messageSearch = useMessageSearch({
		owner: `${projectId}\0${sessionId ?? ''}`,
		draft,
		input: inputRef,
		earlier:
			sessionId && earlier
				? {
						entries: earlier.entries,
						// The draft keeps what it quotes while other words stand over its own.
						hold: () => {
							const held = earlier.hold()
							const whole = (words: string) => formatReferenceDraft(words, references)
							// The box this search began in, should it end after another one is shown.
							const commandOwner =
								shellSaved === '1' ? (draftOwner ?? sessionId ?? projectId) : undefined
							return {
								show: (words) => held.show(whole(words)),
								end: (words) => {
									// Given up, the search gives back the command line it covered.
									if (words === undefined && commandOwner !== undefined)
										markCommand(marksOf(commandOwner), commandOwner, true)
									held.end(typeof words === 'string' ? whole(words) : words)
								},
							}
						},
					}
				: undefined,
		mac,
		shortcuts: commandShortcuts,
	})
	const searching = messageSearch.search !== null
	// What a search finds is a message: it is not put on a command line, where Enter would run it.
	useEffect(() => {
		if (searching) setShellSaved(null)
	}, [searching, setShellSaved])
	const [caret, setCaret] = useState(0)
	useLayoutEffect(() => {
		if (inputRef.current) caretAfterWords(inputRef.current)
	}, [inputRef])
	// Words the app puts in the box move its caret without a select event, so it is read from the box.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the new text is what moves the caret.
	useLayoutEffect(() => {
		if (inputRef.current) setCaret(inputRef.current.selectionStart)
	}, [draft, inputRef])
	const [focused, setFocused] = useState(false)
	useEffect(() => {
		setFocused(document.activeElement === inputRef.current)
	}, [inputRef])
	// Esc closes a list and keeps the text; the list stays closed until what it was asked about changes.
	const [dismissed, setDismissed] = useState<string | null>(null)
	const [highlight, setHighlight] = useState({ key: '', index: 0 })
	const [modelRequest, setModelRequest] = useState(0)
	const [permissionRequest, setPermissionRequest] = useState(0)
	const [effortRequest, setEffortRequest] = useState(0)
	const [, setViewport] = useState(0)
	const hostRef = useRef<HTMLElement | null>(null)
	const stackRef = useRef<HTMLDivElement>(null)
	const mirrorRef = useRef<HTMLDivElement>(null)
	const commandsEnabled = !compact && !cliMode && !draftDisabled && !shell && !arriving
	// Only a computer with nothing connected shows the card.
	const noProvider = !providersLoading && usableProviders(providers).length === 0 && !cliMode
	// With nothing connected, Enter and the Send button lead to the card that fixes it.
	const focusConnectCard = () =>
		document.getElementById('provider-empty-connect')?.focus({ preventScroll: false })
	const automaticNote =
		empty && !compact && !cliMode && !noProvider
			? automaticChoiceNote(providers, choice, choiceUnchosen === true)
			: undefined
	const cliLabel = engineLabel(harnessView, permissionEngine ?? harnessView?.selected ?? 'namzu')
	// Hypermode is Namzu's own mode, for any level of effort; another engine has no such switch, and
	// a Pal keeps its own settings.
	const hypermodeOffered =
		!compact && (permissionEngine ?? harnessView?.selected ?? 'namzu') === 'namzu'
	// `/context` opens the popover of the mark beside the model, where there is a breakdown to ask for.
	// With nothing counted yet there is no mark until it asks, so it is never sent as a message.
	const [contextRequest, setContextRequest] = useState(0)
	const contextOffered = Boolean(!compact && contextPanel && limits)
	// The commands this box can run: the window's own (from the caller) and the ones it owns itself.
	const namesAsked = useRef(0)
	const chooseNamedRef = useRef<(name: string) => string | undefined>(() => undefined)
	/** Tells the caller how the lookup still out ended. */
	const nameAnswer = useRef<ReturnType<NonNullable<typeof onNameModel>>>(undefined)
	/** A name still being looked up gives way: its answer is not taken. */
	const dropLookup = () => {
		namesAsked.current += 1
		nameAnswer.current?.()
		nameAnswer.current = undefined
	}
	/**
	 * "/model <name>": the model it names is chosen as from the list. The line stays in the box
	 * until the lists have answered, so nothing is sent ahead of the choice and a conversation
	 * left meanwhile keeps the line. One it does not know is said.
	 */
	chooseNamedRef.current = (name) => {
		if (auto && name.toLowerCase() === 'auto') {
			dropLookup()
			auto.onSelect()
			return undefined
		}
		const line = `/model ${name}`
		namesAsked.current += 1
		const asked = namesAsked.current
		const answer = onNameModel?.()
		nameAnswer.current = answer
		const cache = modelCatalogueDisplayCacheForApi(window.namzu)
		void modelNamed(name, providers.available, choice.provider, async (provider) => {
			if (loadCatalogue) return loadCatalogue(provider.id)
			const scope = cache.scope({
				projectId,
				sessionId,
				provider,
				available: providers.available,
				harnessScope: permissionEngine ?? harnessView?.selected ?? 'namzu',
			})
			const read = await cache.load(scope, () =>
				window.namzu.models(projectId, provider.id, sessionId),
			)
			if (!read.current) throw new Error('The model list was read for another place.')
			return read.value
		}).then((found) => {
			// Another conversation, or a later name, is not answered by this one.
			if (asked !== namesAsked.current) return
			if (boxNow.current.sessionId !== sessionId) return answer?.()
			if (!('choice' in found)) {
				answer?.()
				return setPasteNotice(found.problem)
			}
			onChoiceChange(found.choice, 'person')
			answer?.(found.choice)
			// What was written since stays.
			if (boxNow.current.words !== line) return
			boxNow.current.change('')
			setCaret(0)
		})
		return line
	}
	// During a reply a choice counts from the next message, so it is open where the model is.
	const choosesNow = !running || allowRunningModelPick === true
	const handlers = useMemo<SlashHandlers>(() => {
		if (!commandsEnabled) return {}
		const own: SlashHandlers = { ...slashHandlers }
		const settingsReady = !sending && connected && toolsAvailable
		if (modelSelectionReady && choosesNow && !sending && !harnessBusy && !noProvider)
			own.model = (argument) => {
				if (argument) return chooseNamedRef.current(argument)
				setModelRequest((count) => count + 1)
				return undefined
			}
		const levels = capabilities?.effortLevels
		if (hypermodeOffered && choosesNow && !sending && connected) {
			// `/effort hypermode on|off` changes only the mode; `/effort high hypermode on` the level too.
			own.effort = (argument) => {
				const words = argument.trim().toLowerCase().split(/\s+/).filter(Boolean)
				const modeAt = words.length >= 2 ? words.length - 2 : -1
				let mode: boolean | undefined
				let rest = words
				if (modeAt >= 0 && words[modeAt] === 'hypermode') {
					const choice = words[modeAt + 1]
					if (choice !== 'on' && choice !== 'off') {
						setPasteNotice('Use /effort hypermode on, or /effort hypermode off.')
						return `/effort ${argument}`
					}
					mode = choice === 'on'
					rest = words.slice(0, modeAt)
				}
				const next: DesktopSendOptions = { ...settings }
				if (mode !== undefined) {
					// Refused with the one sentence; a level typed with it is still applied.
					if (mode && capabilities?.workflowsOff) setPasteNotice(HYPERMODE_BLOCKED)
					else next.hypermode = mode
				}
				if (rest.length === 0) {
					if (mode === undefined) {
						setModelRequest((count) => count + 1)
						return undefined
					}
					onSettingsChange(next)
					return undefined
				}
				const word = rest.join(' ')
				if (word === 'default' || word === 'auto') {
					onSettingsChange({ ...next, effort: undefined })
					return undefined
				}
				const level = levels?.find(
					(item) =>
						item === word ||
						effortLabel(item).toLowerCase() === word ||
						(word === 'extra' && item === 'xhigh'),
				)
				if (!level) {
					setPasteNotice(noEffortLevel(word, levels))
					return `/effort ${argument}`
				}
				onSettingsChange({ ...next, effort: level })
				return undefined
			}
		} else if (levels?.length && choosesNow && !sending && connected) {
			own.effort = (argument) => {
				const word = argument.trim().toLowerCase()
				if (!word) {
					setModelRequest((count) => count + 1)
					return undefined
				}
				if (word === 'default' || word === 'auto') {
					onSettingsChange({ ...settings, effort: undefined })
					return undefined
				}
				const level = levels.find(
					(item) =>
						item === word ||
						effortLabel(item).toLowerCase() === word ||
						(word === 'extra' && item === 'xhigh'),
				)
				if (!level) {
					setPasteNotice(noEffortLevel(word, levels))
					return `/effort ${argument}`
				}
				onSettingsChange({ ...settings, effort: level })
				return undefined
			}
		}
		const modes =
			reviewModes ?? defaultPermissionModes(permissionEngine ?? harnessView?.selected ?? 'namzu')
		if (settingsReady && modes.includes('plan'))
			own.plan = (argument) => {
				onSettingsChange({ ...settings, permissionMode: 'plan' })
				return argument.trim() || undefined
			}
		if (settingsReady) own.permissions = () => setPermissionRequest((count) => count + 1)
		if (contextOffered) own.context = () => setContextRequest((count) => count + 1)
		return own
	}, [
		commandsEnabled,
		slashHandlers,
		sending,
		connected,
		toolsAvailable,
		modelSelectionReady,
		choosesNow,
		harnessBusy,
		noProvider,
		capabilities?.effortLevels,
		capabilities?.workflowsOff,
		hypermodeOffered,
		settings,
		onSettingsChange,
		reviewModes,
		permissionEngine,
		harnessView?.selected,
		contextOffered,
	])
	const rows = useMemo(
		() => slashRows(handlers, { newConversation: centered }),
		[handlers, centered],
	)
	const refusals = useMemo<SlashRefusals>(
		() =>
			choosesNow
				? (slashRefusals ?? {})
				: {
						...slashRefusals,
						model: 'Wait for the reply to finish.',
						effort: 'Wait for the reply to finish.',
					},
		[choosesNow, slashRefusals],
	)
	const moreLater = slashRowsHeldBack(handlers, centered)
	const listed = useMemo<readonly (SlashRow | OwnSlashRow)[]>(
		() => [...rows, ...ownRows(userCommands, rows)],
		[rows, userCommands],
	)
	const query = commandsEnabled && focused && !searching ? slashQuery(draft, caret) : null
	const matches = useMemo(() => (query === null ? [] : filterSlash(listed, query)), [listed, query])
	const slashAsked = query !== null
	// biome-ignore lint/correctness/useExhaustiveDependencies: read once each time the menu is asked for, not on every render.
	useEffect(() => {
		if (slashAsked) onCommandsWanted?.()
	}, [slashAsked])
	const slashKey = `s:${query}`
	const slashOpen = query !== null && matches.length > 0 && dismissed !== slashKey
	const slashIndex = Math.min(highlight.key === slashKey ? highlight.index : 0, matches.length - 1)
	const mention =
		commandsEnabled &&
		focused &&
		loadProjectFiles &&
		!searching &&
		!slashOpen &&
		query === null &&
		// In a fenced block an "@" is part of the code, and Enter there adds a line.
		!caretInCode(draft, caret)
			? activeMention(draft, caret)
			: null
	const mentionKey = mention ? `m:${mention.start}:${mention.query}` : ''
	// The list is read each time an "@" is started, so what was made since the last one is found and
	// a read that failed is tried again. The list already held stays on screen meanwhile.
	const mentionOf = filesId ?? projectId
	const [files, setFiles] = useState<{
		of: string
		/** The folder the list was read from, as the host names it. */
		root?: string
		age: number
		value: MentionIndex
	} | null>(null)
	// Which "@" is being written: moving on to another one reads again.
	const mentionStart = mention?.start
	// Only the answer to the latest read counts.
	const fileReads = useRef(0)
	// biome-ignore lint/correctness/useExhaustiveDependencies: the reader is a new function each render; an "@" starting is what reads.
	useEffect(() => {
		if (mentionStart === undefined || !loadProjectFiles) return
		const read = ++fileReads.current
		const age = listingAge()
		const mine = (current: typeof files) => current?.of === mentionOf && current.age === age
		const held = (current: typeof files) =>
			mine(current) && current?.value.state === 'ready' ? current : null
		setFiles((current) => held(current) ?? { of: mentionOf, age, value: { state: 'loading' } })
		loadProjectFiles(mentionOf).then(
			(found) => {
				setFiles((current) => {
					// An older read only fills a list that has nothing yet; the newer one still replaces it.
					if (fileReads.current !== read && !(mine(current) && current?.value.state === 'loading'))
						return current
					const { paths, whole } = mentionNames(found)
					const before = held(current)?.value
					// Preparing a large list again costs a pause, so an unchanged one is kept.
					if (
						before?.state === 'ready' &&
						before.truncated === found.truncated &&
						before.index.paths.length === paths.length &&
						before.index.paths.every(
							(path, at) => path === paths[at] && before.whole?.get(path) === whole?.get(path),
						)
					)
						return current
					return {
						of: mentionOf,
						age,
						root: found.root,
						value: {
							state: 'ready',
							index: prepareIndex(paths),
							truncated: found.truncated,
							...(whole ? { whole } : {}),
						},
					}
				})
			},
			() => {
				if (fileReads.current !== read) return
				setFiles((current) => held(current) ?? { of: mentionOf, age, value: { state: 'failed' } })
			},
		)
	}, [mentionStart, mentionOf])
	const named = useNamedMentions(loadMentions, mentionOf, mentionStart)
	const mentionView = useMemo(
		() =>
			mention && files?.of === mentionOf
				? withNamed(mentionList(files.value, mention.query), named, mention.query)
				: ({ kind: 'closed' } as const),
		[mention, files, mentionOf, named],
	)
	const shownMention =
		mention !== null && mentionView.kind !== 'closed' && dismissed !== mentionKey
			? mentionView
			: null
	const mentionOpen = shownMention !== null
	const mentionRows = mentionView.kind === 'rows' ? mentionView.rows : []
	const mentionIndex = Math.min(
		highlight.key === mentionKey ? highlight.index : 0,
		Math.max(0, mentionRows.length - 1),
	)
	const menuOpen = slashOpen ? 'slash' : mentionOpen ? 'mention' : null
	// A list that was closed with Esc opens again once what it was asked about is something else.
	useEffect(() => {
		// A search of earlier messages hides the lists without changing what they were asked about.
		if (searching) return
		if (dismissed !== null && dismissed !== slashKey && dismissed !== mentionKey) setDismissed(null)
	}, [dismissed, slashKey, mentionKey, searching])
	// Files picked from the "@" list stay coloured in the box, as a picked "/name" does.
	const [pickedMentions, setPickedMentions] = useState<readonly string[]>([])
	const livePicked = pickedMentions.filter((token) => draft.includes(token))
	// A suggested next message, until the person types, presses Escape or sends one. Taking it
	// or dismissing it keeps it away for good, even if the box is emptied again.
	const [spentSuggestion, setSpentSuggestion] = useState<string | undefined>(undefined)
	const suggestionShown =
		!shell &&
		suggestion !== undefined &&
		suggestion !== spentSuggestion &&
		!listening &&
		draft === '' &&
		!searching &&
		attachments.length === 0 &&
		!running &&
		!draftDisabled &&
		permissions.length === 0
			? suggestion
			: undefined
	useEffect(() => {
		// Typing anything drops it; a match a search only shows is not typing.
		if (suggestion !== undefined && draft !== '' && !searching) setSpentSuggestion(suggestion)
		// The next message the person sends clears it; whatever comes after is new, even in the same words.
		if (suggestion === undefined) setSpentSuggestion(undefined)
	}, [suggestion, draft, searching])
	// The first suggestion of a run says how to take it; later ones do not repeat it.
	const [hintFor, setHintFor] = useState<string | undefined>(undefined)
	useEffect(() => {
		if (suggestionShown === undefined || suggestionHintGiven) return
		suggestionHintGiven = true
		setHintFor(suggestionShown)
	}, [suggestionShown])
	// "/compact" and the person's own commands run only from a "/name" they wrote; one that would be
	// sent as text is not marked as a command.
	const onlyText = (name: string | undefined) =>
		!commandTyped &&
		(name === 'compact' ||
			// "/goal clear" deletes, and "/goal approve gates" lets commands run: pasted, they are words.
			name === 'goal' ||
			name === 'init' ||
			listed.some((row) => 'own' in row && row.name === name))
	const marked = commandsEnabled ? mirrorParts(listed, draft, slashOpen) : null
	const mirror =
		(marked && !onlyText(marked.command.slice(1)) ? marked : null) ??
		(livePicked.length > 0 || draftShape(draft).some((piece) => piece.kind)
			? { command: '', rest: draft }
			: null) ??
		(suggestionShown ? { command: '', rest: '', ghost: suggestionShown } : null)
	// A window that changes size moves where a list belongs.
	useEffect(() => {
		if (!menuOpen) return
		const again = () => setViewport((count) => count + 1)
		window.addEventListener('resize', again)
		return () => window.removeEventListener('resize', again)
	}, [menuOpen])
	// The box this one's lists and menus sit on.
	useLayoutEffect(() => {
		hostRef.current = inputRef.current?.closest<HTMLElement>('[data-slot="composer-host"]') ?? null
	})
	useBoxFocus(hostRef, inputRef, !compact)
	// The first screen's box has the words above and the controls under them; the docked one takes
	// that shape once it holds more than words that fit beside the controls.
	const dockedTwoParts = useTwoPartDock(
		inputRef,
		!compact && !centered,
		draft,
		attachments.length > 0 || (references.length > 0 && Boolean(onOpenReference)),
	)
	const twoParts = !compact && (centered || dockedTwoParts)
	// The layer behind the box takes the box's type, padding and size, and follows its scroll. It is
	// laid out again whenever the box's own width changes (a side pane opening, a window resized), not
	// only when the text does, so a long suggestion never runs past the composer.
	const layMirror = useCallback(() => {
		const box = inputRef.current
		const layer = mirrorRef.current
		const stack = stackRef.current
		if (!box || !layer || !stack) return
		copyBoxText(box, layer)
		// A suggestion alone is one line that ends in an ellipsis; typed text wraps as the box does.
		const ghostOnly = layer.hasAttribute('data-ghost-only')
		layer.style.whiteSpace = ghostOnly ? 'nowrap' : 'pre-wrap'
		layer.style.textOverflow = ghostOnly ? 'ellipsis' : ''
		const boxRect = box.getBoundingClientRect()
		const stackRect = stack.getBoundingClientRect()
		layer.style.top = `${boxRect.top - stackRect.top + box.clientTop}px`
		layer.style.left = `${boxRect.left - stackRect.left + box.clientLeft}px`
		layer.style.width = `${box.clientWidth}px`
		layer.style.height = `${box.clientHeight}px`
		layer.scrollTop = box.scrollTop
	}, [inputRef])
	// biome-ignore lint/correctness/useExhaustiveDependencies: it is redrawn with every change of the text it paints.
	useLayoutEffect(layMirror, [
		layMirror,
		mirror?.command,
		mirror?.rest,
		mirror?.ghost,
		draft,
		livePicked.length,
	])
	useEffect(() => {
		const stack = stackRef.current
		if (!stack || typeof ResizeObserver === 'undefined') return
		const watch = new ResizeObserver(() => layMirror())
		watch.observe(stack)
		return () => watch.disconnect()
	}, [layMirror])
	// Where the "/" list sits: flush on the box's top edge, its left 16 before the text.
	const placeSlash = () => {
		const box = inputRef.current
		const host = hostRef.current
		if (!box || !host) return placeListMenu({ left: 8, bottomEdge: 0, width: 240 })
		const textLeft =
			box.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(box).paddingLeft || '0')
		const edges = host.getBoundingClientRect()
		return placeListMenu({
			left: textLeft - 16,
			bottomEdge: edges.top,
			...(centered ? { topEdge: edges.bottom } : {}),
			width: 240,
		})
	}
	// Where the "@" list sits: its left at the "@", its bottom on the top of the line that holds it.
	const placeMention = () => {
		const box = inputRef.current
		if (!box || !mention) return placeListMenu({ left: 8, bottomEdge: 0, width: 420 })
		const point = caretPoint(box, mention.start)
		return placeListMenu({
			left: point.x,
			bottomEdge: point.lineTop,
			...(centered && hostRef.current
				? { topEdge: hostRef.current.getBoundingClientRect().bottom }
				: {}),
			width: 420,
		})
	}
	const runRow = (row: SlashRow, argument: string) => {
		const back = row.run(argument)
		if (typeof back === 'string') {
			caretAfterRecall.current = back.length
			// The line the person just ran goes back, still theirs.
			onDraftChange(back, 'picked')
			setCaret(back.length)
		}
	}
	const pickRow = (row: SlashRow | OwnSlashRow) => {
		// The person's own command never runs from the list: sending the written line does.
		// Picking "/goal" turns the box into the goal's: the objective is written next, with no name.
		const pick =
			'own' in row
				? { text: `/${row.name} `, run: false }
				: row.id === 'goal'
					? { text: '', run: true }
					: pickSlash(row)
		setWalk(null)
		setDismissed(null)
		if (pick.run && !('own' in row)) {
			onDraftChange('')
			setCaret(0)
			runRow(row, '')
			return
		}
		caretAfterRecall.current = pick.text.length
		onDraftChange(pick.text, 'picked')
		setCaret(pick.text.length)
	}
	// The list held may still be the one of the conversation shown before.
	const listedRoot =
		mentionOf === projectId
			? (workFolder ?? projectPath)
			: files?.of === mentionOf
				? files.root
				: undefined
	const writeMention = (
		path: string,
		value: string,
		at: number,
		start: ActiveMention,
		root?: string,
		// Where the words first differ, when that is before the "@".
		from = start.start,
	) => {
		const next = applyMention(value, at, start, path)
		// A folder is also named the way a dropped one is, so the message says where it is.
		const folder = path.endsWith('/') && root ? inProjectPath(root, path) : undefined
		const named =
			folder && !references.some((reference) => reference.live && reference.path === folder)
				? [...references, liveReference(folder, 'folder')]
				: references
		const written = formatReferenceDraft(next.value, named)
		// The box's own limit, which a write from code passes by.
		if (written.length > DRAFT_LIMIT) return
		const token = mentionText(path).trimEnd()
		setPickedMentions((list) => (list.includes(token) ? list : [...list, token]))
		caretAfterRecall.current = next.caret
		setWalk(null)
		// One write, said to change the words from where they first differ: what was pasted after moves along.
		saveDraft(written, { kind: 'other', start: from })
		setCaret(next.caret)
	}
	const pickFile = (path: string) => {
		if (mention) writeMention(path, draft, caret, mention, listedRoot)
	}
	// A file named from outside the box, from the Files tree or a reply's link, goes where the caret
	// is, as if it had been picked with "@" there. What is typed stays.
	const addNamed = useRef<(path: string, root?: string) => void>(() => {})
	addNamed.current = (path, root) => {
		const end = Math.min(inputRef.current?.selectionEnd ?? draft.length, draft.length)
		const space = end > 0 && !/\s/.test(draft.charAt(end - 1)) ? ' ' : ''
		const at = end + space.length
		const value = `${draft.slice(0, end)}${space}${draft.slice(end)}`
		writeMention(path, value, at, { start: at, query: '', quoted: false }, root, end)
		inputRef.current?.focus()
	}
	const mentionOfNow = useRef(mentionOf)
	mentionOfNow.current = mentionOf
	useImperativeHandle<NameInBox | null, NameInBox | null>(nameRef, () =>
		commandsEnabled && loadProjectFiles
			? (path: string) => {
					const root = listedRoot ?? heldListing(mentionOf)?.root
					if (!path.endsWith('/') || root) return addNamed.current(path, root)
					// A conversation's own folder has no project path, so its place is asked for.
					const named = (found?: string) => {
						if (mentionOfNow.current === mentionOf) addNamed.current(path, found)
					}
					void loadProjectFiles(mentionOf).then(
						(found) => named(found.root),
						() => named(),
					)
				}
			: null,
	)
	const takeLongText = (text: string) => {
		if (importDisabled) {
			setPasteNotice(PASTE_HELD_BACK_NOTICE)
			return
		}
		setPasteNotice(PASTE_FILED_NOTICE)
		onAddFiles([pasteAsFile(text)])
	}
	/** A command whose own words are the message: its name leaves the box. False for anything else. */
	const takeCommandName = (): boolean => {
		if (!commandsEnabled) return false
		const line = slashLine(rows, draft)
		const row = line && rows.find((item) => item.name === line.entry.name)
		if (!row || !line?.argument || !('sends' in row && row.sends) || onlyText(row.name))
			return false
		setWalk(null)
		// Only the name and the space after it: what is named or pasted under the words goes with them,
		// an indented paste with its indentation.
		const rest = draft.replace(/^\s*\/\S+\s/, '')
		onDraftChange(rest, { kind: 'other', start: 0 })
		setCaret(rest.length)
		return true
	}
	/** The line runs a command of the window's here, instead of being a message. */
	const runsHere = (): boolean => {
		const line = slashLine(rows, draft)
		return (
			line !== null && !onlyText(line.entry.name) && !(line.entry.sends && line.argument !== '')
		)
	}
	const queueDraft = () => {
		// What goes out is what the box shows: a match shown by a search is taken first.
		messageSearch.keep()
		// A command of the window's runs, or says why it cannot; waiting, it would be sent as words.
		if (commandsEnabled && (refusedSlash(refusals, draft) || runsHere())) {
			submit()
			return
		}
		takeCommandName()
		onQueue?.()
	}
	// Sending follows the person's choice for a running reply; a draft that cannot be held is sent.
	const sendDraft = () => {
		if (followUp === 'queue' && canQueue) onQueue?.()
		else onSend()
	}
	// A goal is taken from a "/goal ..." line, or from anything written while the box takes a goal.
	// The box keeps the words until the goal has them.
	const takeGoal = (): boolean => {
		if (!goal || !commandsEnabled) return false
		const line = slashLine(rows, draft)
		const named = line?.entry.name === 'goal' && !onlyText('goal') ? line.argument : undefined
		const words = named || (goal.writing && !line ? draft.trim() : undefined)
		if (!words) return false
		const sent = { words: draft, sessionId }
		goal.onSubmit(words, () => {
			// What was written since, in the same conversation, stays in the box.
			if (boxNow.current.sessionId === sent.sessionId && boxNow.current.words !== sent.words) return
			setWalk(null)
			onDraftChange('')
			setCaret(0)
		})
		return true
	}
	// Enter and the send button first ask whether the box holds a command; one runs and sends no reply.
	const submit = (deliver: () => void = sendDraft) => {
		messageSearch.keep()
		if (takeGoal()) return
		if (commandsEnabled) {
			const said = renamedSlash(draft) ?? refusedSlash(refusals, draft)
			if (said) {
				setPasteNotice(said)
				return
			}
			if (takeCommandName()) {
				deliver()
				return
			}
			const line = slashLine(rows, draft)
			const row = line && rows.find((item) => item.name === line.entry.name)
			if (row && line && !onlyText(row.name)) {
				setWalk(null)
				onDraftChange('')
				setCaret(0)
				runRow(row, line.argument)
				return
			}
		}
		deliver()
	}
	const modelControl = (
		<ModelPicker
			projectId={projectId}
			sessionId={sessionId}
			loadCatalogue={loadCatalogue}
			catalogueHarnessScope={permissionEngine ?? harnessView?.selected ?? 'namzu'}
			providers={providers}
			choice={choice}
			unchosen={choiceUnchosen}
			onChange={(value, source) => {
				// A model picked by hand is newer than a name still being looked up.
				if (source === 'person') dropLookup()
				onChoiceChange(value, source)
			}}
			auto={
				auto && {
					...auto,
					onSelect: () => {
						dropLookup()
						auto.onSelect()
					},
				}
			}
			catalogueEnabled={
				// An explicit `catalogueReady` already answers for the engine switch; `harnessBusy` here also
				// counts tab restore and loading, which must not hold the read back.
				catalogueReady ?? (modelSelectionReady && !harnessBusy)
			}
			personalModels
			openRequest={modelRequest}
			pending={modelPending}
			startingEngine={startingEngine}
			startFailed={startFailed}
			unconnected={noProvider}
			disabled={!choosesNow || sending || !modelSelectionReady || harnessBusy}
			running={running}
			speed={settings.speed}
			onSpeedChange={
				!compact && !auto?.active && permissionEngine === 'namzu'
					? (speed) => onSettingsChange({ ...settings, speed })
					: undefined
			}
			browseWhileDisabled={
				running && modelSelectionReady && !harnessBusy && Boolean(surface && !surface.disabled)
			}
			settings={capabilities}
			onMenuOpen={onModelMenuOpen}
			effortRequest={effortRequest}
			effort={settings.effort}
			onEffortChange={(effort) => onSettingsChange({ ...settings, effort })}
			{...(hypermodeOffered
				? {
						hypermode: {
							on: settings.hypermode ?? capabilities?.hypermodeDefault === true,
							onChange: (on: boolean) => onSettingsChange({ ...settings, hypermode: on }),
						},
					}
				: {})}
			engineControl={
				compact && !surface
					? undefined
					: {
							view: harnessView,
							selected: permissionEngine,
							busy: harnessBusy,
							disabled: compact || !connected || running || sending,
							onSelect: onHarnessChange ?? (() => {}),
							onRecheck: onRecheckEngines
								? async () => {
										await onRecheckEngines()
									}
								: undefined,
							surface,
						}
			}
		/>
	)
	const settingsControl = (
		<ComposerSettings
			engine={permissionEngine ?? harnessView?.selected}
			permissionScope={permissionScope}
			reviewModes={reviewModes}
			permissionMode={composerPermissionMode(settings.permissionMode)}
			disabled={sending || !connected || !toolsAvailable}
			onPermissionModeChange={(permissionMode) => onSettingsChange({ ...settings, permissionMode })}
			openRequest={permissionRequest}
		/>
	)
	const pluginControl = (
		<ComposerPlugins
			scope={JSON.stringify([projectId, sessionId, choice.provider, choice.model])}
			view={
				plugins && {
					...plugins,
					canChange: plugins.canChange && !running && permissions.length === 0,
				}
			}
			loading={pluginsLoading}
			disabled={sending || !connected}
			onOpen={onOpenPlugins}
			onSetEnabled={onSetPluginEnabled}
		/>
	)
	// Namzu is only waiting on the person, so stopping is not an emergency. A thread's card does not
	// hold the chat: the box stays as it is for the next message.
	const waitingOnPerson = permissions.some((request) => !outlivesTurn(request))
	// While a question waits for the person the composer is a one-line bar: the question is above it.
	const waiting = waitingOnPerson && !compact
	const [plusOpen, setPlusOpen] = useState(false)
	const seenMenuRequest = useRef(modelMenuRequest)
	useEffect(() => {
		if (seenMenuRequest.current === modelMenuRequest) return
		seenMenuRequest.current = modelMenuRequest
		if (!compact) return setModelRequest((count) => count + 1)
		// A Pal's model list is inside the plus menu: the menu opens first, and the list a frame later,
		// once it is there to hear the request.
		setPlusOpen(true)
		requestAnimationFrame(() => setModelRequest((count) => count + 1))
	}, [modelMenuRequest, compact])
	const seenKeyPress = useRef(keyPress?.count ?? 0)
	// The permissions each conversation had when the key turned plan mode on, to go back to.
	const beforePlan = useRef(new Map<string, ComposerPermissionMode>())
	const planOwner = draftOwner ?? sessionId ?? projectId
	const planNow = composerPermissionMode(settings.permissionMode) === 'plan'
	useEffect(() => {
		if (!planNow) beforePlan.current.delete(planOwner)
	}, [planNow, planOwner])
	// biome-ignore lint/correctness/useExhaustiveDependencies: one run for each press, with the controls as they stand then.
	useEffect(() => {
		if (!keyPress || seenKeyPress.current === keyPress.count) return
		seenKeyPress.current = keyPress.count
		// Each answers only while the control it stands for would: a Pal's menu is not opened for one
		// that has nothing to show.
		const effortOffered =
			!sending &&
			modelSelectionReady &&
			!harnessBusy &&
			choosesNow &&
			(!capabilities || resolveEffort(capabilities, settings.effort).levels.length >= 2)
		if (keyPress.action === 'raise-effort' || keyPress.action === 'lower-effort') {
			if (!effortOffered) return
			// One stop along the slider, which stands on the first while no level is known.
			const { levels, value } = resolveEffort(capabilities, settings.effort)
			const at = value ? levels.indexOf(value) : 0
			const next = levels[at + (keyPress.action === 'raise-effort' ? 1 : -1)]
			if (next) onSettingsChange({ ...settings, effort: next })
			return
		}
		if (keyPress.action === 'toggle-plan-mode') {
			const modes =
				reviewModes ?? defaultPermissionModes(permissionEngine ?? harnessView?.selected ?? 'namzu')
			if (sending || !connected || !toolsAvailable || !modes.includes('plan')) return
			const mode = composerPermissionMode(settings.permissionMode)
			let next: ComposerPermissionMode = 'plan'
			if (mode === 'plan') {
				const before = beforePlan.current.get(planOwner)
				next = before && modes.includes(before) ? before : 'prompt'
			} else beforePlan.current.set(planOwner, mode)
			onSettingsChange({ ...settings, permissionMode: next })
			return
		}
		const ask =
			keyPress.action === 'effort'
				? !compact || effortOffered
					? () => setEffortRequest((count) => count + 1)
					: undefined
				: !sending && connected && toolsAvailable
					? () => setPermissionRequest((count) => count + 1)
					: undefined
		if (!ask) return
		if (!compact) return ask()
		// A Pal's controls are inside the plus menu, as its model list is.
		setPlusOpen(true)
		requestAnimationFrame(ask)
	}, [keyPress])
	// Send and Stop share one slot, so Stop can appear under a pointer that is already resting there. No
	// pointer-enter reaches a button that was not there, so Stop's tooltip also opens on the first move.
	const [stopTipOpen, setStopTipOpen] = useState(false)
	// A command's record is sent or removed as it is: there are no words of the person's to change.
	const editableRows = pending.rows.filter((row) => row.editable && !readShellRecord(row.text))
	const editingPending = pendingEditing !== null
	/** The waiting message an empty box's Cmd or Ctrl with Enter sends now. */
	const firstWaiting =
		// A file on its way into the box makes it not empty.
		running &&
		!attachmentsBusy &&
		!editingPending &&
		pendingActions?.canSendNow &&
		!pendingActions.disabled
			? pending.rows.find((row) => row.kind === 'queued' && !row.recover && !row.paused)
			: undefined
	const touch = useTouchPointer()
	// Something is on its way out, or waits to be: the arrow spins and takes no press.
	const busyWith =
		sending || holding ? 'Sending' : attachmentsBusy && hasContent ? 'Adding files' : ''
	const sendDisabled = terminalSend
		? !choice.provider || sending || holding || !connected
		: !hasContent ||
			!choice.provider ||
			sending ||
			holding ||
			attachmentsBusy ||
			attachmentsStranded ||
			!connected
	// Send and Stop have one place at the end of the row. While a reply runs it is Stop's, until there
	// is something that can be sent; Esc still stops then. Both are kept where Esc cannot do that: a
	// finger has none, and while a card is above the box Esc answers the card.
	const stopOffered = running || stoppable
	// A kept press keeps the place too: its spinner is what shows that the message will go. A send is
	// refused while the conversation is being summarised, so Stop keeps the place then.
	const sendTakesPlace = !summarising && (holding || (hasContent && !sendDisabled))
	const bothKept = touch || permissions.length > 0
	const stopShown = stopOffered && (bothKept || !sendTakesPlace)
	const sendShown = !stopOffered || bothKept || sendTakesPlace
	// Send that takes Stop's place fades in after it; a change of conversation is not that.
	const [slot, setSlot] = useState({ owner: sessionId, stop: stopShown, swapped: false })
	if (slot.owner !== sessionId || slot.stop !== stopShown)
		setSlot({
			owner: sessionId,
			stop: stopShown,
			swapped: slot.owner === sessionId && slot.stop && !stopShown && sendShown,
		})
	// A Stop that leaves takes its tooltip with it.
	useEffect(() => {
		if (!stopShown) setStopTipOpen(false)
	}, [stopShown])
	// The keys as the person has them, which the hints name.
	const enterInUse = enterBehaviorInUse(commandShortcuts, enterBehavior)
	// A message of several lines is sent by the chord where Enter only adds to them.
	const sendBinding =
		enterInUse === 'multiline' && draft.includes('\n')
			? enterChords(mac)[0]
			: composerBindings('send-message', mac, commandShortcuts, enterBehavior)[0]
	const sendKey = sendBinding ? bindingHint(sendBinding, mac) : null
	const sendHint = sendKey ? ` · ${sendKey}` : ''
	// Sending adds to the running reply, so holding the message for after it is a second thing to do:
	// its key is on the send button's tooltip, and a finger, which has no key, gets a menu beside it.
	// A draft with a file is held by sending it.
	const canQueue =
		running && liveInputSupported && Boolean(onQueue) && !terminalSend && attachments.length === 0
	// A command line runs at once, so there is nothing to hold.
	const holdOffered = canQueue && !shell
	const holdDisabled = sending || draftDisabled || !hasContent
	// With sending set to queue, the second thing to do is the other way round: into the reply.
	const queuesFirst = followUp === 'queue'
	const otherKey = bindingHint(followUpChords(mac, commandShortcuts, enterBehavior)[0], mac)
	const sendsNow = liveInputSupported && attachments.length === 0 && !queuesFirst
	// Where a message would wait for the reply, a command line is still sent at once.
	const sendsDuring = running && (sendsNow || !shell)
	// The box, its title and the send button's tooltip name the same key for holding a message.
	const queueOwn = ownQueueKey(mac, commandShortcuts, enterBehavior, followUp)
	const queueChanged =
		queueOwn !== undefined
			? queueOwn
				? bindingHint(queueOwn, mac)
				: null
			: enterInUse === 'enter'
				? undefined
				: otherKey
	const holdKey = queueKeyName(mac, queueChanged)
	// A goal being written is set here and opens no fresh screen, so staying is not offered for it.
	const canStay = Boolean(onSendStay) && !running && !terminalSend && !goal?.writing
	// Named only where Enter alone sends: elsewhere the chord beside it is what a person needs.
	const stayBinding =
		canStay && enterInUse === 'enter'
			? stayChord(mac, commandShortcuts, enterBehavior, followUp)
			: undefined
	const recallKey = commandHint('composer-older', mac, commandShortcuts) ?? null
	const boxInput = {
		cliMode,
		editableQueued: editableRows.length > 0,
		waitingOnPerson: waiting,
		hasDraft,
		running,
		// A draft with a file waits behind the reply, whatever the engine can take.
		liveInputSupported: liveInputSupported && attachments.length === 0,
		mac,
	}
	const boxDescription = composerBoxDescription({
		...boxInput,
		liveInputSupported: boxInput.liveInputSupported && !queuesFirst,
		editableQueued: boxInput.editableQueued && !editingPending,
		sendKey,
		recallKey: recallKey === 'Up' ? '↑' : recallKey,
	})
	const popoverPlus = (
		<Popover open={plusOpen} onOpenChange={setPlusOpen}>
			<PopoverTrigger
				render={<Button variant="ghost-muted" size="icon-sm" />}
				className={compact ? 'pal-composer-add' : 'composer-add'}
				aria-label="Attachments and message settings"
			>
				<PlusIcon />
			</PopoverTrigger>
			<PopoverPopup
				side="top"
				align="start"
				width="md"
				padding="compact"
				aria-label="Attachments and message settings"
				className="pal-composer-tools"
				// A pick hands the keyboard back to the message box, not to the plus button.
				finalFocus={unlessAnotherMenu(inputRef)}
			>
				<Button
					variant="ghost"
					size="sm"
					className="pal-composer-attach"
					title={ATTACHMENT_PICKER_HINT}
					aria-label="Attach files"
					disabled={importDisabled}
					onClick={() => {
						// The menu has done its job; the chip it adds must not sit under it.
						setPlusOpen(false)
						inputRef.current?.focus()
						onAttach()
					}}
				>
					<PaperclipIcon /> Attach images or files
				</Button>
				{compact && (
					<div className="pal-composer-tool-section">
						<h2>Model</h2>
						{modelControl}
					</div>
				)}
				{compact && (
					<div className="pal-composer-tool-section">
						<h2>Message settings</h2>
						<div className="flex flex-wrap gap-2">{settingsControl}</div>
						<p className="mt-2 text-xs text-muted-foreground">
							These choices apply to the next message.{' '}
							{running && 'Running work keeps its current settings.'}
						</p>
					</div>
				)}
				{pluginsSupported && <div className="pal-composer-tool-section">{pluginControl}</div>}
			</PopoverPopup>
		</Popover>
	)
	const plusControl = compact ? (
		popoverPlus
	) : (
		<ComposerAddMenu
			open={plusOpen}
			onOpenChange={(next) => {
				setPlusOpen(next)
				// Closing hands the keyboard back to the box, whichever way the menu was left, unless a
				// menu opened by that same press has it.
				if (!next)
					requestAnimationFrame(() => {
						if (!anotherMenuOpen()) inputRef.current?.focus()
					})
			}}
			inputRef={inputRef}
			hostRef={hostRef}
			// The first screen's box stands high in its pane, so its menu opens under it.
			below={centered}
			mac={mac}
			triggerClassName="composer-add"
			attach={attachmentsSupported ? { disabled: importDisabled, onAttach } : null}
			slash={
				commandsEnabled && draft === '' && rows.length > 0
					? {
							onOpen: () => {
								setDismissed(null)
								caretAfterRecall.current = 1
								onDraftChange('/')
								setCaret(1)
								setFocused(true)
								requestAnimationFrame(() => inputRef.current?.focus())
							},
						}
					: null
			}
			toolServers={toolServers ?? null}
			plugins={
				pluginsSupported
					? {
							scope: JSON.stringify([projectId, sessionId, choice.provider, choice.model]),
							view: plugins && {
								...plugins,
								canChange: plugins.canChange && !running && permissions.length === 0,
							},
							loading: pluginsLoading,
							disabled: sending || !connected,
							onOpen: onOpenPlugins,
							onSetEnabled: onSetPluginEnabled,
						}
					: null
			}
		/>
	)
	const overlay = useRef<HTMLDivElement>(null)
	const dock = useRef<HTMLDivElement>(null)
	const measureDock = useRef<() => void>(undefined)
	useLayoutEffect(() => {
		const node = overlay.current
		const stage = node?.parentElement
		const bottom = dock.current
		if (!node || !stage || !bottom) return
		// The transcript and the toasts keep clear of the dock, so they read its height.
		const update = () => {
			// The waiting rows are capped against the pane, which a split or a short window makes small.
			const paneHeight = `${stage.clientHeight}px`
			if (stage.style.getPropertyValue('--pane-height') !== paneHeight)
				stage.style.setProperty('--pane-height', paneHeight)
			// While the box travels to its place the height on screen is not the one it rests at.
			if (bottom.hasAttribute('data-travelling')) return
			const dockHeight = bottom.getBoundingClientRect().height
			// What the pane has left for the card and the waiting rows once everything else in the dock
			// has its height. The card is what the person reads, so it has its room first and the rows
			// keep at least one. Their full heights are read, so neither room depends on the other's cap.
			const card = bottom.querySelector(
				'[data-chat-composer-stack] > :is(fieldset, [data-composer-cards])',
			)
			const list = bottom.querySelector('.pending-list')
			const left =
				stage.clientHeight -
				(dockHeight -
					(card?.getBoundingClientRect().height ?? 0) -
					(list?.getBoundingClientRect().height ?? 0))
			const cardRoom = Math.max(0, left - Math.min(list?.scrollHeight ?? 0, PENDING_ROW))
			const listRoom = Math.max(0, left - Math.min(card?.scrollHeight ?? 0, cardRoom))
			for (const [name, value] of [
				['--card-room', `${cardRoom}px`],
				['--pending-room', `${listRoom}px`],
			] as const)
				if (stage.style.getPropertyValue(name) !== value) stage.style.setProperty(name, value)
			const height = `${dockHeight}px`
			if (stage.style.getPropertyValue('--composer-height') !== height)
				stage.style.setProperty('--composer-height', height)
		}
		let resizeFrame: number | undefined
		const scheduleResize = () => {
			if (resizeFrame !== undefined) return
			// Transcript padding also uses this height. Write after resize delivery
			// so mounting an approval banner cannot dirty a sibling observer mid-loop.
			resizeFrame = requestAnimationFrame(() => {
				resizeFrame = undefined
				update()
			})
		}
		const observer = new ResizeObserver(scheduleResize)
		observer.observe(bottom)
		observer.observe(stage)
		update()
		measureDock.current = update
		return () => {
			measureDock.current = undefined
			observer.disconnect()
			if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame)
		}
	}, [])
	const headingId = useId()
	useHomeTravel(centered, sending || running, overlay, dock)
	// A sent or cleared draft makes the box shorter in this frame. Waiting for the observer would
	// leave the conversation room for the old box, and the new message would be painted off its place
	// and then jump to it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: each of these changes the box's height.
	useLayoutEffect(() => {
		measureDock.current?.()
	}, [draft, attachments.length, twoParts])
	// A quick open shows nothing; a slow one says it is opening where the model will be.
	const [openingSaid, setOpeningSaid] = useState(false)
	useEffect(() => {
		if (!opening) return setOpeningSaid(false)
		return afterQuietPeriod(() => setOpeningSaid(true))
	}, [opening])
	const startersShown = empty && !compact && !noProvider && providers.available.length > 0
	// Once something is typed the starters step out of sight but keep their room, so the heading stays put.
	const startersQuiet = storedDraft.length > 0 || attachments.length > 0
	const startersStrip =
		startersAfterGreeting && !empty && !compact && !noProvider && providers.available.length > 0
	const starterButtons = [SearchIcon, FileDiffIcon, ListTodoIcon].map((Icon, index) => {
		const label = starters[index]
		return (
			<button
				type="button"
				key={label}
				onClick={() => {
					const words = starterText(label)
					// A starter is a message: it does not land on a command line.
					setShellSaved(null)
					onDraftChange(words, REPLACED)
					inputRef.current?.focus()
					// The caret goes after the words, to be written on.
					requestAnimationFrame(() =>
						inputRef.current?.setSelectionRange(words.length, words.length),
					)
				}}
			>
				<Icon aria-hidden="true" />
				<span>{label}</span>
			</button>
		)
	})
	return (
		<div
			ref={overlay}
			data-chat-composer-overlay
			data-composer-variant={variant}
			data-home={centered || undefined}
			className="composer-wrap pointer-events-none absolute inset-0 z-20 flex flex-col justify-end"
		>
			{centered && <HomeHeading id={headingId} text={emptyHeading} parts={emptyHeadingParts} />}
			<div ref={dock} data-composer-dock className="w-full shrink-0">
				{startersStrip && (
					<div
						className="starter-actions starter-actions-strip composer-column"
						aria-label="Ideas to get started"
						data-quiet={startersQuiet || undefined}
					>
						{starterButtons}
					</div>
				)}
				<div
					data-chat-composer-stack
					// A card or waiting messages above the box leave a long draft less room.
					data-box-holds={permissions.length > 0 || pending.rows.length > 0 || undefined}
					className="composer-column group/composer-stack pointer-events-auto relative z-10"
				>
					{speechStatus}
					{permissions[0] && (
						<fieldset
							className="m-0 min-w-0 border-0 p-0"
							disabled={approvalDisabled}
							aria-label="Action approval controls"
						>
							{permissions[0].planApproval && onAnswerQuestion ? (
								<ComposerPlanApproval
									key={permissions[0].id}
									conversationId={permissions[0].sessionId}
									requestId={permissions[0].id}
									card={permissions[0].planApproval}
									onAnswer={(response) =>
										approvalDisabled ? false : onAnswerQuestion(permissions[0], response)
									}
								/>
							) : permissions[0].scheduleReview && onAnswerQuestion ? (
								<ComposerScheduleReview
									key={permissions[0].id}
									permission={permissions[0]}
									count={permissions.length}
									onAnswer={(permission, response) =>
										approvalDisabled ? false : onAnswerQuestion(permission, response)
									}
								/>
							) : permissions[0].skillSave && onAnswerQuestion ? (
								<ComposerSkillSave
									key={permissions[0].id}
									permission={permissions[0]}
									count={permissions.length}
									onAnswer={(permission, response) =>
										approvalDisabled ? false : onAnswerQuestion(permission, response)
									}
								/>
							) : permissions[0].question && onAnswerQuestion ? (
								<ComposerQuestion
									key={permissions[0].id}
									permission={permissions[0]}
									count={permissions.length}
									onOpenThread={onOpenThread}
									onAnswer={(permission, response) =>
										approvalDisabled ? false : onAnswerQuestion(permission, response)
									}
								/>
							) : (
								<ComposerApproval
									key={permissions[0].id}
									permission={permissions[0]}
									palNames={palNames}
									palRunning={palRunning}
									count={permissions.length}
									folder={workFolder ?? projectPath}
									projectName={projectName}
									noProject={noProject}
									// Only the Namzu engine keeps a "don't ask again", and a Pal asks its own way.
									conversationAllowance={
										!compact && (permissionEngine ?? harnessView?.selected ?? 'namzu') === 'namzu'
									}
									onAllowEdits={
										!compact &&
										composerPermissionMode(settings.permissionMode) === 'prompt' &&
										(
											reviewModes ??
											defaultPermissionModes(permissionEngine ?? harnessView?.selected ?? 'namzu')
										).includes('accept-edits')
											? () =>
													onSettingsChange({
														...settings,
														permissionMode: 'accept-edits',
													})
											: undefined
									}
									ruleSaving={
										!compact &&
										!approvalDisabled &&
										(permissionEngine ?? harnessView?.selected ?? 'namzu') === 'namzu'
									}
									onOpenScript={onOpenScript}
									threadsToo={threadsToo}
									onOpenThread={onOpenThread}
									onRespond={(permission, response) =>
										approvalDisabled ? false : onApproval(permission, response)
									}
								/>
							)}
						</fieldset>
					)}
					{!permissions[0] && handoff && onContinueHandoff && onStopHandoff && (
						<ComposerHandoff
							key={handoff.checkpointId}
							handoff={handoff}
							disabled={approvalDisabled}
							onContinue={onContinueHandoff}
							onStop={onStopHandoff}
							{...(onShowHandoffTab ? { onShowTab: onShowHandoffTab } : {})}
						/>
					)}
					{noticeSlot && <div hidden={Boolean(permissions[0])}>{noticeSlot}</div>}
					{!permissions[0] && topSlot}
					{/* A note about the conversation itself sits above the box, never inside what you type in. */}
					{deferredModel && (
						<output className="text-xs text-muted-foreground">
							{running
								? 'Your new model starts after this reply. What you add to this reply keeps the current one.'
								: 'Applies to your next message'}
						</output>
					)}
					{notice && (
						<output data-composer-note className="block px-3 pb-1.5 text-xs text-muted-foreground">
							{notice}
						</output>
					)}
					{/* While a card asks, the card is what the person reads. */}
					{progress && !permissions.length && !handoff && <TurnProgressStrip progress={progress} />}
					{pendingActions && (
						// A waiting message's pictures are read back from this conversation.
						<AttachmentSessionContext.Provider value={sessionId}>
							<PendingTail
								pending={pending}
								actions={pendingActions}
								editing={pendingEditing}
								onEditingChange={onEditPending}
							/>
						</AttachmentSessionContext.Provider>
					)}
					<ComposerSurface.Shell
						className={compact ? 'pal-composer-shell' : 'normal-composer-shell'}
					>
						<ComposerSurface.Host>
							<ComposerSurface.Main
								className={waiting ? 'composer-waiting' : undefined}
								data-two-part={twoParts || undefined}
							>
								{compact && plusControl}
								<div
									data-chat-composer-body
									data-resting={false}
									data-approval={permissions.length > 0}
									className="relative"
								>
									{strip.length > 0 && (
										<AttachmentList
											attachments={strip}
											layout="tray"
											label={
												attachments.length > 0
													? 'Attached files'
													: references.some(
																(reference) =>
																	reference.live ||
																	reference.quote ||
																	reference.pr ||
																	reference.terminal !== undefined,
															)
														? 'Referenced files and quotes'
														: 'Line references'
											}
											disabled={(id) =>
												referenceIds.has(id) ? sending || draftDisabled : removeDisabled
											}
											fallbackFocus={inputRef}
											onReplace={onReplaceAttachment}
											describe={describeReference}
											opens={(id) =>
												referenceIds.has(id) && describeReference(id)?.openable !== false
											}
											onOpen={(id) => {
												const reference = references.find((item) => referenceKey(item) === id)
												if (reference) onOpenReference?.(reference)
											}}
											onRemove={(id) => {
												if (!referenceIds.has(id)) return onRemoveAttachment(id)
												// A comment on a passage is removed by what keeps track of its place.
												const going = references.find((item) => referenceKey(item) === id)
												if (going?.quote && going.note !== undefined && onRemoveComment)
													onRemoveComment(going)
												else
													saveDraft(
														formatReferenceDraft(
															draft,
															references.filter((reference) => referenceKey(reference) !== id),
														),
													)
											}}
										/>
									)}
									{attachmentsStranded && (
										<output className="block pb-2 text-xs text-muted-foreground">
											{UNSUPPORTED_ATTACHMENTS_HINT}
										</output>
									)}
									{pasteNotice && (
										<output className="block pb-2 text-xs text-muted-foreground">
											{pasteNotice}
										</output>
									)}
									{walking && (
										<output
											className="block pb-2 text-xs text-muted-foreground"
											data-history-counter
										>
											{historyCounter(walking, history.length)} ·{' '}
											{walking.stash ? '↓ brings back what you were typing' : '↓ goes forward'}
										</output>
									)}
									{messageSearch.search && <MessageSearchLine search={messageSearch.search} />}
									{attachmentsBusy && (
										<output className="pb-2 text-xs text-muted-foreground">Adding files…</output>
									)}
									{blockedNotice && (
										<output className="block pb-2 text-xs text-muted-foreground">
											{blockedNotice}
										</output>
									)}
									{suggestionShown !== undefined && hintFor === suggestionShown && (
										<output
											className="block pb-2 text-xs text-muted-foreground"
											data-suggestion-hint
										>
											Press the right arrow to use this suggestion
										</output>
									)}
									{shell && (
										<output className="composer-shell-pill" title="Runs as a shell command">
											Shell
										</output>
									)}
									<div ref={stackRef} className="composer-input-stack">
										<Textarea
											unstyled
											data-mirror={mirror ? '' : undefined}
											role={menuOpen ? 'combobox' : undefined}
											aria-expanded={menuOpen ? true : undefined}
											aria-controls={
												menuOpen === 'slash'
													? SLASH_MENU_ID
													: menuOpen === 'mention'
														? MENTION_MENU_ID
														: undefined
											}
											aria-activedescendant={
												menuOpen === 'slash'
													? `${SLASH_MENU_ID}-${slashIndex}`
													: menuOpen === 'mention' && mentionRows.length > 0
														? `${MENTION_MENU_ID}-${mentionIndex}`
														: undefined
											}
											aria-autocomplete={menuOpen ? 'list' : undefined}
											onFocus={() => setFocused(true)}
											onBlur={() => setFocused(false)}
											onPointerDown={messageSearch.keep}
											onSelect={(event) => {
												draftEdits.mark(event.currentTarget)
												setCaret(event.currentTarget.selectionStart)
											}}
											onCut={(event) => draftEdits.mark(event.currentTarget)}
											onScroll={(event) => {
												if (mirrorRef.current)
													mirrorRef.current.scrollTop = event.currentTarget.scrollTop
											}}
											className="composer-input"
											data-draft-owner={draftOwner}
											data-shell={shell ? '' : undefined}
											aria-label="Message Namzu"
											aria-describedby={centered ? headingId : undefined}
											aria-description={boxDescription}
											ref={inputRef}
											value={draft}
											maxLength={DRAFT_LIMIT}
											disabled={draftDisabled}
											// An open menu owns Enter and Tab, so their hint would be wrong.
											title={
												menuOpen || listening || shell
													? undefined
													: composerPlaceholderTitle({
															...boxInput,
															sendKey,
															queueKey: queueChanged,
															sendNowKey: queuesFirst ? otherKey : undefined,
														})
											}
											placeholder={
												goal?.writing
													? 'Describe the goal and how you will know it is reached'
													: shell
														? 'Type a shell command'
														: suggestionShown
															? ''
															: composerPlaceholder({
																	...boxInput,
																	compact,
																	cliLabel,
																	slashMenu: commandsEnabled && !centered,
																	queueKey: queueChanged,
																	// With a message waiting, the chord on an empty box sends that one.
																	sendNowKey: firstWaiting
																		? `${queueModifierName(mac)}+Enter`
																		: queuesFirst
																			? otherKey
																			: undefined,
																	listening,
																})
											}
											onChange={(event) => {
												if (keepPasteNotice.current) keepPasteNotice.current = false
												else setPasteNotice(undefined)
												setWalk(null)
												messageSearch.keep()
												setCaret(event.target.selectionStart)
												// Only a typed "!" makes the box a command line: one pasted,
												// dropped or recalled stays text.
												const typed = event.nativeEvent as Partial<InputEvent>
												const bang =
													draft === '' &&
													event.target.value === '!' &&
													typed.inputType === 'insertText'
												if (bang && shellOffered && !shell) {
													setShellSaved('1')
													onDraftChange('')
													return
												}
												const edit = draftEdits.read(event.target, event.nativeEvent)
												// Erased or written over, it is no longer the "!" that was typed.
												earlyBang.current =
													(bang && shellPending) ||
													(earlyBang.current?.owner === boxOwner &&
														earlyBang.current.draft === draft &&
														edit !== 'picked' &&
														edit.start > 0 &&
														!edit.unplaced)
														? { owner: boxOwner, draft: event.target.value }
														: undefined
												onDraftChange(event.target.value, edit)
											}}
											onDrop={(event) => {
												// Files are the window's to take; this is text dragged onto the box.
												if (!attachmentsSupported || event.dataTransfer.files.length) return
												const target = event.currentTarget
												const text = event.dataTransfer.getData('text/plain')
												// A stretch moved within the box adds nothing.
												const moved =
													text === target.value.slice(target.selectionStart, target.selectionEnd)
												if (moved || target.value.length + text.length <= DRAFT_LIMIT) return
												event.preventDefault()
												takeLongText(text)
											}}
											onPaste={(event) => {
												messageSearch.keep()
												draftEdits.mark(event.currentTarget)
												const files = Array.from(event.clipboardData.files)
												const text = event.clipboardData.getData('text/plain')
												const decision = decidePaste({
													text,
													fileCount: files.length,
													importDisabled,
													attachmentsSupported,
												})
												if (decision.action === 'default') {
													const target = event.currentTarget
													if (isMaterialPaste(text))
														onMaterialPaste?.({
															start: target.selectionStart,
															text,
														})
													const left = pasteOverflow({
														current: target.value,
														selectionStart: target.selectionStart,
														selectionEnd: target.selectionEnd,
														// The box counts a line break as one character.
														pasted: text.replace(/\r\n?/g, '\n'),
													})
													// The box would cut the end off without a word: the paste goes in whole as
													// a file, or not at all.
													if (left > 0 && attachmentsSupported) {
														event.preventDefault()
														takeLongText(text)
														return
													}
													keepPasteNotice.current = left > 0
													setPasteNotice(left > 0 ? pasteOverflowNotice(left) : undefined)
													return
												}
												event.preventDefault()
												if (decision.action === 'import') {
													setPasteNotice(undefined)
													onAddFiles(files)
												} else setPasteNotice(decision.notice)
											}}
											onKeyDown={(event) => {
												if (leavesBox(event.nativeEvent)) return
												keepPasteNotice.current = false
												const target = event.currentTarget
												draftEdits.mark(target)
												// Backspace on an empty command line leaves it.
												if (shell && event.key === 'Backspace' && target.value === '') {
													event.preventDefault()
													setShellSaved(null)
													return
												}
												// A search of earlier messages takes its keys before anything else.
												// The arrows' own walk stays: a cancelled search gives back the draft it
												// stood on, and any other words end it by themselves.
												if (messageSearch.onKeyDown(event)) return
												const key = decideComposerKey({
													overrides: commandShortcuts,
													code: event.code,
													getModifierState: (modifier) => event.getModifierState(modifier),
													key: event.key,
													shiftKey: event.shiftKey,
													altKey: event.altKey,
													ctrlKey: event.ctrlKey,
													metaKey: event.metaKey,
													composing: isComposing(event),
													value: target.value,
													selectionStart: target.selectionStart,
													selectionEnd: target.selectionEnd,
													hasDraft,
													editableQueued: editableRows.length > 0,
													sendNowReady: firstWaiting !== undefined,
													editingPending,
													hasHistory: history.length > 0,
													walking: walking !== null,
													canHold:
														running &&
														liveInputSupported &&
														Boolean(onQueue) &&
														!shell &&
														hasPrompt &&
														attachments.length === 0 &&
														!attachmentsStranded,
													commandDuring: running && shell,
													enterBehavior,
													followUp,
													canStay,
													menu: menuOpen,
													canAttach: !importDisabled,
													mac,
													...(suggestionShown
														? {
																suggestion: {
																	running,
																	rtl: getComputedStyle(target).direction === 'rtl',
																},
															}
														: {}),
												})
												if (
													suggestionShown &&
													key.action === 'none' &&
													event.key === 'Escape' &&
													draft === ''
												) {
													// The key took the suggestion away; it stops nothing as well.
													event.preventDefault()
													setSpentSuggestion(suggestionShown)
													return
												}
												switch (key.action) {
													case 'accept-suggestion':
														event.preventDefault()
														if (suggestionShown) {
															setSpentSuggestion(suggestionShown)
															onDraftChange(suggestionShown, REPLACED)
															caretAfterRecall.current = suggestionShown.length
														}
														return
													case 'menu': {
														event.preventDefault()
														if (key.step === 'close') {
															event.stopPropagation()
															event.nativeEvent.stopImmediatePropagation()
															setDismissed(menuOpen === 'slash' ? slashKey : mentionKey)
															return
														}
														// A key held down was pressed on what the box held then.
														if (key.step === 'pick' && event.repeat) return
														if (menuOpen === 'slash') {
															if (key.step === 'pick') {
																const row = matches[slashIndex]
																if (row) pickRow(row)
															} else
																setHighlight({
																	key: slashKey,
																	index: moveHighlight(slashIndex, key.step, matches.length),
																})
														} else if (key.step === 'pick') {
															const row = mentionRows[mentionIndex]
															if (row) pickFile(row.path)
														} else
															setHighlight({
																key: mentionKey,
																index: moveHighlight(mentionIndex, key.step, mentionRows.length),
															})
														return
													}
													case 'attach':
														event.preventDefault()
														inputRef.current?.focus()
														onAttach()
														return
													case 'send-now': {
														event.preventDefault()
														if (event.repeat || !firstWaiting) return
														if (firstWaiting.movable && pendingActions?.onRunInBackground)
															pendingActions.onRunInBackground(firstWaiting)
														else pendingActions?.onSendNow(firstWaiting.id)
														return
													}
													case 'edit-queued': {
														event.preventDefault()
														const newest = editableRows[editableRows.length - 1]
														if (newest) onEditPending(newest.id)
														return
													}
													case 'recall': {
														const step = stepHistory(history, walking, historyValue, key.direction)
														if (!step) return
														event.preventDefault()
														const command = shellOffered ? readShellRecord(step.text) : undefined
														const text = command?.command ?? step.text
														caretAfterRecall.current = caretAfterStep(text, key.direction)
														setWalk(step.walk)
														setShellSaved(command ? '1' : null)
														onDraftChange(text, REPLACED)
														return
													}
													case 'queue':
														event.preventDefault()
														if (!event.repeat && !takeGoal()) queueDraft()
														return
													case 'refused':
														event.preventDefault()
														return
													case 'send':
													case 'send-and-stay':
													case 'steer': {
														event.preventDefault()
														// A key held down was pressed on what the box held then.
														if (event.repeat) return
														const deliver =
															key.action === 'steer'
																? onSend
																: key.action === 'send-and-stay' && onSendStay
																	? onSendStay
																	: sendDraft
														if (
															goal?.writing ||
															(commandsEnabled &&
																(renamedSlash(draft) ||
																	refusedSlash(refusals, draft) ||
																	slashLine(rows, draft)))
														)
															submit(deliver)
														else if (noProvider) focusConnectCard()
														else if (!attachmentsStranded) deliver()
														return
													}
													default:
														return
												}
											}}
										/>
										<div
											ref={mirrorRef}
											className="composer-mirror"
											data-ghost-only={mirror && !mirror.command && !mirror.rest ? '' : undefined}
											aria-hidden="true"
											hidden={!mirror}
										>
											{mirror && (
												<>
													{mirror.command && (
														<span className="composer-mirror-command">{mirror.command}</span>
													)}
													{draftShape(mirror.rest).map((shape, index) =>
														shape.kind ? (
															<span
																key={`${index}:${shape.kind}`}
																className={`composer-mirror-${shape.kind}`}
															>
																{shape.text}
															</span>
														) : (
															mentionPieces(shape.text, livePicked).map((piece, at) =>
																piece.mention ? (
																	<span
																		// biome-ignore lint/suspicious/noArrayIndexKey: the pieces are redrawn whole.
																		key={`${index}:${at}`}
																		className="composer-mirror-command"
																	>
																		{piece.text}
																	</span>
																) : (
																	piece.text
																),
															)
														),
													)}
													{mirror.ghost && (
														<span className="composer-mirror-ghost">{mirror.ghost}</span>
													)}
												</>
											)}
										</div>
									</div>
								</div>
								<div
									data-chat-composer-footer
									className="flex min-w-0 flex-nowrap items-center justify-between gap-2 overflow-visible"
								>
									{!compact && (
										<div className="composer-footer-options">
											{plusControl}
											{goal?.writing && <GoalChip onLeave={goal.onLeave} />}
										</div>
									)}
									<div className="pal-composer-send-actions flex shrink-0 flex-nowrap items-center justify-end gap-2">
										{compact &&
											!waiting &&
											(limits ? (
												<UsageIndicator
													key={sessionId}
													usage={usage}
													control={limits}
													variant="ring"
													panel={contextPanel}
												/>
											) : (
												<ContextRing
													usage={usage}
													{...(contextPanel ? { panel: contextPanel } : {})}
												/>
											))}
										{!waiting && speechControl}
										{stopShown && (
											<Tooltip open={stopTipOpen} onOpenChange={setStopTipOpen}>
												<TooltipTrigger
													onPointerMove={() => setStopTipOpen(true)}
													render={
														<button
															type="button"
															className="composer-stop"
															aria-label={
																stopping
																	? 'Stopping reply'
																	: running
																		? 'Stop reply'
																		: summarising
																			? 'Stop summarising'
																			: 'Stop sending'
															}
															aria-busy={stopping}
															data-stopping={stopping ? 'true' : undefined}
															disabled={draftDisabled}
															onClick={onStop}
														/>
													}
												>
													{stopping ? (
														<LoaderCircleIcon
															className="composer-send-spinner size-3.5"
															aria-hidden="true"
														/>
													) : (
														<span className="composer-stop-square" aria-hidden="true" />
													)}
												</TooltipTrigger>
												<TooltipPopup>
													{stopping
														? 'Stopping this reply…'
														: !running
															? 'Stop · Esc'
															: stopTooltip({
																	waitingOnPerson,
																	liveInputSupported,
																})}
												</TooltipPopup>
											</Tooltip>
										)}
										{slot.swapped && !stopShown && (
											<span className="composer-stop-leaving" aria-hidden="true">
												<span className="composer-stop-square" />
											</span>
										)}
										{sendShown && (
											<Tooltip>
												<TooltipTrigger
													render={
														<button
															type="button"
															className="composer-send"
															data-swapped={slot.swapped || undefined}
															aria-disabled={noProvider && !terminalSend ? true : undefined}
															aria-label={
																busyWith
																	? busyWith
																	: terminalSend
																		? `Open ${cliLabel} in a terminal`
																		: running && sendsNow
																			? 'Send to current reply'
																			: sendsDuring
																				? 'Queue message'
																				: 'Send message'
															}
															aria-busy={busyWith !== ''}
															disabled={sendDisabled}
															onClick={(event) => {
																if (noProvider) {
																	focusConnectCard()
																	return
																}
																// Sending disables the button, which would drop focus to the page.
																const hadFocus = document.activeElement === event.currentTarget
																submit()
																if (hadFocus) requestAnimationFrame(() => inputRef.current?.focus())
															}}
														/>
													}
												>
													{busyWith ? (
														<LoaderCircleIcon
															className="composer-send-spinner size-3.5"
															aria-hidden="true"
														/>
													) : terminalSend ? (
														<TerminalIcon className="size-(--box-glyph)" />
													) : (
														<ArrowUpIcon className="size-(--box-glyph)" />
													)}
												</TooltipTrigger>
												<TooltipPopup>
													{busyWith
														? busyWith
														: terminalSend
															? `Open ${cliLabel} in a terminal${sendHint}`
															: noProvider
																? 'Connect a model to send'
																: sendsDuring
																	? sendsNow
																		? waiting
																			? `Send${sendHint}. A message here closes the request.`
																			: `Add this to the reply in progress${sendHint}. It keeps the current model and approvals.`
																		: waiting
																			? `Queue for the next reply${sendHint}. The request stays open.`
																			: `Queue for the next reply${sendHint}`
																	: `Send message${sendHint}`}
													{stayBinding && !menuOpen && !sending && !noProvider && (
														<span className="composer-send-also">
															Send and stay here · {bindingHint(stayBinding, mac)}
														</span>
													)}
													{/* An open list of suggestions takes the key for itself. */}
													{holdOffered &&
														(queuesFirst || holdKey) &&
														!menuOpen &&
														!busyWith &&
														!noProvider && (
															<span className="composer-send-also">
																{queuesFirst
																	? `Add to this reply · ${otherKey}`
																	: `Send after this reply · ${holdKey}`}
															</span>
														)}
												</TooltipPopup>
											</Tooltip>
										)}
										{sendShown && touch && holdOffered && (
											<Menu.Root>
												<Menu.Trigger
													render={
														<Button
															variant="ghost-muted"
															size="icon-xs"
															className="composer-send-more"
															aria-label="Other ways to send"
															disabled={holdDisabled}
														/>
													}
												>
													<ChevronDownIcon aria-hidden="true" />
												</Menu.Trigger>
												<Menu.Portal>
													<Menu.Positioner
														className="conversation-actions-positioner"
														side="top"
														align="end"
														sideOffset={MENU_OFFSET}
														collisionPadding={floatingPadding(8)}
													>
														<Menu.Popup
															className="conversation-actions-popup"
															finalFocus={unlessAnotherMenu(inputRef)}
														>
															<Menu.Item
																className="conversation-actions-item"
																onClick={
																	queuesFirst
																		? () => submit(onSend)
																		: () => {
																				if (!takeGoal()) queueDraft()
																			}
																}
															>
																{queuesFirst ? 'Add to this reply' : 'Send after this reply'}
															</Menu.Item>
														</Menu.Popup>
													</Menu.Positioner>
												</Menu.Portal>
											</Menu.Root>
										)}
									</div>
								</div>
							</ComposerSurface.Main>
						</ComposerSurface.Host>
					</ComposerSurface.Shell>
					{!compact && (
						<div className="composer-row" data-composer-row>
							<div className="composer-row-inner">
								<div className="composer-row-start">
									{trayPresent && (
										<div
											className="composer-row-project"
											data-leaving={!trayWanted || undefined}
											onAnimationEnd={trayDone}
										>
											<ComposerProjectPicker
												computerLabel={computerLabel}
												projectId={projectId}
												projectName={projectName}
												projectPath={projectPath}
												projects={projects}
												onLeaveProject={onLeaveProject}
												onSelectProject={onSelectProject}
												onOpenProject={onOpenProject}
												onCreateProject={onCreateProject}
												noFolderProjects={noFolderProjects}
											/>
										</div>
									)}
									<ComposerPermissions
										openRequest={permissionRequest}
										engine={permissionEngine ?? harnessView?.selected}
										permissionScope={permissionScope}
										permissionMode={composerPermissionMode(settings.permissionMode)}
										reviewModes={reviewModes}
										disabled={sending || !connected}
										onChange={(permissionMode) => {
											onSettingsChange({ ...settings, permissionMode })
											onPermissionModePicked?.(permissionMode)
										}}
									/>
									{!waiting && worktreeSwitch}
									{!waiting && pullRequest && (
										<ComposerPullRequest
											found={pullRequest}
											branches={pullRequest.branches}
											review={pullRequest.review}
											running={running}
											fixDisabled={sending || draftDisabled}
											onOpen={pullRequest.onOpen}
											onFix={(request, material) => {
												// Added under what is written; nothing of the person's is replaced.
												const words =
													draft.includes(request) || !request
														? draft
														: draft.trim()
															? `${draft.trimEnd()}\n\n${request}`
															: request
												// Other people's words go in as their own block, never as the person's.
												const written = material ? prReference(material) : undefined
												const key = written && referenceKey(written)
												const next = formatReferenceDraft(words, [
													...references.filter((item) => referenceKey(item) !== key),
													...(written ? [written] : []),
												])
												if (next.length > DRAFT_LIMIT) return false
												// Words asked of Namzu are a message, never more of a command.
												if (words !== draft) setShellSaved(null)
												if (next !== storedDraft) saveDraft(next)
												requestAnimationFrame(() => inputRef.current?.focus())
												return true
											}}
										/>
									)}
								</div>
								<div className="composer-row-end">
									<div className="composer-selected-model">
										{openingSaid ? (
											<output className="home-model-opening">
												<LoaderCircleIcon className="size-3.5 animate-spin" aria-hidden="true" />
												Opening…
											</output>
										) : (
											modelControl
										)}
									</div>
									{limits ? (
										<UsageIndicator
											key={sessionId}
											usage={usage}
											control={limits}
											variant="readout"
											panel={contextPanel}
											openRequest={contextRequest}
										/>
									) : (
										<ContextReadout
											usage={usage}
											{...(contextPanel ? { panel: contextPanel } : {})}
										/>
									)}
								</div>
							</div>
						</div>
					)}
					{noProvider && (
						<section className="provider-empty" aria-labelledby="provider-empty-title">
							<h2 id="provider-empty-title">Connect a model to start</h2>
							<p>{PROVIDER_EMPTY_HELP}</p>
							{onOpenModelSettings ? (
								<Button id="provider-empty-connect" size="sm" onClick={onOpenModelSettings}>
									Connect a model
								</Button>
							) : (
								<p>Open Settings, then Models.</p>
							)}
						</section>
					)}
					{slashOpen && (
						<ComposerSlashMenu
							place={placeSlash()}
							rows={matches}
							highlight={slashIndex}
							onHighlight={(index) => setHighlight({ key: slashKey, index })}
							onPick={pickRow}
							note={
								query !== ''
									? undefined
									: userCommands.some((command) => command.problem)
										? commandProblems(userCommands)
										: moreLater
											? 'More commands appear once the conversation starts'
											: undefined
							}
						/>
					)}
					{shownMention && (
						<ComposerMentionMenu
							place={placeMention()}
							list={shownMention}
							highlight={mentionIndex}
							onHighlight={(index) => setHighlight({ key: mentionKey, index })}
							onPick={(row) => pickFile(row.path)}
						/>
					)}
					<div aria-hidden className="composer-dock-foot" />
				</div>
			</div>
			{centered && (
				<HomeBelow
					ideas={startersShown ? starterButtons : undefined}
					quiet={startersQuiet}
					note={automaticNote}
				/>
			)}
		</div>
	)
}
