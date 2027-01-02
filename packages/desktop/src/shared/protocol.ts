import type {
	AcpSessionUpdate,
	AcpTask,
	PalAppearance,
	PalComputerControlState,
	PalComputerInput,
	ReasoningEffort,
	ReviewMode,
} from '@namzu/sdk'
import type { ProjectArchive } from './archive-protocol.js'
import type { BackgroundWorkStatus, BackgroundWorkStatusEvent } from './background-work-protocol.js'
import type { ProjectBlameView } from './blame-protocol.js'
import type {
	BranchSwitchOutcomeView,
	BranchSwitchRequestView,
	ProjectBranchesView,
	WorktreeBaseView,
} from './branch-protocol.js'
import type { BrowserHistoryAnswer, BrowserHistoryRequest } from './browser-history.js'
import type { BrowserPaneRequest, BrowserPaneState } from './browser-pane.js'
import type { BundledProgramsStatus } from './bundled-programs-protocol.js'
import type {
	ChangeOutcomeView,
	ChangeRequestView,
	ChangeScope,
	IndexChangesView,
	IndexDiffView,
} from './change-protocol.js'
import type {
	CommitOutcomeView,
	CommitPreviewView,
	CommitRequestView,
	PrOutcomeView,
	PrPreviewView,
	PrRequestView,
	PushOutcomeView,
	PushTargetView,
} from './commit-protocol.js'
import type {
	ComputerAllowedApp,
	ComputerAppsView,
	ComputerBackendView,
	ComputerFrameView,
	ComputerPointer,
	ComputerStepView,
} from './computer-protocol.js'
import type {
	EngineBrowserView,
	InstalledSkillsView,
	UserMcpServerChange,
	UserMcpServerResult,
	UserMcpServerView,
	UserMcpServersView,
} from './config-lists-protocol.js'
import type {
	ConfigSettingChange,
	ConfigSettingResult,
	ConfigSettingsView,
} from './config-settings-protocol.js'
import type {
	ConnectorToolChoice,
	ConnectorToolEffect,
	ConnectorToolsView,
} from './connector-tools-protocol.js'
import type { ContextReport } from './context-protocol.js'
import type { CardAllow, ConversationAllow } from './conversation-allows.js'
import type {
	CustomEndpointAction,
	CustomEndpointCheck,
	CustomEndpointsView,
} from './custom-endpoint-protocol.js'
import type {
	MarketplaceAddView,
	MarketplaceAvailableView,
	MarketplaceListView,
	MarketplacePreviewView,
	MarketplaceRemoveView,
	MarketplaceReviewView,
	MarketplaceUpdateView,
	OpProgressView,
	PluginEnableView,
	PluginInstallView,
	PluginPlanView,
	PluginScope,
	PluginStageView,
	PluginUninstallView,
	PluginUpdateCheckView,
	PluginUpdateView,
	SkillCatalogView,
	SkillChange,
	SkillChangeView,
	SkillCreateView,
	SkillFileTextView,
	SkillFilesView,
	SkillInstallView,
	SkillPathChoiceView,
	SkillRemoveView,
	SkillScope,
	SkillStageView,
} from './customize-protocol.js'
import type {
	DecisionModelChange,
	DecisionModelGetResult,
	DecisionModelTestResult,
	DecisionModelView,
	DecisionOfferAnswer,
	DecisionOfferView,
	DecisionProgressView,
	DecisionSetupCheck,
	DecisionSetupStart,
} from './decision-model-protocol.js'
import type {
	DevServerAddView,
	DevServerCandidateView,
	DevServerOutputView,
	DevServersView,
} from './dev-server-protocol.js'
import type { PrintPage, ProjectDocument } from './document-preview-protocol.js'
import type { DocumentRuntimeRequest, DocumentRuntimeStatus } from './document-runtime-protocol.js'
import type { EngineDeliveryView, EngineSwitchAnswer } from './engine-delivery-protocol.js'
import type {
	EngineInstallRequest,
	EngineUpdateAnnouncement,
	EngineUpdateNotice,
	EngineUpdateRequest,
	EngineUpdateResult,
	EngineUpdatesState,
} from './engine-update-protocol.js'
import type { ExtensionPageEvent, PageBounds } from './extension-ui.js'
import type { ExtensionStateEvent } from './extensions-view.js'
import type { FirstRunState, ScanResult, TrustScannedResult } from './first-run-protocol.js'
import type { GoalAction, GoalAnswer, GoalState } from './goal-protocol.js'
import type { HooksReport } from './hooks-report.js'
import type { LibraryOpenedConversation, LibraryView } from './library-protocol.js'
import type { LimitsNotification } from './limits-protocol.js'
import type {
	SavedMemoriesView,
	SavedMemoryDetail,
	SavedMemoryOutcome,
	StandingInstructionsView,
} from './memory-protocol.js'
import type { ModelMemory, RememberedModel } from './model-memory.js'
import type { MoveConversationsResult } from './move-conversation.js'
import type { NewProjectInput, ProjectFolderChoice } from './new-project-form.js'
import type { OutcomeNotice } from './outcome-protocol.js'
import type {
	PalCommunicationView,
	PalInboxView,
	PalPermissionChange,
	PalSubscriptionCreate,
	PalSubscriptionDisable,
} from './pal-communication-protocol.js'
import type { PalComputerSetupState } from './pal-computer-setup.js'
import type { MenuPane, PaneMenuState } from './pane-menu.js'
import type { PictureDiffView } from './picture.js'
import type { PrActionRequest, PrActionResult, PrReviewView } from './pr-review-protocol.js'
import type { PrWatchChange, PrWatchView } from './pr-watch-protocol.js'
import type {
	ArchiveProjectChatsOptions,
	ArchiveProjectChatsResult,
} from './project-archive-chats-protocol.js'
import type {
	ProjectFilesAddRequest,
	ProjectFilesAddResult,
	ProjectFilesView,
	ProjectStorageView,
} from './project-files-protocol.js'
import type {
	PickFolderOptions,
	SaveProjectInput,
	SaveProjectResult,
} from './project-folders-protocol.js'
import type {
	ProjectIcon,
	ProjectInstructionsOutcome,
	ProjectInstructionsView,
	ProjectSettings,
} from './project-settings-protocol.js'
import type { ThreadMarkChange, ThreadMarks } from './project-threads.js'
import type { PullRequestMarks } from './pull-request-marks.js'
import type {
	PlanApprovalCard,
	QuestionItem,
	QuestionResponse,
	ScheduleReviewCard,
	SkillSaveCard,
} from './question-protocol.js'
import type { ReviewReplyView, ReviewTargetView } from './review-protocol.js'
import type {
	ScheduleActionAnswer,
	ScheduleActionName,
	ScheduleAnswerKind,
	ScheduleAskAnswer,
	ScheduleConfirmReviewAnswer,
	ScheduleCreateAnswer,
	ScheduleCreateRequest,
	ScheduleEditReviewAnswer,
	ScheduleEditSource,
	ScheduleHistoryAnswer,
	ScheduleJobAnswer,
	ScheduleJobsView,
	ScheduleResultsAnswer,
	ScheduleServiceAnswer,
} from './schedule-protocol.js'
import type { ServiceAsk } from './service-asks.js'
import type {
	DataFolderKind,
	DesktopInfo,
	DesktopSettings,
	SettingsChangeResult,
	SettingsSection,
} from './settings-protocol.js'
import type {
	SetupImportChoice,
	SetupImportItem,
	SetupImportOutcome,
} from './setup-import-protocol.js'
import type { SidebarArrangement } from './sidebar-arrangement.js'
import type { SidebarFilter, SidebarSectionId, SidebarView } from './sidebar-sections.js'
import type { SidebarSnapshot } from './sidebar-snapshot.js'
import type { SignInStart, SignInStatus, SignInWay } from './sign-in-protocol.js'
import type { TerminalTabView } from './terminal-tabs.js'
import type {
	TerminalAttachOptions,
	TerminalAttachView,
	TerminalAvailability,
	TerminalEvent,
	TerminalOpenRequest,
	TerminalOpenResult,
	TerminalShellChoice,
} from './terminal-view.js'
import type { TranscriptSnapshot } from './transcript-snapshot.js'
import type { TurnChoiceNotice } from './turn-choice-protocol.js'
import type {
	UpdateInfo,
	UpdateInstallOptions,
	UpdateInstallResult,
	UpdateState,
	UpdateUiBusy,
} from './update-protocol.js'
import type { UsageNotice } from './usage-protocol.js'
import type { UsageGroupBy, UsageReport } from './usage-report-protocol.js'
export type { PalComputerInput } from '@namzu/sdk'
import type {
	WorkspaceDropPosition,
	WorkspaceLayoutSnapshot,
	WorkspaceNode,
	WorkspaceWindowBounds,
} from './workspace-layout.js'

export interface WorkspaceView {
	windowId: string
	/** Includes uncommitted transfer preparation changes as well as layout revisions. */
	sequence: number
	/** Stable controller identity for the ordinary empty conversation before its first session. */
	homeGroupId: string
	layout: WorkspaceLayoutSnapshot
	/** Render-only destination. The source retains its writer lease until ready is acknowledged. */
	pendingTransfer?: {
		id: string
		tabId: string
		sourceWindowId: string
		destinationWindowId: string
		sourcePrepared: boolean
		previewRoot: WorkspaceNode
	}
	outgoingTransfer?: {
		id: string
		tabId: string
		destinationWindowId: string
		prepared: boolean
	}
	closingWindow?: { id: string; tabIds: string[] }
}
export type WorkspaceAction =
	/** `keepFront`: the tab joins its pane behind the one in front. */
	| { kind: 'open'; tabId: string; groupId?: string; keepFront?: boolean }
	/** A conversation no tab of this window holds: its window comes forward, or it gets a new one. */
	| { kind: 'open-window'; tabId: string }
	| { kind: 'cancel-transfer'; transferId: string }
	| { kind: 'cancel-close'; closeId: string }
	| { kind: 'focus'; groupId: string }
	| { kind: 'close'; groupId: string; tabId: string; remember?: true }
	| { kind: 'activate'; groupId: string; tabId: string }
	| { kind: 'reopen' }
	| {
			kind: 'move'
			tabId: string
			sourceGroupId: string
			sourceWindowId?: string
			targetWindowId: string
			targetGroupId: string
			position: WorkspaceDropPosition
			index?: number
			size?: { width: number; height: number }
	  }
	| { kind: 'resize'; splitId: string; ratio: number }
	| {
			kind: 'detach'
			tabId: string
			sourceGroupId: string
			bounds?: WorkspaceWindowBounds
	  }

export interface AttachmentView {
	id: string
	name: string
	kind: 'image' | 'text'
	size: number
	mediaType: string
	preview?: string
	/**
	 * Where the engine keeps this picture, when it does: the message that carried it and its place
	 * among that message's attachments. A picture with a source can be shown again after a restart.
	 */
	source?: { messageId: string; index: number }
	/** The notes pinned on a picture, one line each; they go with it to the model. */
	notes?: string
	/**
	 * Where a picture from a page of the Browser pane comes from, as the block the model reads under
	 * its name (`page-context.ts`).
	 */
	context?: string
}
export interface AttachmentInput {
	name: string
	bytes: Uint8Array
	/** The notes pinned on a picture that was marked before it was attached. */
	notes?: string
	/** See `AttachmentView.context`. */
	context?: string
	/** A file that could not be read: the plain reason. It carries no bytes and is never attached. */
	skipped?: string
	/** The file is in the conversation's folders: it is named by its path, not copied. No bytes. */
	live?: { path: string; folder: boolean }
}
/** What a dropped file turned out to be. `other` is attached as a copy. */
export type LocatedFile =
	| { kind: 'inside'; path: string; folder: boolean }
	| { kind: 'outsideFolder'; name: string }
	| { kind: 'other' }
/** The last message, back in the message box. */
export interface ReopenedMessage {
	text: string
	attachments: AttachmentView[]
	/** Stretches of `text` that were pasted, `[start, end)`. */
	pasted?: { start: number; end: number }[]
	/** Sending will take the place of the message; otherwise it is added after it. */
	replaces: boolean
	/** Files of the message that could not be brought back, by name. */
	missing?: string[]
}

/** The message box as a rewind left it: the message's words ahead of what was there. */
export interface PreparedRewind {
	draft: string
	/** The message's own words, which go ahead of whatever the box holds when this arrives. */
	words: string
	/** What the box held before, to put back if the rewind is taken back unsent. */
	before: string
	/** The box's files now, and which of them the message brought. */
	attachments: AttachmentView[]
	added: string[]
	/** Stretches of `draft` that were pasted, `[start, end)`. */
	pasted?: { start: number; end: number }[]
	/** Files of the message that could not be brought back, by name. */
	missing?: string[]
}

/** What a Stop with an empty box did with the message the reply had not begun to answer. */
export type TakeBackResult =
	| {
			/** It left the conversation; its words and files are in the box again. */
			outcome: 'back'
			text: string
			attachments: AttachmentView[]
			pasted?: ReopenedMessage['pasted']
	  }
	| { outcome: 'stopped' }
	/**
	 * The message could not be taken out. With words and files when the engine gave no answer, so
	 * that it may have: the box keeps a copy.
	 */
	| {
			outcome: 'failed'
			text?: string
			attachments?: AttachmentView[]
			pasted?: ReopenedMessage['pasted']
	  }

export interface DesktopSendOptions {
	attachmentIds?: string[]
	/**
	 * The id the window drew this message under at Enter, so the conversation's own copy takes its
	 * place. A fresh one is made when absent or already in use. Never sent to the engine.
	 */
	submissionId?: string
	/** Keep it in the waiting list, paused, without sending it. Never sent to the engine. */
	held?: true
	/**
	 * Make a worktree before this message, the conversation's first, and work in it from then on. A
	 * worktree that cannot be made sends nothing.
	 */
	worktree?: WorktreeRequest
	/**
	 * The person's last message, by its id in the transcript, when this one takes its place: the
	 * engine leaves that message and its reply out of the conversation before the new turn starts.
	 */
	replaces?: string
	/**
	 * The person rewound to before this message and this one is sent from there: the engine leaves
	 * it and everything after it out, and keeps them for an undo. Files stay as they are.
	 */
	rewind?: ForkPrompt
	/**
	 * Which stretches of the message were pasted, `[start, end)` in the text. The engine sets
	 * them apart from what the person typed; what the person sees does not change.
	 */
	pasted?: { start: number; end: number }[]
	/**
	 * The message is a line the person submitted to run one of their own commands. Without it a
	 * message that starts with `/` is ordinary text.
	 */
	command?: boolean
	effort?: ReasoningEffort
	speed?: 'fast' | 'ultrafast'
	permissionMode?: ReviewMode
	/**
	 * Hypermode for this conversation, from the effort panel: `true`/`false` is the person's choice,
	 * absent follows the engine's saved setting. Never saved to the settings file.
	 */
	hypermode?: boolean
}
/** One of the person's own commands or skills, as `/` lists it. */
export interface DesktopCommand {
	name: string
	description: string
	source: 'user' | 'project' | 'skill' | 'plugin'
	argumentHint?: string
	/** `plugin:command`, a second spelling of a plugin's command. */
	alias?: string
	/** Why it cannot run; it is counted and not offered. */
	problem?: string
}
export interface DesktopCommands {
	commands: DesktopCommand[]
	/** The engine summarises a conversation on request (`/compact`). */
	compact: boolean
	/** The engine expands a submitted `/init` into what writes the project's AGENTS.md. */
	init?: boolean
}
/** A sub-agent, skill or plugin the `@` list can name. */
export interface DesktopNamed {
	name: string
	description: string
}
/** What `@` offers besides files. */
export interface DesktopMentions {
	agents: DesktopNamed[]
	skills: DesktopNamed[]
	plugins: DesktopNamed[]
	/** Earlier conversations, newest first; none while the setting about them is off. */
	conversations: {
		/** What is written after the `@`. */
		label: string
		title: string
		updatedAt: string
	}[]
}
export interface DesktopCompaction {
	outcome: 'done' | 'nothing' | 'refused' | 'stopped'
	reason?: string
}
/** What saving message settings answers: set only when the engine refused a mode change. */
export interface DraftSaveResult {
	/** Why the engine did not take the permission mode the person chose; the draft kept the one before. */
	permissionModeRefused?: string
}

/** A writer that has nothing to report resolves with nothing, as every one did before a mode could be refused. */
// biome-ignore lint/suspicious/noConfusingVoidType: a writer that resolves with nothing stays valid
export type DraftSaveAnswer = DraftSaveResult | void

export interface DraftSettings {
	/** The selected route still needs to be applied at the next idle send. */
	modelPending?: true
	/** `preset: 'default'` follows the engine's own default model as its catalogue changes. */
	choice?: {
		provider: string
		model: string
		label?: string
		preset?: 'default'
		/** The picker settled on this model by itself; it is saved but not remembered as a pick. */
		auto?: true
	}
	options?: Omit<DesktopSendOptions, 'attachmentIds'>
	/**
	 * Auto routing, as the person left it. `true`: they chose Auto. `false`: they picked a model by
	 * hand while Auto was available. Absent: follow what the conversation starts with. Not the same
	 * as `choice.auto`, which only says the picker settled on a model by itself.
	 */
	autoRouting?: boolean
}
export interface ComposerModelSettings {
	speedTiers?: readonly { tier: 'fast' | 'ultrafast'; cost: string }[]
	effortLevels?: readonly ReasoningEffort[]
	effortDefault?: ReasoningEffort
	/** Dynamic workflows are off in Settings, so the effort panel cannot turn hypermode on. */
	workflowsOff?: boolean
	/** The saved `hypermode` setting starts conversations in the mode (and workflows are on). */
	hypermodeDefault?: boolean
	/** The model's levels are not known, which is not the same as it having none. */
	effortUnknown?: boolean
	/** No model list has said yet whether it has a faster tier, which is not the same as none. */
	speedUnknown?: boolean
	notice?: string
}
export interface PluginInventoryView {
	/** A switch is saved for new conversations. Absent from an engine that keeps it to this one. */
	saves?: true
	/** Catalogue entries are distinct from installation locations. Absent means unavailable. */
	publicPlugins?: readonly {
		name: string
		version: string
		description: string
	}[]
	publicNotice?: string
	plugins: readonly {
		name: string
		version: string
		description: string
		scope: 'project' | 'user'
		status: string
		startupEnabled?: boolean
		startupError?: string
		/** What the manifest says the plugin brings; absent from an engine that predates it. */
		skills?: { name: string; description: string }[]
		servers?: { name: string }[]
		author?: string
		updatedAt?: string
		id?: string
		marketplace?: string
		layout?: 'common' | 'namzu'
		installed?: ('user' | 'project' | 'local')[]
		findings?: Record<string, number>
		updateKnown?: true
	}[]
	live: boolean
	canChange: boolean
	notice?: string
}

/** What happened to a removed project's entry in Namzu's trust list. */
export type ProjectUntrust =
	| { state: 'removed' | 'not-connected' | 'unsupported' }
	/** An ancestor folder is trusted, so this one still is until that entry goes. */
	| { state: 'still-trusted'; by: string }

export interface ProjectRemovalResult {
	projectId: string
	/** Conversations whose tabs were closed with the project. */
	sessionIds: string[]
	trust: ProjectUntrust
	/**
	 * Main's one-time proof, valid for a few minutes in this window, that the person just
	 * removed this folder: `restoreProject` takes it to add the folder back.
	 */
	readdToken?: string
}

/** Why a folder needs an explicit in-app confirmation before it is trusted. */
export type BroadFolderKind = 'drive' | 'home' | 'system'

export interface ProjectView {
	id: string
	path: string
	name: string
	trusted: boolean
	status: 'connecting' | 'ready' | 'error'
	error?: string
	/**
	 * Which engine process answers for this project: another number after every start and wake, never
	 * one used before. Absent until the first start.
	 */
	connection?: number
	palId?: string
	/**
	 * Auto (`classify`) and Full access (`bypass`), whichever of them this project's engine
	 * lets a conversation use (its settings can close either). Absent: an older engine that
	 * did not say, so the composer keeps offering both. An empty list: it closes both.
	 */
	permissionModes?: ('bypass' | 'classify')[]
	/**
	 * The project's sandbox holds no files of this computer, so nothing that names one by its
	 * place here is offered: "@" lists no folders there.
	 */
	noHostFiles?: true
	/** This project's engine runs a command the person writes after "!" in the message box. */
	shell?: true
	/** This project's engine can give a conversation a worktree of its own. */
	worktrees?: true
	/** It can also list, delete and set up worktrees, and move a conversation into one. */
	worktreeManagement?: true
	/** App-created ordinary chat context, not a user project or Pal workspace. */
	isChat?: boolean
	/** The chat's own temporary folder (one per chat), as opposed to the shared folder older chats use. */
	scratch?: boolean
	/**
	 * The folder is gone (moved, renamed or deleted). The project stays listed, without a
	 * connection, so the person can point Namzu at the new place (`locateProject`) or remove it.
	 */
	missing?: true
	/** The folder held nothing the person made when the project connected: a project to start from scratch. */
	emptyFolder?: true
	/** Namzu made this folder, so renaming the project renames it too; a folder the person chose keeps its name. */
	folderIsNamzus?: true
	/**
	 * The project has no folder of its own: it works in Namzu's own files area for it, and the
	 * person gives it folders later. `path` is that files area, not a folder of the person's.
	 */
	folderless?: true
	/**
	 * `project`: a named container with its own files, instructions and threads, not a folder.
	 * Absent or `folder`: plain work in a folder. Set from the project record.
	 */
	kind?: 'folder' | 'project'
	/** Said once, on the answer to a rename: why the folder kept its name. */
	folderNote?: string
	/** Said once, on the answer to a new project: what of the form could not be saved. */
	createNote?: string
	/**
	 * Present only on the answer to a pick or a trust request for a broad folder: it was
	 * not trusted, and `token` is the one-time proof to send back to `trustProject`.
	 */
	broadFolder?: { kind: BroadFolderKind; token: string }
	/**
	 * Present on the answer to a pick or a trust request when the folder holds settings that
	 * run code on their own: it was not trusted, `found` names what main saw, and `token` is
	 * the one-time proof to send back (`trustFolder` for a pending pick, else `trustProject`).
	 */
	riskySettings?: {
		found: string[]
		/** The commands, servers or names behind some of `found`, for the dialog's Details. */
		details?: { label: string; lines: string[] }[]
		/** The engine could not list the folder's hooks, so `found` may leave some out. */
		incomplete?: true
		token: string
	}
	/**
	 * The folder was trusted but its automatic settings changed since (hooks, servers, plugins,
	 * commands…). It is treated as untrusted until the person confirms; `trust` clears this.
	 */
	settingsChanged?: string[]
	/**
	 * The connection to Namzu dropped while the project was open. The conversation stays on
	 * screen; `reconnecting` is true while Namzu is already trying again on its own.
	 */
	lost?: true
	reconnecting?: true
	/**
	 * A picked folder that is not in the app yet: only `trustFolder` adds it. It carries either
	 * `broadFolder` or `riskySettings`, whose token is what `trustFolder` takes.
	 */
	pending?: true
	/**
	 * A picked folder that has not been trusted yet: the trust dialog opens at once and asks
	 * `checkFolder(token)` what the folder holds. Only `trustFolder(token)` adds it; `cancelFolderCheck`
	 * drops it. Nothing in the folder has been run, and no project exists for it.
	 */
	trustCheck?: { token: string }
	/** The picked folder was already one of the projects: it is opened as it is, with no new trust prompt. */
	alreadyAdded?: true
}
/** What the trust dialog learned about a picked folder; the check reads files and runs nothing in the folder. */
export interface FolderCheckView {
	/** A drive, home or system folder: the dialog asks for more than a plain trust. */
	broadFolder?: BroadFolderKind
	/** What would start by itself in the folder, one line each; empty when nothing does. */
	found: string[]
	/** The commands, servers or names behind some of `found`. */
	details?: { label: string; lines: string[] }[]
	/** The engine could not list the folder's hooks, so `found` may leave some out. */
	incomplete?: true
	/** The check could not run at all; the person decides without its list. */
	failed?: true
}
/** The unread conversations and which change of the set this is; a higher `sequence` is newer. */
export interface ConversationUnreadView {
	ids: string[]
	sequence: number
}
/** What opening a scheduled task's run came to. */
export type ScheduledRunOpening =
	| {
			kind: 'opened'
			conversation: ConversationView
			project: ProjectView
			/** It was in the archive and opening it brought it back to the list. */
			restored?: true
	  }
	/**
	 * The task works in a real folder that is not a project in this window. `folderOf` names the
	 * project that was given that folder, when one was.
	 */
	| { kind: 'not-a-project'; folder: string; folderOf?: string }
	/** The task's folder is not on this computer any more. */
	| { kind: 'folder-gone'; folder: string }
	/** The folder is open but holds no conversation with that id, or no task has that run. */
	| { kind: 'not-found' }

/** The worktree a conversation works in, in place of its project's folder. */
export interface ConversationWorktree {
	/** Its short name. */
	name: string
	/** The top of the folder. */
	path: string
	/** The branch it was made on; `projectGit` says the one it is on now. */
	branch: string
	baseBranch?: string
	/** Where in it the conversation works: the project folder's place in the copy. */
	folder: string
	/** The folder is not there any more; `restoreWorktree` puts it back. */
	missing?: true
	/** What its setup command said when it failed; shown with the refusal that says so. */
	setupFailure?: string
}
/** Asks for a worktree, started from `baseBranch` or where the worktree settings say. */
export interface WorktreeRequest {
	baseBranch?: string
}
/** A password prompt of a command that is running. What is typed for it is never kept. */
export interface SecretPromptView {
	requestId: string
	/** What the program asks, in its own words. */
	prompt: string
	program: string
	command: string
}

/** What a reply can ask a window to show beside its conversation. */
export type OpenBesideTarget =
	| { file: string; line?: number }
	| { changes: true }
	| { terminal: true }

/** Whether changes are checked in the browser on their own, as the project's server file says. */
export interface AutoVerifyView {
	on: boolean
	reason?: string
}

export interface ConversationView {
	canDeleteArchived?: boolean
	id: string
	projectId: string
	title: string
	updatedAt: string
	palId?: string
	harness?: 'namzu' | 'codex-cli' | 'claude-code'
	/** Host-authored prelude from the durable claim's original profile revision. */
	palGreeting?: { id: string; text: string }
	/** Desktop-local: pinned conversations lead their lists. */
	pinned?: true
	/** A scheduled run made this conversation. Set for windows only; never saved. */
	scheduled?: true
	/**
	 * Nothing was ever sent in it, so no log holds it and archiving only removes it. Set for windows
	 * only; never saved. Absent once something was sent, answered or not.
	 */
	unsent?: true
	/** Its worktree is being made: it has no folder yet. Set for windows only; never saved. */
	makingWorktree?: true
	/**
	 * The project's Overview: the one conversation that coordinates it and starts its threads. It is
	 * listed on its own row at the top of the project, not among the ordinary conversations.
	 */
	overview?: true
	/** An older Namzu asked the model to greet in this chat; its transcript begins with that greeting. */
	greeted?: true
	/** Desktop-local: the window was closed while a reply was running, so that reply never finished. */
	closedWhileRunning?: true
	/**
	 * Shown, never saved with the conversation: threads that ended or wrote while no reply was started
	 * for them. They go with the person's next message.
	 */
	threadNews?: readonly import('./thread-news.js').ThreadNews[]
	/**
	 * Main knows the conversation holds a reply a person could read: true to the log across a
	 * restart, and set when a turn ends with one. A window that has not loaded the conversation
	 * reads this instead of a thread it does not have.
	 */
	replied?: true
	/**
	 * A short next message the small model proposed after the last reply, until the person's next
	 * message. Kept with the conversation so it is still there when it is opened again.
	 */
	promptSuggestion?: string
	/** Set for windows only; never saved with the conversation. */
	worktree?: ConversationWorktree
}
/** Repository facts for a trusted project; `branch` is null on a detached head. */
/** The pull request of a project's branch, when the machine can say; otherwise there is nothing to show. */
export interface ProjectPrView {
	number: number
	url: string
	review: 'approved' | 'changes' | 'pending' | 'merged' | 'draft'
	/** `outdated`: they ran on another commit than the one checked out. Absent when not known. */
	checks?: 'none' | 'pending' | 'passing' | 'failing' | 'outdated'
	/** It cannot be merged into its base branch as it stands. */
	conflicting?: true
}
/** The branch a project folder has checked out, and that branch's pull request. */
export interface ProjectBranchView {
	branch?: string
	pr?: ProjectPrView
	/** The last look could not reach GitHub; a `pr` here is an earlier answer. */
	unread?: true
	/** A commit is checked out and no branch is. */
	detached?: true
}
/** Where a tool server is defined. */
export type McpServerOrigin = 'your-config' | 'this-project' | 'project-file' | 'plugin'
/**
 * `idle`: set up and approved, and no conversation has started it yet. `needs-setup`: a plugin's
 * server that cannot start until a variable it names is set (`reason` says which).
 */
export type McpServerState = 'connected' | 'waiting' | 'failed' | 'idle' | 'needs-setup'
export interface McpServerView {
	needsAuthorization?: boolean
	hasSignIn?: boolean
	name: string
	origin: McpServerOrigin
	state: McpServerState
	/** Only on `your-config`: the person's profile that defines it, not their file's own entry. */
	profile?: string
	/** The plugin it comes from; only on origin `plugin`. */
	plugin?: string
	/** Why it failed or needs setup; only on `failed` and `needs-setup`. */
	reason?: string
	/** The command name or web address it uses; never its arguments or secrets. */
	detail?: string
	/** Only on `waiting`: what an approval is bound to, handed back with the approval. */
	fingerprint?: string
	/** Only on a plugin's `waiting` server: the environment variables its headers will send. */
	sends?: string[]
	/** The names of the variables or headers it is given; never their values. */
	variables?: string[]
	/** The person turned it off: nothing starts it until they turn it on. */
	off?: boolean
	/** Set outside the person's settings, so it has no switch. */
	fixed?: boolean
	/** Its switch is not one project's: turning it off turns it off in every project. */
	everywhere?: boolean
}
export interface McpServersView {
	actionsSupported?: boolean
	/** The engine can turn a server off and on again. */
	switchSupported?: boolean
	/** The engine lists a connector's tools and takes the person's choice for each. */
	toolsSupported?: boolean
	servers: McpServerView[]
	/** Set when the project's settings could not be read. */
	error?: string
	/**
	 * Only on the answer to a Test: what that test found. An open conversation that still holds a
	 * server of the same name can say otherwise in `servers`.
	 */
	tested?: { state: 'connected' | 'failed'; reason?: string }
}
/**
 * What runs by itself, as the engine reads it. `own` is true when no folder is open and the answer
 * is about the person's own (user-level) hooks.
 */
export interface HooksView {
	report: HooksReport
	own: boolean
	/** The engine takes an answer for what the project's own files add or change. */
	answers?: boolean
}
/** A conversation whose replies or tool output contain the search text. */
export interface ConversationSearchHit {
	projectId?: string
	archived?: boolean
	conversationId: string
	excerpt: string
	/** The conversation's name and last change, from an engine that says them. */
	title?: string
	updatedAt?: string
	/** Whether the words are in a message of the conversation, which opening it can then show. */
	findable?: boolean
	/** Not a match: this project could not be searched. `conversationId` and `excerpt` are empty. */
	failed?: true
}
export interface ProjectGitView {
	branch: string | null
	subject: string | null
}
export interface HarnessView {
	selected: 'namzu' | 'codex-cli' | 'claude-code'
	locked: boolean
	engines: {
		id: HarnessView['selected']
		label: string
		available: boolean
		notice?: string
	}[]
	/** What engine starts cost since the last report; the main process records it, the UI ignores it. */
	timings?: EngineTimingReport[]
}
/** What starting an external engine cost, in milliseconds. A step that did not run is absent. */
export interface EngineTimingReport {
	engine: 'codex-cli' | 'claude-code'
	operation: 'open' | 'models'
	timings: {
		spawnMs?: number
		initializeMs?: number
		modelListMs?: number
		totalMs: number
		reused?: boolean
	}
}
/** The engine's notice of what a side chat is doing. The host's half is in `desktop-host.ts`. */
export const SIDE_CHAT_ACTIVITY_NOTIFICATION = 'namzu/side-chat/activity'
export interface SideChatRequest {
	requestId: string
	question: string
	turns: readonly Pick<ChatMessage, 'role' | 'text'>[]
	history: readonly Pick<ChatMessage, 'role' | 'text'>[]
}
export interface ForkPrompt {
	/** Position among displayed user messages. */
	userOrdinal: number
	messageId: string
	/**
	 * Set for a message loaded from before what the conversation was opened with: where its page
	 * ends, the position `earlierHistory` was asked from. `userOrdinal` is not read then.
	 */
	earlier?: number
}

export type ForkedConversation = ConversationView & { composerText?: string }

/** What a message was written from, when a watch wrote it and not the person. */
export interface MessageNotice {
	kind: string
	news: readonly string[]
}

export interface ChatMessage {
	/** First host observation or durable journal time; absent when timing is unknown. */
	time?: { at: number; source: 'host' | 'journal' }
	role: 'user' | 'assistant'
	text: string
	/**
	 * Only on a saved history row: the context that opened a turn which has no message of the
	 * person's (the project chat's opening, a thread's report). It anchors the turn's work and is
	 * never drawn or kept as a message.
	 */
	hidden?: true
	messageId?: string
	textPartId?: string
	phase?: 'commentary' | 'final_answer'
	/**
	 * Only on a saved history row: the reply's public text items in order, when it had several.
	 * `text` holds the answer selected from them. An older engine sends none.
	 */
	textParts?: readonly import('@namzu/sdk').AssistantTextPart[]
	status?: 'pending' | 'completed'
	stopReason?: import('@namzu/sdk').MessageStopReason
	/** The connection dropped in the middle of this reply and it is being written again below. */
	cutOff?: true
	attachments?: AttachmentView[]
	/** The sources a reply rests on, as the model reported them; the app shows them beneath the reply. */
	citations?: readonly import('@namzu/sdk').Citation[]
	/**
	 * A message the engine never received (the prompt failed before its turn started). It is shown,
	 * muted, with Send again; the model has not seen it and no saved record of it exists.
	 */
	unsent?: true
	/** A message of the person's that ran one of their commands, so asking it again runs it too. */
	command?: true
	/** The stretches of `text` that were pasted rather than typed, so asking it again says so too. */
	pasted?: { start: number; end: number }[]
	/** The watch wrote this one: it is drawn as one line of its news, not as the person's words. */
	notice?: MessageNotice
	/** A saved user message's pictures as the engine lists them (type and size, never the bytes). */
	attachmentRefs?: { index: number; mediaType: string; bytes: number }[]
	/** Only the start of a very long saved message is held; the rest is read when asked for. */
	clipped?: true
	/** From before the conversation was shortened: it can be read, not forked or rewound from. */
	shortened?: true
	/** Why the engine will not rewind the conversation to this message, when it will not. */
	rewindRefusal?: string
	/**
	 * Set only by the window, on the copy it draws: the message was sent and its reply has not
	 * begun. The app's main process never sends it and nothing stores it.
	 */
	sending?: true
}
export interface ProviderView {
	available: {
		id: string
		label: string
		defaultModel: string
		/**
		 * What a stored model list is keyed by besides the row: an external engine's installed build,
		 * or a digest of the sign-in the list is asked with (no credential or account name).
		 */
		identity?: string
		/**
		 * @deprecated Sent only by an engine older than the one that removed the free models; a row
		 * carrying it is not a connection and is ignored.
		 */
		anonymous?: true
		/**
		 * How Namzu found it: a sign-in or key already on this computer, or a local server. `free`
		 * comes only from an older engine and is ignored.
		 */
		via?: 'sign-in' | 'key' | 'local' | 'free'
	}[]
	/**
	 * A scheduled run's conversation whose service is signed out: a follow-up is not sent anywhere
	 * else until the person signs in again or chooses a model by hand.
	 */
	runSignedOut?: { id: string; label: string }
	/** `automatic`: nothing was saved, so this is what Namzu found and picked by itself. */
	selected: {
		id: string
		model?: string
		automatic?: true
		/** The saved default this one stands in for: it is not on this computer's list any more. */
		replaced?: { id: string; label: string }
	} | null
	/**
	 * Present only when Auto (Namzu picks a model for each task) is available: the user config has a
	 * `routing` block, and the conversation is not a Pal's or an external engine's. `active` is
	 * whether Auto is what this conversation runs on now.
	 */
	auto?: { active: boolean }
	/** Set only on a list kept from the last run: the engine has not answered yet, so no send may use it. */
	checking?: true
	/**
	 * Providers seen to go since the app started and still missing. Never shown by itself: a
	 * conversation on one of them says why it cannot send.
	 */
	dropped?: {
		id: string
		label: string
		/** How it had been found, when the kept list said. */
		via?: 'sign-in' | 'key' | 'local' | 'free'
		reason?: string
		freeRemoved?: true
	}[]
}
/** One provider in Settings ▸ Models. Never carries a key. */
export interface ProviderConnectionView {
	canSignIn?: boolean
	/** Subscription rows: whether Namzu holds a sign-in of its own that can be removed here. */
	ownSignIn?: boolean
	id: string
	label: string
	state: 'connected' | 'not-connected' | 'unknown'
	how?:
		| 'environment'
		| 'saved-key'
		| 'claude-sign-in'
		| 'codex-sign-in'
		| 'gemini-sign-in'
		| 'namzu-sign-in'
		| 'opencode-key'
		| 'local'
	/** The environment variable's name that supplied the key; never its value. */
	envName?: string
	canSaveKey: boolean
	/** A pasted key Namzu holds, which Remove deletes. */
	hasSavedKey: boolean
	help?: string
	/**
	 * The Microsoft 365 proxy row only, when a proxy was found: it wants its key, or its own
	 * Microsoft sign-in ran out.
	 */
	proxy?: 'needs-key' | 'needs-sign-in'
	/**
	 * The Microsoft 365 Copilot row only: the account Namzu is signed in as,
	 * "Ada Lovelace (ada@contoso.com)". Never a token.
	 */
	account?: string
	/** The Microsoft 365 Copilot row only, when connected: messages go over Namzu's own sign-in or through a proxy. */
	route?: 'sign-in' | 'proxy'
	/** The WSL distribution whose sign-in is in use (Windows only). */
	fromWsl?: string
	/**
	 * Only a sign-in or key Namzu keeps itself: where it lives, in words ("plain file, owner-only
	 * (<path>)"). Absent from an older engine, and for an environment variable or a session another
	 * program keeps; the row then has no line. Never a secret.
	 */
	storedIn?: string
	/** Stopped WSL distributions that may hold a sign-in (Windows only); not started or read. */
	wslStopped?: string[]
}
/**
 * `unchecked` means the provider offers no cheap check; `quota`, `busy`, `down` and `no-answer`
 * say why a check learned nothing.
 */
export type ProviderTestResult =
	| 'ok'
	| 'rejected'
	| 'unchecked'
	| 'missing'
	| 'quota'
	| 'busy'
	| 'down'
	| 'no-answer'

export interface ModelCatalogueView {
	/** `default` marks this engine's own recommended default model. */
	models: {
		id: string
		label: string
		note?: string
		default?: true
		/** The source itself calls this model current (an engine's own alias or default), not an older release. */
		current?: true
		/** Sent only by an engine older than the one that removed the free models; no longer drawn as a heading source. */
		group?: 'free' | 'key'
		/** Tokens the model's context holds, when its source published a window; absent when unknown. */
		contextWindow?: number
		/** USD per million input and output tokens, when its source published them; 0 and 0 is free, absent is unknown. */
		inputPrice?: number
		outputPrice?: number
		/** ISO time main first saw this id in a list it had already stored; absent when unknown. */
		firstSeen?: string
	}[]
	notice: string | null
	/** Epoch milliseconds of the read behind a stored list; absent on a live read. */
	fetchedAt?: number
	/** What the engine start behind a live read cost; the main process records it. */
	timings?: EngineTimingReport[]
}
/** What the File menu's tab entries ask a window to do. */
export type TabCommand = 'close' | 'next' | 'previous'
export interface PalView {
	id: string
	name: string
	purpose: string
	revision: number
	workspace: string
	model: { provider: string; model: string } | null
	appearance?: PalAppearance
	paused: boolean
	createdAt: string
	updatedAt: string
}
export interface PalInput {
	name: string
	purpose?: string
	model?: PalView['model']
	appearance?: PalAppearance
}
/**
 * A create carries the id of the attempt. The same id sent twice (a double click, a retry) makes
 * one Pal and returns it both times.
 */
export interface PalCreateInput extends PalInput {
	requestId?: string
}
export interface PalChanges extends PalInput {
	paused?: boolean
}
/**
 * What waits in a Pal's inbox for the person's go. `waiting` offers "Start"; `reading` means a run
 * is reading the messages now; `failed` carries plain words and offers Retry.
 */
export interface PalInboxStartView {
	v: 1
	palId: string
	waiting: number
	state: 'empty' | 'waiting' | 'reading' | 'failed'
	message?: string
}
export interface HumanComputerView {
	name: string
	platform: 'win32' | 'darwin' | 'linux' | 'other'
}
export interface PalComputerView {
	control?: PalComputerControlState
	status: 'stopped' | 'ready' | 'unavailable'
	requiresStop?: boolean
	notice?: string
	environmentId?: string
	generation?: string
}
export interface PalScreenView {
	source: string
	width: number
	height: number
}
/** A native, read-only viewer ticket. The guest allocation credential stays in main. */
export interface PalComputerStreamView {
	id: string
	url: string
	width: number
	height: number
	generation: string
}
export interface JobView {
	id: string
	command: string
	status: string
	startedAt: number
	/** When the job ended (epoch milliseconds); absent while it runs, and from an older engine. */
	completedAt?: number
	exitCode?: number
	/** A non-zero code that is an answer ("No matches found"), from an engine that says so. */
	exitNote?: string
	/** Termination is unconfirmed; the job remains owned and running. */
	recoveryRequired?: boolean
	/** Safe registry diagnostic; never the process provider's raw error. */
	stopError?: string
	/** A monitor watches a command's output and reports each line; it is not a shell the person runs. */
	kind?: 'monitor' | 'workflow'
	/** What a monitor watches, in the model's words; the row shows it as the label. */
	description?: string
	/** A workflow run: its phases and agents, for the row that draws it. Only on `kind: 'workflow'`. */
	workflow?: WorkflowRunView
	/** Set by the window: the job is a development server of the project's file. */
	server?: { name: string; url: string; starting?: true; failed?: true }
	/** Why a monitor ended without being stopped by the person. */
	stopReason?: 'expired' | 'too_much_output' | 'stopped'
}
export type WorkflowAgentState = 'queued' | 'running' | 'done' | 'failed' | 'skipped'
export type WorkflowRunState = 'running' | 'completed' | 'failed' | 'stopped'
/** One agent of a workflow run, as the card and the Background tasks table draw it. */
export interface WorkflowAgentView {
	index: number
	label: string
	status: WorkflowAgentState
	/** The number of the phase it belongs to, when it has one. */
	phase?: number
	startedAt?: number
	finishedAt?: number
	tokens: number
	error?: string
	/** The agent's own conversation, which the agent panel opens. */
	sessionId?: string
	/** It is running and its request cannot leave this computer. */
	waiting?: 'connection'
}
export interface WorkflowPhaseView {
	index: number
	title: string
	detail?: string
	done: number
	total: number
	failed: number
	running: number
}
/** A workflow run: what the engine knows, cut down to what the window draws. */
export interface WorkflowRunView {
	runId: string
	name: string
	description: string
	status: WorkflowRunState
	startedAt: number
	endedAt?: number
	elapsedMs: number
	tokens: number
	/** How many agents the run has, which can be more than `agents` lists. */
	agentCount: number
	error?: string
	pass?: number
	/** A stopped or failed run whose finished agents a new run can reuse. */
	resumable: boolean
	/** The run was cut short when the app last closed. */
	interrupted?: boolean
	phases: WorkflowPhaseView[]
	agents: WorkflowAgentView[]
}
/** What the card before a workflow starts shows: its name, purpose, steps and limits, and the script. */
export interface WorkflowReviewView {
	name?: string
	description?: string
	/** Why the name could not be read, in a sentence. */
	unreadable?: string
	phases: { title: string; detail?: string }[]
	limits: { concurrency: number; agents: number }
	/** The one-line summary the model gave the call, when it says something the purpose does not. */
	shownAs?: string
	script: string
	scriptCut?: true
	/** A call that continues an earlier run says what it reuses. */
	resume?: {
		resumable: boolean
		reused: number
		unfinished: number
		failed: number
		scriptChanged?: boolean
		problems: string[]
	}
}
export interface QueuedMessageView {
	id: string
	prompt: string
	attachments?: AttachmentView[]
	effort?: ReasoningEffort
	permissionMode?: DesktopSendOptions['permissionMode']
	/** Set when the message runs a command of the person's. */
	command?: true
	/** Held back: it runs only when the person runs it. */
	paused?: true
	/** It may already have reached the engine: it is never sent again by itself. */
	uncertain?: true
	/** Attached files a restart could not keep, by name. */
	lost?: string[]
	/** The model it starts on. */
	model?: ReplyModel
}
/** The model of a reply, or of a message that waits: Auto, or one picked by hand. */
export interface ReplyModel {
	auto?: boolean
	provider?: string
	model?: string
	label?: string
}
/** The file change a pending edit or write would make, worked out by the CLI. `before: null` is a new file. */
export interface PermissionPreview {
	path: string
	before: string | null
	after: string
	truncated?: boolean
	/** The engine's own count of the whole change, when it sends one; a cut preview cannot give it. */
	added?: number
	removed?: number
}
/** What one `sed -i` of plain substitutions would change in each file, worked out by the CLI without running it. */
export interface SedEditView {
	files: {
		/** The file as the command names it. */
		path: string
		changedLines: number
		/** The first changed lines: a remove row then an add row each. */
		rows: { kind: 'remove' | 'add'; line: number; text: string }[]
		moreLines?: number
	}[]
	backupSuffix?: string
}

/** One field of what an act in the browser writes or sends, named as the page names it. */
export interface BrowserFieldView {
	name?: string
	value?: string
	/** A password, a card detail or another hidden field: there is no value to show. */
	hidden?: true
}

/** What the page shows of an act Namzu asks to make on it. Every word is the page's own. */
export interface BrowserActView {
	/** The origin of the page. */
	site: string
	address?: string
	element?: { kind: string; name?: string }
	fields?: BrowserFieldView[]
	sends?: BrowserFieldView[]
	/** The origin the press sends to, where it is another than the page's. */
	destination?: string
	/** The words of the page dialog being answered. */
	message?: string
}

export interface PermissionView {
	id: string
	sessionId: string
	projectId: string
	calls: {
		id: string
		name: string
		input: unknown
		isDestructive: boolean
		/** Absent for other tools and for engines that send none. */
		preview?: PermissionPreview
		/** For a command that is one `sed -i` of plain substitutions: the change it makes to each file. Preview only. */
		sedEdit?: SedEditView
		/**
		 * Set by the agent on a call it asks about every time, whatever the person said before:
		 * a run outside the sandbox, a path outside the project or a protected one, a catastrophic
		 * removal, a program nobody can name, a tool or rule that always needs a person, the first
		 * look at the screen. Absent on an ordinary call and from an agent that sends none.
		 */
		alwaysAsk?: true
		/** The agent cannot see what this command will run, so only the person can answer; the card says so. */
		personOnly?: true
		/** Paths this call reaches outside the folders the conversation may use, as the agent marked them. */
		outsidePaths?: readonly string[]
		/**
		 * One short sentence saying why the agent asks about this call ("It runs a command built from
		 * another command's output, so it can't be checked ahead."). Absent when the agent knows no
		 * cause or sends none; the card shows nothing then.
		 */
		askReason?: string
		/**
		 * For a `computer_use` call, when the agent could tell: the application it works on, and
		 * why it should be asked about even where that application was allowed (it closes, deletes,
		 * sends or submits).
		 */
		computer?: {
			app?: string
			apps?: string[]
			consequence?: string
			browserAsk?: string[]
			/** The call itself says which window it works on, so `apps` is not a guess. */
			named?: true
			/** It looks further than those applications: the window list, or the whole display. */
			wide?: true
			/** More applications than `apps` holds: no yes given by name covers the call. */
			incomplete?: true
		}
		/**
		 * What would cover later calls like this one for the rest of the conversation, from an
		 * engine that can keep it. Absent on a call a person is asked about every time.
		 */
		allows?: CardAllow[]
		/** Asked only because nothing on the screen has been seen in this conversation yet. */
		firstLook?: true
		/** A screen or browser question of a conversation in Full access: answered without a card. */
		fullAccess?: true
		/**
		 * The origin of a page this call reads, asked about only because nobody listed the site: the
		 * card then asks about the site.
		 */
		site?: string
		/**
		 * For a call that changes one of the person's settings: the setting's name and the old and
		 * new value in the words Settings uses. The card shows these instead of the call's input.
		 */
		settingChange?: { setting: string; from: string; to: string }
		/** For a workflow start: what the review card shows, read by the engine from the script. */
		workflow?: WorkflowReviewView
		/** For a `browser_act` call: what the page shows of it, when the engine could ask. */
		browser?: BrowserActView
	}[]
	/** Set by this application where a yes to this card also shares the screen from now on. */
	sharesScreen?: true
	/**
	 * Set by this application where the card may offer "Always allow": these applications would then
	 * be used in every conversation without this card, until the person removes them in Settings.
	 */
	alwaysAllow?: { apps: string[]; browser?: true; look?: true }
	/**
	 * Set by this application on a site question: "Always allow" reads and uses these sites from then on
	 * without the card, until the person removes them in Settings.
	 */
	alwaysSites?: string[]
	/**
	 * Set by this application on a request that asks whether Namzu may use these applications in
	 * this conversation, instead of asking about one action. "Allow" (`approve_all`) allows them for
	 * the conversation, "Allow once" (`approve`) answers this action only, and No refuses.
	 */
	appRequest?: {
		apps: string[]
		browser?: true
		/** The yes also covers looking at the screen, whose pictures go to the model provider. */
		look?: true
	}
	/**
	 * Set when a teammate or thread asks, not the conversation itself. `detached` means the question
	 * is not part of a reply: it stays when the reply ends or is stopped, and "allow for this
	 * thread" covers that thread only. `sessionId` opens it.
	 */
	asker?: { name: string; sessionId?: string; detached?: true }
	/**
	 * The question belongs to no reply: the person asked for the thing themselves, such as running
	 * a development server from the Browser pane. It stays when a reply ends or is stopped.
	 */
	outsideTurn?: true
	/** The project's folders besides its own, so a path in one is not called outside the project. */
	folders?: readonly string[]
	/**
	 * A folder outside the project that this request reaches into and the person can give the
	 * project from the card. Worked out by main from the request itself.
	 */
	folderOffer?: { path: string }
	/**
	 * Set by this application on a request that is a question the agent put to the person: the
	 * card offers the choices and answers with `answerQuestion`, never with `respondPermission`.
	 * Its one call is named for the question tool, so the status mark reads it as "Question waiting".
	 */
	question?: { questions: QuestionItem[]; title?: string; elicitation?: ServiceAsk }
	/**
	 * Set with `question` on the request that asks whether to save a skill the agent drafted: the
	 * card shows the file and answers with `answerQuestion` (`user`, `project` or `cancel`).
	 */
	skillSave?: SkillSaveCard
	/**
	 * Set with `question` on the request that asks whether to create or change a scheduled task the
	 * agent proposed: the card shows the whole job and answers with `answerQuestion` (`create` or
	 * `save`, or `cancel`). Nothing is saved until the person presses Confirm.
	 */
	scheduleReview?: ScheduleReviewCard
	planApproval?: PlanApprovalCard
}
/**
 * Reject carries the person's note to the model (`feedback`) and, apart from any wrapper, as they wrote it (`note`) for the record; approve carries nothing.
 * `always` keeps the applications the request names in `alwaysAllow` for every conversation.
 * `remember` also keeps the narrow allows this request offers ({@link allowOffer}), worked out by main from the request it holds. `approve_all` answers only this application's own question about an application; the engine is never told it.
 */
export type PermissionResponse =
	| { outcome: 'approve'; remember?: true; always?: true; feedback?: undefined }
	| { outcome: 'approve_all'; remember?: undefined; always?: true; feedback?: undefined }
	| {
			outcome: 'reject'
			remember?: undefined
			always?: undefined
			feedback?: string
			note?: string
	  }
export type WindowMenu = 'edit' | 'view' | 'window' | 'help'
/** One entry of a window menu as the main process's application menu holds it, in its order. */
export interface WindowMenuEntry {
	/** `<menu>/<index>`: what `runWindowMenuItem` takes. Empty for a separator. */
	id: string
	kind: 'item' | 'checkbox' | 'separator'
	label: string
	/** The shortcut in Electron's spelling, for example `CmdOrCtrl+Z`. */
	accelerator?: string
	enabled: boolean
	checked?: boolean
}
export type WindowMenuModel = Record<WindowMenu, WindowMenuEntry[]>
export type WindowAppearance = 'light' | 'dark'
/** What a person chose for Appearance: a colour, or the device's own setting. */
export type WindowAppearanceSetting = WindowAppearance | 'system'
export interface WindowChrome {
	platform: 'darwin' | 'win32' | 'linux' | 'other'
	height: 36
}
export interface DesktopTurnRetry {
	turnId: string
	checkpointId: string
	/** The provider and model the turn stopped on; Try again runs on the model selected now. */
	original?: { provider: string; model: string }
	/** An outage stopped it: Namzu tries again by itself when the network is back. */
	awaitsNetwork?: true
}
/**
 * A turn a tool paused because it needs the person (a sign-in, a check on a page, a second factor).
 * It waits for nothing else: Continue resumes it from its checkpoint, Stop closes it, and a new
 * message moves on without it. `window` says whether the browser the agent drives has a window.
 */
export interface DesktopTurnHandoff {
	turnId: string
	checkpointId: string
	/** What the tool said the person has to do. */
	reason: string
	tool?: string
	cause?: string
	origin?: string
	profile?: string
	/** What opens a window when the browser has none. Read from the host, never shown: Desktop does not put terminal commands in front of a person. */
	loginCommand?: string
	/** `pane`: the page is a tab in the Browser pane, so there is no separate window or login command. */
	window?: 'visible' | 'none' | 'pane'
	/** With `window: 'pane'`: the Browser pane tab the person has to act in; absent, the first agent tab. */
	tabId?: string
}
export interface DesktopRetryStatus {
	retry?: DesktopTurnRetry
	handoff?: DesktopTurnHandoff
	notice?: string
	/**
	 * The turn stopped on a provider failure and waits for no decision: sending a new message closes it
	 * first (as "Continue without this reply" does) and runs on the model selected now.
	 */
	closable?: true
	/** A repeat is a new request; what one earlier request cost is still unknown. */
	unknownUsage?: number
}
/** What undoing a reply stands at; read from the CLI's file history, never kept by the UI. */
export type DesktopUndoState = 'applied' | 'undone' | 'partially_undone' | 'none' | 'expired'
export type DesktopUndoSkipReason = 'too-large' | 'outside-cwd' | 'sandbox' | 'snapshot-failed'
export interface DesktopUndoSkipped {
	path: string
	reason: DesktopUndoSkipReason
}
export interface DesktopTurnUndo {
	redoAvailable?: true
	turnId: string
	status: DesktopUndoState
	files: number
	/** Of those files, how many the reply created (files, never lines). */
	created: number
	/** Of those files, how many the reply deleted (files, never lines). */
	deleted: number
	/** Some command or delegated work could not be tracked. */
	uncoveredShell: boolean
	skipped: DesktopUndoSkipped[]
	/** Host clock of an undo this window observed; absent after a cold reopen. */
	undoneAt?: number
}
export type DesktopUndoAction = 'restore' | 'delete' | 'noop' | 'conflict'
export type DesktopUndoConflictReason =
	| 'drifted'
	| 'later-reply'
	| 'unavailable'
	| 'symlink'
	| 'outside-cwd'
export interface DesktopUndoFile {
	turnId: string
	path: string
	rel: string
	action: DesktopUndoAction
	source?: 'shell' | 'child'
	reason?: DesktopUndoConflictReason
	blockedBy?: string[]
}
export interface DesktopUndoPreview {
	turnId: string
	status: 'applied' | 'undone' | 'partially_undone'
	/** Names the plan the operator saw; an undo of any other plan is refused and re-planned. */
	planToken: string
	files: DesktopUndoFile[]
	skipped: DesktopUndoSkipped[]
	uncoveredShell: boolean
	laterTurnsOnSameFiles: string[]
}
export type DesktopUndoFileResult = 'restored' | 'removed' | 'skipped' | 'failed' | 'noop'
export interface DesktopUndoOptions {
	redo?: boolean
	/** Per path: skip (the default) or keep a copy of the file as it is now, then restore. */
	resolutions?: Record<string, 'skip' | 'keep_copy'>
	alsoUndoLater?: boolean
}
export interface DesktopUndoResult {
	turnId: string
	/** `plan-changed` means nothing was written and `replan` is what to show instead. */
	status: 'applied' | 'undone' | 'partially_undone' | 'plan-changed'
	files: Record<string, DesktopUndoFileResult>
	later?: Record<string, Record<string, DesktopUndoFileResult>>
	copies?: { path: string; sha256: string }[]
	replan?: DesktopUndoPreview
}
/** Empty paths mean the filesystem did not identify a file, or watching is unavailable. */
export type ProjectFilesChanged = {
	kind: 'project-files-changed'
	projectId: string
	paths: string[]
}
export type TurnPromptKind = 'approval' | 'question' | 'plan' | 'consent'

export interface TurnLedgerView {
	phase: 'idle' | 'running' | 'waiting' | 'settling' | 'stopping' | 'lost'
	rows: {
		id: string
		text: string
		files: Omit<AttachmentView, 'preview'>[]
		options?: Omit<DesktopSendOptions, 'attachmentIds'>
		createdAt: number
		delivery: 'steer' | 'queue'
		state: 'waiting' | 'delivering' | 'delivered' | 'parked' | 'unverified'
	}[]
	prompts: { promptId: string; kind: TurnPromptKind; state: 'open' | 'sending' }[]
}

export type DesktopEvent = (
	| ProjectFilesChanged
	| BackgroundWorkStatusEvent
	| {
			kind: 'prompt'
			sessionId: string
			prompt: string
			repeatFailed?: true
			/** The app started this turn itself (a workflow run ended): it opens a turn and draws no message of the person's. */
			wake?: true
			/** The run whose end the wake turn reports, so the turn opens with the end line. */
			wakeRun?: string
			messageId?: string
			/** The message runs one of the person's commands. */
			command?: true
			/** The pasted stretches of `prompt`. */
			pasted?: { start: number; end: number }[]
			/** The watch wrote `prompt` from this news. */
			notice?: MessageNotice
			attachments?: AttachmentView[]
	  }
	| {
			kind: 'update'
			projectId: string
			sessionId: string
			update: AcpSessionUpdate
			/**
			 * On a tool call that ended badly: the person had already asked to stop the reply when it
			 * ended, so the call was stopped while it ran, not a command that failed on its own.
			 */
			stopAsked?: true
	  }
	| { kind: 'permission'; request: PermissionView }
	| { kind: 'task'; sessionId: string; task: AcpTask; deleted?: true }
	/** How full the conversation is and whether it is being compacted; see `UsageNotice`. */
	| ({ kind: 'usage' } & UsageNotice)
	/** What each provider in use says about its account; see `LimitsNotification`. Account data, kept in memory. */
	| { kind: 'limits'; limits: LimitsNotification }
	/** Which phase a long marketplace or plugin step (one the app named with an `opId`) is in. */
	| ({ kind: 'op-progress' } & OpProgressView)
	/** How far a decision model download is, by the model's id. */
	| ({ kind: 'decision-progress' } & DecisionProgressView)
	/** A conversation's goal changed, or a turn of it ended. */
	| { kind: 'goal'; sessionId: string; state: GoalState }
	/** What a side chat is doing while its question is answered. */
	| { kind: 'side-chat-activity'; sessionId: string; requestId: string; text: string }
	/** What a finished turn changed and what checked it; see `OutcomeNotice`. */
	| ({ kind: 'outcome' } & OutcomeNotice)
	| ({ kind: 'turn-choice' } & TurnChoiceNotice)
	/** What the engine is waiting on between steps. */
	| {
			kind: 'activity'
			sessionId: string
			phase:
				| 'model'
				| 'computer-start'
				| 'computer-paused'
				| 'preparing'
				/** A tool call has begun to be written: whatever was being thought is over. */
				| 'tool-input'
				/** The attempt so far was thrown away and the reply starts over. */
				| 'attempt-dropped'
			at: number
			/** With `computer-paused`: the plain words that say why Namzu waits (one source, the engine's). */
			line?: string
	  }
	/** The tool servers the conversation is working without, sent before each reply. */
	| { kind: 'tool-servers'; sessionId: string; missing: string[] }
	| {
			kind: 'model-refusal'
			sessionId: string
			turnId?: string
			/** Absent when the turn is asked again: the refusals of the attempt before are dropped. */
			step?: import('./turn-notices.js').RefusalStep
	  }
	| { kind: 'saving'; sessionId: string; saving: import('./turn-notices.js').SavingState }
	/** Instructions or memory the model was given only part of, one line for each. */
	| { kind: 'context-cut'; sessionId: string; lines: string[] }
	/** What the model saw after a computer action, small, with where a click landed. */
	| { kind: 'computer-backend'; sessionId: string; backend: ComputerBackendView }
	| { kind: 'computer-frame'; sessionId: string; frame: ComputerFrameView }
	/** Transient, only for a live floating computer session. */
	| { kind: 'computer-pointer'; sessionId: string; point: ComputerPointer }
	/** One step the agent took on the screen, in words, for the "What I did" list. */
	| { kind: 'computer-step'; sessionId: string; step: ComputerStepView }
	/** The applications this conversation has allowed and the ones it has used. */
	| ({ kind: 'computer-apps'; sessionId: string } & ComputerAppsView)
	/** What the person chose not to be asked about again in this conversation. */
	| { kind: 'conversation-allows'; sessionId: string; allows: ConversationAllow[] }
	/** A changed setting is held back until this conversation's background work ends. */
	| { kind: 'settings-waiting'; sessionId: string }
	| { kind: 'tasks'; sessionId: string; tasks?: AcpTask[]; notice?: string }
	| { kind: 'permission-cleared'; sessionId: string; requestId?: string }
	/** The prompt with this id failed before its turn started: the engine holds no record of it. */
	| { kind: 'prompt-unsent'; sessionId: string; messageId: string }
	/** An idle conversation's history was let go; a window drops its copy and reads it on open. */
	| { kind: 'conversation-released'; sessionId: string }
	/** Display-only retirement; admitted, queued and retry file bytes are unchanged. */
	| {
			kind: 'attachment-previews-evicted'
			sessionId: string
			attachmentIds: string[]
	  }
	| ({ kind: 'retry-status'; sessionId: string } & DesktopRetryStatus)
	/** `at`: when the retry began; the turn's clock counts from it. */
	| { kind: 'retry'; sessionId: string; turnId: string; at?: number }
	| { kind: 'turn-state'; sessionId: string; ledger: TurnLedgerView }
	/**
	 * The paused turn was closed without being repeated; the conversation takes new messages.
	 * `withdrawn` means its message went back to the message box, so nothing of the turn stays in
	 * the transcript; without it the turn stays, marked as one the person went on without.
	 */
	| { kind: 'turn-closed'; sessionId: string; withdrawn?: true }
	/**
	 * The engine took an edited message in place of the one before it: the message `messageId`
	 * and everything after it, up to `byMessageId`, leave the transcript.
	 */
	| {
			kind: 'exchange-replaced'
			sessionId: string
			messageId: string
			byMessageId: string
			/** A rewind: draw its line, and take out everything from the message on. */
			rewound?: true
	  }
	/** The rewind just sent has its name, which its undo asks for. */
	| {
			kind: 'rewind-marked'
			sessionId: string
			rewindId: string
			restoresSeq: number
			markedAt: number
	  }
	/** The conversation was read again from its log: what was loaded of it is replaced. */
	| { kind: 'history-replaced'; sessionId: string; thread: import('./projection.js').ThreadState }
	| { kind: 'undo-status'; sessionId: string; turns: DesktopTurnUndo[] }
	| {
			kind: 'state'
			sessionId: string
			running: boolean
			liveInputSupported?: boolean
			/** The engine can move a command the reply waits on to the background. */
			commandsMovable?: true
			/** The model the running reply was started on. */
			replyModel?: ReplyModel
			retryLastTurnUnavailable?: string
			queued: string[]
			queuedItems?: QueuedMessageView[]
			error?: string
			/** The connection came back: drop the error that said it was lost. */
			clearError?: true
			/** Actual first-prompt preflight recovery; never overwrites a newer authored edit. */
			restoredDraft?: string
	  }
	| {
			kind: 'live-input'
			sessionId: string
			inputId: string
			prompt: string
			status: 'pending' | 'delivered' | 'unknown' | 'queued'
			/** Delivered as the model was about to be asked: it follows everything shown so far. */
			atEnd?: true
			/** The person took it back: any bubble drawn for it goes too. */
			withdrawn?: true
	  }
	| { kind: 'connection'; project: ProjectView }
	/**
	 * A request to the engine is taking long. `slow`: still waiting, nothing failed (a quiet
	 * state); `cleared`: it answered; no state: it was given up and the person is told.
	 */
	| {
			kind: 'project-request-timeout'
			projectId: string
			projectName: string
			state?: 'slow' | 'cleared'
	  }
	/** The account's Namzu folder changed under the running app; the text says what to do. */
	| { kind: 'home-notice'; text: string }
	| { kind: 'workspace'; view: WorkspaceView }
	/** The terminal tabs changed (one added, ended, renamed, closed or its badge moved). */
	| { kind: 'terminals'; terminals: TerminalTabView[] }
	/** The saved preferences changed; every window follows. */
	| { kind: 'settings'; settings: DesktopSettings }
	/** One project's settings changed; the sidebar and the project dialogs follow. */
	| { kind: 'project-settings'; projectId: string; settings: ProjectSettings }
	/** The native menu or a shortcut asked for Settings; only the focused window gets it. */
	| { kind: 'open-settings'; section?: SettingsSection; focusId?: string }
	/** The Help menu asked for the keyboard shortcuts sheet; only the focused window gets it. */
	| { kind: 'open-shortcuts' }
	/** The system opened a `.nzx` with this app: Plugins shows the add dialog for it. */
	| { kind: 'extension-file-opened' }
	/** A File menu tab entry (Close tab, Next tab, Previous tab); only the focused window gets it. */
	| { kind: 'tab-command'; command: TabCommand }
	/** The Edit menu's Find entries; the window finds in what it has in front. */
	| { kind: 'find'; command: 'open' | 'next' | 'previous' }
	/** A system notification was clicked: show this conversation; only the focused window gets it. */
	| {
			kind: 'show-conversation'
			sessionId: string /** The scheduled task whose run it is. */
			task?: string
			/** The folder that run worked in. */
			folder?: string
	  }
	/** A notification about a scheduled task, with no conversation, was clicked. */
	| { kind: 'show-scheduled-task'; name: string }
	/**
	 * A scheduled task's run ended or stopped for the person. One per run; the window shows it
	 * as a notice with an Open action when the run has a conversation, unless that conversation is
	 * the one in front of the person.
	 */
	| {
			kind: 'scheduled-run-notice'
			key: string
			tone: 'finished' | 'failed' | 'needs-you'
			jobName: string
			text: string
			sessionId?: string
			/** The folder the run's conversation is kept with. */
			folder?: string
			/** A system notification already told it in a focused app: the window adds none. */
			bannered?: true
	  }
	/** A commit was made from the app: what was judged about the project's old commit no longer holds. */
	| { kind: 'project-committed'; projectId: string }
	/** A global shortcut, a menu or the tray left something for the window to pick up (`takePendingEntries`). */
	| { kind: 'pending-entry' }
	/** The folder chooser returned a folder: what follows is the app's own work, so the screen shows it is busy. */
	| { kind: 'folder-chosen' }
	| { kind: 'project-removed'; projectId: string; sessionIds: string[] }
	/** A stored model list was refreshed and its rows differ; the next read returns the new rows. */
	| { kind: 'model-catalogue-updated'; engine: string; provider: string }
	/** An extension's state or its always-visible mark changed (from the engine that runs it). */
	| ({ kind: 'extensions-state' } & ExtensionStateEvent)
	/** An extension's page stopped, or asked Namzu to open one of Namzu's own screens about it. */
	| ({ kind: 'extension-page' } & ExtensionPageEvent)
	/** A key was saved or removed: every window re-reads which providers can answer. */
	| { kind: 'providers-changed' }
	/** The engine's config file changed on disk (an edit elsewhere or a save here): Settings reads it again. */
	| { kind: 'config-file-changed' }
	| {
			kind: 'pal-deleted'
			palId: string
			projectIds: string[]
			sessionIds: string[]
	  }
	| { kind: 'conversation-updated'; sessionId: string; view: ConversationView }
	/**
	 * A conversation this window saw removed is one again, a reply's unarchive among the ways: its
	 * rows may be shown, and a window that had put it away takes it again.
	 */
	| { kind: 'conversation-restored'; sessionId: string }
	/** A running command wants a password; `secret-closed` takes the box down. */
	| { kind: 'secret-prompt'; sessionId: string; prompt: SecretPromptView }
	| { kind: 'secret-closed'; sessionId: string; requestId: string }
	/** A reply asked for something to be shown beside its conversation. */
	| { kind: 'open-beside'; sessionId: string; target: OpenBesideTarget }
	/**
	 * The conversations with a finished turn nobody has looked at, whole each time. Main owns the
	 * set; `sequence` grows with every change, so a window keeps only the newest answer it saw.
	 */
	| { kind: 'unread'; ids: string[]; sequence: number }
	/** How linked pull requests stand, whole each time. */
	| { kind: 'pull-requests'; marks: PullRequestMarks }
	| { kind: 'sidebar-arrangement'; arrangement: SidebarArrangement }
	| {
			kind: 'conversation-removed'
			sessionId: string
			projectId: string
			archived: boolean
	  }
) & { readonly revision?: number; readonly at?: number }
/** One changed file of a project working tree. */
export interface ProjectChangeFile {
	path: string
	status: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'binary'
	added: number
	removed: number
	/** Previous path when `status` is 'renamed'. */
	oldPath?: string
	/** Set on a renamed or untracked file whose content is not text. */
	binary?: true
	/** With whitespace hidden, a file whose only changes were whitespace. */
	whitespaceOnly?: true
}

/** The working-tree changes of a project; `truncated` when a cap was hit. */
export interface ProjectChangesView {
	files: ProjectChangeFile[]
	truncated: boolean
}

/** Both sides of one changed file; a null side means the file is absent there. */
export interface ProjectDiffView {
	before: string | null
	after: string | null
	binary: boolean
	truncated: boolean
	/** A changed picture's sides, for a file that is one; `binary` is true beside it. */
	picture?: PictureDiffView
}

/** What a Changes pane compares the working tree with, or looks at. */
export type ProjectCompareBase =
	| { kind: 'head' }
	| { kind: 'branch'; ref: string }
	| { kind: 'commit'; sha: string }

export type ProjectCompareRequest =
	| { op: 'branches' }
	| { op: 'commits' }
	| { op: 'resolve'; base: ProjectCompareBase }
	| { op: 'changes'; base: ProjectCompareBase; hideWhitespace?: boolean }
	| { op: 'diff'; base: ProjectCompareBase; path: string }

export type ProjectCompareReply =
	| {
			op: 'branches'
			current: string | null
			defaultBranch: string | null
			branches: { name: string; remote: boolean }[]
	  }
	| {
			op: 'commits'
			commits: { sha: string; short: string; subject: string }[]
			/** All commits behind HEAD, for "n older commits not shown". */
			total: number
	  }
	| { op: 'resolve'; exists: boolean; parent?: string | null }
	| ({ op: 'changes' } & ProjectChangesView)
	| ({ op: 'diff' } & ProjectDiffView)
	/** A git read ran past its bound: an expected answer for a big repository or a busy machine. */
	| { op: 'slow' }

/** Creating a repository for a project folder; a failure is an answer with git's reason. */
export type RepositoryInitOutcome = { ok: true } | { ok: false; reason: string }

/** One entry of a project directory listing. */
/** An added folder's files beside the project's own, each named inside that folder. */
export interface AddedFolderFiles {
	/** The folder's whole path; a file of it is named by this, "/", and its path inside. */
	path: string
	/** What the person knows the folder by. */
	label: string
	paths: string[]
	folders: string[]
}
/** The names "@" and the Files filter search. */
export interface ProjectFileList {
	root?: string
	paths: string[]
	folders?: string[]
	truncated: boolean
	/** The added folders' names; absent for a project that has none. */
	added?: AddedFolderFiles[]
}
/** One repository of a project that has added folders, for Changes to choose between. */
export interface ProjectRepositoryView {
	/** The added folder's whole path; absent for the folder the work is in. */
	folder?: string
	name: string
	/** Null on a detached HEAD. */
	branch: string | null
}
export interface ProjectFileEntry {
	/** An added folder, listed beside the project's own entries under its whole path. */
	added?: true
	name: string
	/** Project-relative, '/' separated. */
	path: string
	kind: 'file' | 'directory'
}
/** One line of a project file that holds what was searched for. */
export interface ProjectTextMatch {
	path: string
	/** Counted from 1. */
	line: number
	/** The line, cut around its first match when it is long. */
	preview: string
	/** Where the matches are in `preview`, as [start, end). */
	ranges: [number, number][]
}
export interface ProjectTextSearch {
	matches: ProjectTextMatch[]
	/** More lines match than are listed. */
	limited: boolean
	/** Some files could not be searched, or not all of them were listed. */
	partial: boolean
}
export interface ProjectFileContent {
	path: string
	size: number
	kind: 'text' | 'image' | 'binary' | 'too-large'
	/** Text up to 2 MiB, strict UTF-8. */
	text?: string
	/** Revision of editable project text. */
	revision?: string
	/** Sniffed raster image up to 4 MiB as a data: URL. */
	image?: string
	/** Markdown only, parsed with yaml in main. */
	frontmatter?: { key: string; value: string }[]
	/** Markdown body without the frontmatter block. */
	markdown?: string
}
export type ProjectFileWriteResult = { kind: 'saved' } | { kind: 'conflict'; revision: string }

export interface ProjectLinkResolution {
	ref: string
	path?: string
	line?: number
	/** The folder `path` stands in, as the host read it. */
	root?: string
}
/**
 * What main knows before the page paints, read once through a synchronous preload call. It is
 * seed data only: every field is replaced by the asynchronous read that follows, and a window
 * that gets no snapshot works exactly as before.
 */
export interface DesktopBoot {
	settings: DesktopSettings
	workspace: WorkspaceView
	/** Saved projects not yet connected read as `connecting`; ids match the ones that connect. */
	projects: ProjectView[]
	/** The saved views of the conversations that are open as tabs in this window. */
	conversations: ConversationView[]
	/** True for a window created by this app start, once; false for one opened later or reloaded. */
	launch: boolean
	/** How the sidebar looked when the app last closed, for its first frame only; absent on a fresh profile. */
	sidebar?: SidebarSnapshot
	/** The last messages of the conversation in front when the app closed, for the first screen only. */
	transcript?: TranscriptSnapshot
	/** The provider list the engine last answered with; the first screen shows it marked as being checked. */
	providers?: ProviderView
	/** The sections the person folded, so the first frame already shows them folded. */
	collapsedSections?: SidebarSectionId[]
	sidebarFilter?: SidebarFilter
	sidebarView?: SidebarView
	sidebarArrangement?: SidebarArrangement
	/** The folders of the pinned projects, which stand above the others. */
	projectPins?: string[]
	/** The projects put away, which the sidebar leaves out. */
	archivedProjects?: string[]
	/** The icon of each project that chose one, by project id. */
	projectIcons?: Record<string, ProjectIcon>
	unread?: ConversationUnreadView
	/**
	 * One plain sentence about files this start set aside because they were damaged. It is handed
	 * to every window, including one reloaded after a crash, until a window acknowledges it.
	 */
	notice?: { id: string; text: string }
	/**
	 * One plain sentence when the app closed unexpectedly last time, with the folder the report
	 * is in one click away. Acknowledged through the same call as `notice`.
	 */
	crashNotice?: { id: string; text: string }
}

/** What a card shows about a made file besides its name. */
export interface SessionOutputDetail {
	path: string
	size?: number
	missing?: true
	preview?: string
}

/**
 * The interface state main keeps for the window (layout, panes, collapsed sections). `snapshot` is
 * read synchronously before the first paint; writes are fire and forget.
 */
export interface ViewStateBridge {
	/** Everything stored, as plain strings; absent when main did not answer. */
	readonly snapshot?: Record<string, string>
	/** Hands over what `localStorage` held before this store existed; main answers what may be deleted. */
	importLegacy(entries: Record<string, string>): {
		snapshot: Record<string, string>
		deletable: string[]
	} | null
	set(key: string, value: string): void
	remove(key: string): void
	/** Another window changed a key; `value` is null for a removal. Returns the way to stop listening. */
	onChange(listener: (change: { key: string; value: string | null }) => void): () => void
}

/* The application path and the System Settings URLs stay in the main process. */
export type MacHelperAction = 'drag' | 'reveal' | 'accessibility' | 'screenCapture'
export type MacHelperStatus =
	| {
			status: 'ready'
			accessibility: boolean
			screenCapture: boolean
			/** What this Mac calls the Accessibility switch, when it is not by that name. */
			accessibilityName?: string
			/** A permission is missing, and the list may hold the row of a helper built here before. */
			olderHelper?: true
	  }
	| { status: 'unavailable'; reason: 'compiler' | 'disabled' | 'system' | 'failed' }

/** What the Quick Entry box hands to a window. */
export interface QuickEntryItem {
	text: string
	files?: AttachmentInput[]
	/**
	 * Where the box said the conversation would be: a project, or `null` for none. Absent when no
	 * window had said yet, and the window then chooses as New conversation does.
	 */
	projectId?: string | null
	/** The "/name" the words start with was typed in the box, so it may run as a command. */
	typedCommand?: true
	/** Stretches of the words that were pasted or dropped there, not typed. */
	pasted?: string[]
}

/** A Quick Entry message a window still has: neither sent nor discarded. */
export interface HeldQuickEntry {
	item: QuickEntryItem
	/** The conversation made for it, which has the words in its message box. */
	target?: string
	/** The files that conversation did not take. */
	missing?: AttachmentInput[]
	/** It was still on its way, not refused, when the window said so. */
	onTheWay?: true
}

/** What a menu or tray row asks of the app window; the window does it the way its own buttons do. */
export type MenuCommand =
	| 'new-conversation'
	| 'new-window'
	| 'new-project'
	| 'add-folder'
	| 'back'
	| 'forward'
	| 'previous-conversation'
	| 'next-conversation'
	| 'toggle-sidebar'
	| 'open-settings'
	| 'open-updates'
	| 'open-shortcuts'
	| 'open-whats-new'
	| 'search'
	| `toggle-pane-${MenuPane}`
	| 'close-pane'

/** What the window in front has for the File menu to close and to step through. */
export interface TabMenuState {
	/** What Cmd+W closes; absent when nothing is left to close but the window. */
	close?: 'tab' | 'conversation' | 'terminal'
	/** There is another tab to step to. */
	several: boolean
}

/**
 * `read`: the model has it already. `gone`: it is no longer in the reply for another reason.
 * `unsupported`: this engine cannot give one back.
 */
export type LiveWithdrawResult =
	| { outcome: 'withdrawn'; prompt: string; pasted?: { start: number; end: number }[] }
	| { outcome: 'read' }
	| { outcome: 'gone' }
	| { outcome: 'unsupported' }

export interface DesktopApi {
	/** Opens the screen control panel without sending a chat message. */
	openControlBar?(projectId: string, sourceSessionId?: string): Promise<void>
	/** Available on macOS only. These operations never grant a system permission. */
	macHelperPermissions?(): Promise<MacHelperStatus>
	macHelperAction?(action: MacHelperAction): Promise<void>
	/** The brand pack in force for this app, read once at start; absent without one. */
	readonly brand?: import('@namzu/sdk/brand/text').ResolvedBrand | null
	/** The pre-paint snapshot; absent when main did not answer. */
	readonly boot?: DesktopBoot
	/** The window's saved interface state. */
	readonly viewState?: ViewStateBridge
	/** Open a user-selected HTTP(S) source in the system browser. */
	openExternal?(url: string): Promise<void>
	/** Opens the system's page where microphone access is given; absent where it has none. */
	openMicrophoneSettings?(): Promise<void>
	/** Keeps a decoded sound file as the custom notification sound; answers its id. */
	saveNotificationSound?(wav: Uint8Array): Promise<string>
	/** Opens the system's page for notifications (Windows, macOS). */
	openNotificationSettings?(): Promise<void>
	/** What the built-in browser holds that can be cleared now. */
	browserData?(): Promise<import('./browser-data.js').BrowserDataSummary>
	clearBrowserData?(kinds: import('./browser-data.js').BrowserDataKinds): Promise<void>
	/** Explicit plain-text copy; bounded to 4 MiB UTF-8 and never truncated. */
	copyText?(text: string): Promise<void>
	/** Copy a reply in two formats at once: rendered HTML and plain text without Markdown marks. */
	copyRich?(payload: { text: string; html: string }): Promise<void>
	/** The whole paths of the folders added to the project, for the files of the Files pane. */
	projectAddedFolders?(projectId: string): Promise<string[]>
	/** The repositories among the project's own folder and the added ones; empty with none added. */
	projectRepositories?(projectId: string): Promise<ProjectRepositoryView[]>
	/** What another agent program's setup holds that can be taken over; one project's, or all of it. */
	setupImport?(projectId?: string): Promise<SetupImportItem[]>
	applySetupImport?(choices: SetupImportChoice[]): Promise<SetupImportOutcome>
	/** The visible project's folders to watch in this window. An absent project clears the watch. */
	watchProjectFiles?(projectId?: string, folders?: readonly string[]): Promise<void>
	pasteTerminal?(): Promise<void>
	/** One directory of a project, ignored paths hidden; `dir` '' is the root. */
	listProjectDirectory?(projectId: string, dir: string): Promise<ProjectFileEntry[]>
	/**
	 * Every file path for quick open, and every folder; `truncated` when a cap was hit. `root` is
	 * the folder that was read, which the paths are relative to.
	 */
	projectFileIndex?(projectId: string): Promise<ProjectFileList>
	/**
	 * Lines of the project's files that hold `query`, ignored files left out. A newer call ends the
	 * one before it, which answers with nothing; an empty `query` only ends it.
	 */
	searchProjectText?(projectId: string, query: string): Promise<ProjectTextSearch>
	/** A project file as text, image or a size/binary verdict. */
	readProjectFile?(projectId: string, path: string): Promise<ProjectFileContent>
	/** A document (pdf, docx, xlsx, pptx, csv) of the project as bytes, or a plain reason it is not shown. */
	readProjectDocument?(projectId: string, path: string): Promise<ProjectDocument>
	/** A ZIP of the project as bytes, read in memory and never unpacked to disk. */
	readProjectArchive?(projectId: string, path: string): Promise<ProjectArchive>
	/** Who changed each line of a project file last; null where the host cannot say. */
	projectBlame?(projectId: string, path: string): Promise<ProjectBlameView | null>
	/** Opens the system print dialog for a PDF drawn as page pictures; `name` titles the print job. */
	printDocumentPages?(name: string, pages: PrintPage[]): Promise<void>
	writeProjectFile?(
		projectId: string,
		path: string,
		contents: string,
		expectedRevision: string,
	): Promise<ProjectFileWriteResult>
	/**
	 * A file this conversation's turns wrote, or one inside its work folder, for the preview pane.
	 * The host decides what may be read; any other path is refused in plain words.
	 */
	readSessionOutput?(sessionId: string, path: string): Promise<ProjectFileContent>
	/**
	 * The Browser pane's pages for a conversation. The host owns the pages; this asks it to open,
	 * navigate, go back, place the active page in a rectangle of the window, and so on, and
	 * answers with the pages as they now are.
	 */
	browserPane?(sessionId: string, request: BrowserPaneRequest): Promise<BrowserPaneState>
	/** A conversation's "Auto-verify changes"; undefined where it has no such choice. */
	autoVerify?(sessionId: string): Promise<AutoVerifyView | undefined>
	/** Writes the choice into the project's server file; `reason` says why it was not. */
	setAutoVerify?(sessionId: string, on: boolean): Promise<AutoVerifyView | undefined>
	/** A conversation's development servers; undefined where it has none to show. */
	devServers?(sessionId: string): Promise<DevServersView | undefined>
	/** The servers the project's files tell of; undefined where none can be looked for. */
	devServerDetect?(sessionId: string): Promise<DevServerCandidateView[] | undefined>
	/** Writes one of those into the project's server file. It starts nothing. */
	devServerAdd?(sessionId: string, name: string): Promise<DevServerAddView>
	/** Starts again what was stopped unwatched, for the person back at a server's page. */
	devServerWake?(sessionId: string): Promise<void>
	/** Starts a server of the project's file. Resolves once its start is under way. */
	devServerRun?(sessionId: string, name: string): Promise<void>
	devServerStop?(sessionId: string, name: string): Promise<void>
	/** The end of a server's output; undefined where there is none to show. */
	devServerLog?(sessionId: string, name: string): Promise<DevServerOutputView | undefined>
	onBrowserEvent?(listener: (state: BrowserPaneState) => void): () => void
	/** The pages visited in the built-in browser: what matches, and removing them. */
	browserHistory?(request: BrowserHistoryRequest): Promise<BrowserHistoryAnswer>
	/** Holds the computer awake for one conversation while on; with no `on`, only reads. */
	keepAwake?(sessionId: string, on?: boolean): Promise<boolean>
	/** Opens such a file in the default browser (a web page only) or shows it in its folder. */
	openSessionOutput?(
		sessionId: string,
		path: string,
		target: 'browser' | 'file-manager' | 'system',
	): Promise<void>
	/** Size and a one-line start for each file a conversation made, for its cards. */
	describeSessionOutputs?(sessionId: string, paths: string[]): Promise<SessionOutputDetail[]>
	/** Result files a turn made by running something, with the turn; empty when none were found. */
	madeSessionFiles?(
		sessionId: string,
	): Promise<{ path: string; turn: number; since?: number; temporary?: true }[]>
	/**
	 * Saves a copy of such a file where the person chooses, in the system's save dialog. `saved` is
	 * false when they closed the dialog.
	 */
	saveSessionOutput?(sessionId: string, path: string): Promise<{ saved: boolean }>
	/** The files conversations of every project produced, newest first. */
	libraryFiles?(): Promise<LibraryView>
	/** The conversation a file of that list came from, ready to open. */
	libraryConversation?(sessionId: string): Promise<LibraryOpenedConversation>
	/** Opens a file of that list; `missing` when nothing is at its path any more. */
	openLibraryFile?(path: string): Promise<{ missing: boolean }>
	/**
	 * Saves a picture the window shows (a `data:` address of a raster image) where the person
	 * chooses, in the system's save dialog. `saved` is false when they closed the dialog.
	 */
	saveImageCopy?(name: string, dataUrl: string): Promise<{ saved: boolean }>
	/** Working-tree changes; null when not a git repository, untrusted or unavailable. */
	projectChanges?(projectId: string, folder?: string): Promise<ProjectChangesView | null>
	/** Before and after text of one changed file. */
	projectDiff?(projectId: string, path: string, folder?: string): Promise<ProjectDiffView>
	/** Branches, commits and changes against a branch's fork point or a commit; null without a repository. */
	projectCompare?(
		projectId: string,
		request: ProjectCompareRequest,
		folder?: string,
	): Promise<ProjectCompareReply | null>
	/** The staged or unstaged changes apart; null when the folder or engine cannot tell them apart. */
	projectIndexChanges?(
		projectId: string,
		scope: ChangeScope,
		folder?: string,
	): Promise<IndexChangesView | null>
	projectIndexDiff?(
		projectId: string,
		scope: ChangeScope,
		path: string,
		folder?: string,
	): Promise<IndexDiffView>
	/** Stage, unstage, revert or take a revert back; a refusal is an answer with its reason. */
	projectChange?(
		projectId: string,
		request: ChangeRequestView,
		folder?: string,
	): Promise<ChangeOutcomeView>
	/** Runs `git init` in a project folder that has no repository. */
	projectInitRepository?(projectId: string): Promise<RepositoryInitOutcome>
	/** Which reply references name real project files, and at which line. */
	resolveProjectLinks?(projectId: string, refs: string[]): Promise<ProjectLinkResolution[]>
	/** Open a project path in an editor, the file manager or a terminal. */
	openProjectPath?(
		projectId: string,
		path: string,
		target: 'editor' | 'file-manager' | 'terminal' | 'system',
		line?: number,
	): Promise<void>
	/** Editors found on this machine. */
	projectEditors?(): Promise<{ id: 'vscode' | 'cursor'; label: string }[]>
	/** Archived conversations of a project. */
	archivedConversations?(projectId: string, offset?: number): Promise<ConversationView[]>
	openArchivedConversation?(sessionId: string): Promise<{
		title: string
		thread: import('./projection.js').ThreadState
	}>
	/**
	 * The saved messages that stand before position `before`, one bounded page of them, and where
	 * that page starts (0: the conversation's first message).
	 */
	earlierHistory?(
		sessionId: string,
		before: number,
	): Promise<{ start: number; thread: import('./projection.js').ThreadState }>
	/** A saved message in full, for one a page sent only the start of. */
	wholeMessage?(
		sessionId: string,
		messageId: string,
	): Promise<{ text: string; attachments?: AttachmentView[]; clipped?: true }>
	deleteConversation?(
		sessionId: string,
		options?: { stop?: boolean; archivedOnly?: boolean },
	): Promise<void>
	/** Bring an archived conversation back into the catalogue. */
	restoreConversation?(sessionId: string): Promise<ConversationView>
	/** Puts a conversation's missing worktree back on its branch. */
	restoreWorktree?(sessionId: string): Promise<ConversationView>
	/** Gives a conversation that has started a worktree of its own, with its uncommitted files. */
	continueInWorktree?(sessionId: string): Promise<ConversationView>
	/** The worktrees Namzu made, across the projects open now. */
	worktreeInventory?(): Promise<import('./worktrees.js').WorktreeInventory>
	/** Deletes one, in the state `token` names. */
	deleteWorktree?(projectId: string, path: string, token: string): Promise<void>
	/** A project's setup command for new worktrees; with `command`, saves it. Null where not offered. */
	worktreeSetup?(
		projectId: string,
		command?: string,
	): Promise<import('./worktrees.js').WorktreeSetup | null>
	/** The worktree a first message spoken in this conversation is to get; null for none. */
	spokenWorktree?(sessionId: string, request: WorktreeRequest | null): Promise<void>
	/**
	 * The head of a public HTTPS page a reader is looking at. `null` means no
	 * details for this link — refused, not HTML, unreachable or too slow — and
	 * never carries a reason, so no page text or address reaches diagnostics.
	 */
	linkPreview?(url: string): Promise<import('./link-preview-protocol.js').LinkPreviewPage | null>
	/** A sniffed raster image as a `data:` URL, or `null`. */
	linkPreviewImage?(
		url: string,
		kind: import('./link-preview-protocol.js').LinkPreviewImageKind,
	): Promise<string | null>
	voiceModels?: import('./model-library.js').ModelLibraryBridge['voiceModels']
	voiceModelAction?: import('./model-library.js').ModelLibraryBridge['voiceModelAction']
	localSpeechState?(): Promise<import('./local-speech-protocol.js').LocalSpeechState>
	localSpeechConfigure?(
		settings: Partial<import('./local-speech-protocol.js').LocalSpeechSettings>,
	): Promise<import('./local-speech-protocol.js').LocalSpeechState>
	localSpeechInstall?(): Promise<import('./local-speech-protocol.js').LocalSpeechState>
	/** Delete the downloaded voice engine; the saved speech preferences stay. */
	localSpeechUninstall?(): Promise<import('./local-speech-protocol.js').LocalSpeechState>
	localSpeechSpeak?(
		input: import('./local-speech-protocol.js').LocalSpeechSpeakInput,
	): Promise<{ requestId: string }>
	localSpeechCancel?(requestId: string): Promise<void>
	localSpeechAcknowledge?(requestId: string, sequence: number): Promise<void>
	onLocalSpeechEvent?(
		listener: (event: import('./local-speech-protocol.js').LocalSpeechEvent) => void,
	): () => void
	localListeningState?(): Promise<import('./local-listening-protocol.js').LocalListeningState>
	localListeningInstall?(): Promise<import('./local-listening-protocol.js').LocalListeningState>
	localListeningCancelInstall?(): Promise<
		import('./local-listening-protocol.js').LocalListeningState
	>
	/** Delete the downloaded voice input files; the agreement to use the microphone stays. */
	localListeningUninstall?(): Promise<import('./local-listening-protocol.js').LocalListeningState>
	onLocalListeningEvent?(
		listener: (event: import('./local-listening-protocol.js').LocalListeningEvent) => void,
	): () => void
	/**
	 * Start listening for this window's conversation, or for a dictation its message box. Rejects
	 * with a plain sentence.
	 */
	voiceInputStart?(
		sessionId: string,
		way?: import('./voice-input-protocol.js').VoiceInputWay,
		/** Named back in the events of this opening, so that a late one of an earlier is told apart. */
		take?: number,
	): Promise<void>
	/** About 100 ms of 16 kHz mono audio. Rejects once main has stopped listening. */
	voiceInputAudio?(sessionId: string, samples: Float32Array): Promise<void>
	/** Ends a dictation: the last words still arrive, then the `ended` event. */
	voiceInputFinish?(): Promise<void>
	/** Closes the microphone at once; nothing more arrives. */
	voiceInputStop?(): Promise<void>
	onVoiceInputEvent?(
		listener: (event: import('./voice-input-protocol.js').VoiceInputEvent) => void,
	): () => void
	/** Whether Record your screen is offered on this computer, and why not. */
	recordingAvailability?(): Promise<import('./recording-protocol.js').RecordingAvailability>
	/** Opens the chooser; resolves when the person has started, cancelled or been refused. */
	recordingStart?(options: {
		provider: string
		microphones?: import('./recording-protocol.js').ChooserMicrophone[]
		microphone?: string
	}): Promise<
		| { started: true }
		| { started: false; reason: 'cancelled' | 'unavailable' | 'busy' | 'failed'; message?: string }
	>
	/** The recording waiting for review, if one is. */
	recordingReview?(): Promise<import('./recording-protocol.js').RecordingReviewView | undefined>
	recordingEdit?(
		edit:
			| { kind: 'step'; id: number }
			| { kind: 'picture'; index: number }
			| { kind: 'pictures' }
			| { kind: 'voice' },
	): Promise<import('./recording-protocol.js').RecordingReviewView | undefined>
	recordingDiscard?(): Promise<void>
	/** Send: puts the recording into this draft as one attachment; the text goes in the message box. */
	recordingSend?(
		ownerId: string,
		note?: string,
	): Promise<{ attachments: AttachmentView[]; text: string }>
	/** About 100 ms of 16 kHz mono narration audio. */
	recordingAudio?(samples: Float32Array): Promise<void>
	recordingNarrationLost?(): Promise<void>
	onRecordingNotice?(
		listener: (notice: import('./recording-protocol.js').RecordingNotice) => void,
	): () => void
	workspace?(): Promise<WorkspaceView>
	workspaceAction?(action: WorkspaceAction): Promise<WorkspaceView>
	workspaceReady?(transferId: string): Promise<WorkspaceView>
	workspaceCloseReady?(closeId: string): Promise<void>
	/** Native diagnostic paths and storage status; never journal or raw error payloads. */
	diagnostics?(): Promise<DesktopDiagnosticsView>
	setComputerKeyboardCapture?(enabled: boolean): Promise<void>
	/** What one pane has on screen, so a conversation that waits unseen says so. */
	reportInView?(paneId: string, conversationId: string | null): Promise<void>
	/** Saved preferences main acts on; changes arrive as `settings` events. */
	settings?(): Promise<DesktopSettings>
	setSettings?(patch: Partial<DesktopSettings>, token?: string): Promise<SettingsChangeResult>
	/** Settings the engine owns (limits, tools, sandbox, ...); the engine describes and validates them. */
	configSettings?(projectId?: string): Promise<ConfigSettingsView>
	setConfigSetting?(
		change: ConfigSettingChange,
		token?: string,
		/** The open project: the reply then carries that project's layers. */
		projectId?: string,
	): Promise<ConfigSettingResult>
	/** The system folder picker; the chosen folder's path, or null when the person cancels. */
	pickFolder?: {
		/** Several folders at once (the Edit project dialog): the chosen folders, none when the person cancels. */
		(options: PickFolderOptions & { multiple: true }): Promise<string[]>
		(options?: PickFolderOptions & { multiple?: false }): Promise<string | null>
	}
	/** Which of these folders exist (a folder, not a file), asked with absolute paths only. */
	existingFolders?(paths: string[]): Promise<string[]>
	/** What Namzu keeps for one project beyond its folder (icon, brief, models, pinned, paused ...). */
	projectSettings?(projectId: string): Promise<ProjectSettings>
	/** Changes some keys; a key set to null is cleared. Answers the new value. */
	updateProjectSettings?(
		projectId: string,
		change: { [K in keyof ProjectSettings]?: ProjectSettings[K] | null },
	): Promise<ProjectSettings>
	/** Ids of archived projects (hidden from the sidebar). */
	archivedProjects?(): Promise<string[]>
	/** The files of a project made without a folder (its Context tab); paths are relative to its files folder. */
	projectFiles?(projectId: string): Promise<ProjectFilesView>
	/** Bytes the project's files use and the free space on their volume. */
	projectStorage?(projectId: string): Promise<ProjectStorageView>
	/** Opens the file or folder dialog and copies what was chosen into `into`; large files ask first (`confirm`). */
	addProjectFiles?(
		projectId: string,
		request: ProjectFilesAddRequest,
	): Promise<ProjectFilesAddResult>
	/** Files dropped on the panel: the preload reads their paths (or bytes) and copies them in. */
	dropProjectFiles?(
		projectId: string,
		files: ArrayLike<File>,
		into: string,
	): Promise<ProjectFilesAddResult>
	/** Copies what `addProjectFiles` held back for a large file, after the person agreed. */
	confirmProjectFiles?(projectId: string, token: string): Promise<ProjectFilesAddResult>
	/** A new folder under `parent`; answers its relative path. */
	newProjectFolder?(projectId: string, parent: string, name: string): Promise<string>
	/** Opens a file with the system. */
	openProjectFile?(projectId: string, path: string): Promise<void>
	/** Shows a file in the system's file manager. */
	showProjectFile?(projectId: string, path: string): Promise<void>
	/** Renames a file or folder in place; answers the new relative path. */
	renameProjectFile?(projectId: string, path: string, name: string): Promise<string>
	/** Moves a file or folder to the system trash. */
	deleteProjectFile?(projectId: string, path: string): Promise<void>
	/** The project's AGENTS.md as the Memory section edits it. */
	projectInstructions?(projectId: string): Promise<ProjectInstructionsView>
	saveProjectInstructions?(
		projectId: string,
		text: string,
		revision: string,
	): Promise<ProjectInstructionsOutcome>
	/** The installed skills (names and where they live), for a project or the person's own; null where the engine cannot say. */
	installedSkills?(projectId?: string): Promise<InstalledSkillsView | null>
	/** Every skill with its state, place, time and use, for the Customize page; null where the engine cannot say. */
	skillCatalog?(projectId?: string): Promise<SkillCatalogView | null>
	/** The files in one skill's folder; null where the engine cannot say. */
	skillFiles?(name: string, projectId?: string): Promise<SkillFilesView | null>
	/** One text file of a skill's folder, up to 256 KiB; null where the engine cannot say. */
	skillFile?(name: string, path: string, projectId?: string): Promise<SkillFileTextView | null>
	/** The file dialog for skills (.skill, .zip, .md); what was chosen, registered for staging. Empty when cancelled. */
	chooseSkillFiles?(): Promise<SkillPathChoiceView[]>
	/** The folder dialog for a skill folder. */
	chooseSkillFolder?(): Promise<SkillPathChoiceView[]>
	/** Files dropped on the page, by the paths the preload read from them; registered after a check. */
	dropSkillFiles?(files: File[]): Promise<SkillPathChoiceView[]>
	/** Reads what was chosen and says what each would do; nothing is written. Null where the engine cannot. */
	stageSkills?(paths: string[], projectId?: string): Promise<SkillStageView | null>
	/** Writes the staged skills the person said yes to, replacing and accepting only the names listed. */
	installSkills?(
		change: {
			stageId: string
			scope: SkillScope
			replace?: string[]
			accept?: string[]
		},
		projectId?: string,
	): Promise<SkillInstallView | null>
	/** Makes a skill from a name, a description and instructions. */
	createSkill?(
		change: {
			name: string
			description: string
			instructions: string
			scope: SkillScope
			replace?: boolean
		},
		projectId?: string,
	): Promise<SkillCreateView | null>
	changeSkill?(change: SkillChange, projectId?: string): Promise<SkillChangeView | null>
	/** Moves a skill the person added into the backups folder. */
	removeSkill?(name: string, tier: SkillScope, projectId?: string): Promise<SkillRemoveView | null>
	/** The file dialog for a plugin archive (.zip, .plugin); what was chosen, registered for staging. Empty when cancelled. */
	choosePluginFile?(): Promise<SkillPathChoiceView[]>
	/** The folder dialog for a plugin folder. */
	choosePluginFolder?(): Promise<SkillPathChoiceView[]>
	/** A plugin file dropped on the page, by the path the preload read from it; registered after a check. */
	dropPluginFile?(files: File[]): Promise<SkillPathChoiceView[]>
	/** Reads a chosen plugin aside and keeps it for ten minutes; null where the engine cannot. Nothing is installed. */
	stagePlugin?(path: string, opId?: string, projectId?: string): Promise<PluginStageView | null>
	/** What an address would be, from its text alone: no network. */
	previewMarketplace?(source: string, projectId?: string): Promise<MarketplacePreviewView | null>
	/** Reads the marketplace itself, keeping nothing: its owner, how many plugins it lists and the commit. Null where the engine cannot. */
	reviewMarketplace?(
		source: string,
		opId?: string,
		projectId?: string,
	): Promise<MarketplaceReviewView | null>
	/** Adds a marketplace after the person read the notice and what the review showed; `commit` is the one reviewed. */
	addMarketplace?(
		change: {
			source: string
			scope: PluginScope
			accepted: 'marketplace-v1'
			commit?: string
			digest?: string
			opId?: string
		},
		projectId?: string,
	): Promise<MarketplaceAddView | null>
	marketplaces?(projectId?: string): Promise<MarketplaceListView | null>
	removeMarketplace?(
		change: { name: string; confirm: true },
		projectId?: string,
	): Promise<MarketplaceRemoveView | null>
	updateMarketplaces?(
		change: { name?: string; opId?: string },
		projectId?: string,
	): Promise<MarketplaceUpdateView | null>
	availablePlugins?(
		marketplace: string,
		projectId?: string,
	): Promise<MarketplaceAvailableView | null>
	/** Reads a plugin and says what it would do, with the digest an install must send back. */
	planPlugin?(
		change: { id?: string; stageId?: string; scope: PluginScope; opId?: string },
		projectId?: string,
	): Promise<PluginPlanView | null>
	/** Installs what a plan showed, only with its digest. */
	installPlugin?(
		change: {
			planId: string
			digest: string
			scope: PluginScope
			consent: true
			enableLoading?: boolean
			opId?: string
		},
		projectId?: string,
	): Promise<PluginInstallView | null>
	/** Writes the saved yes or no for an installed plugin. */
	enablePlugin?(
		change: { id: string; scope: PluginScope; enabled: boolean },
		projectId?: string,
	): Promise<PluginEnableView | null>
	checkPluginUpdate?(
		change: { id: string; opId?: string },
		projectId?: string,
	): Promise<PluginUpdateCheckView | null>
	/** Updates an installed plugin; when what runs changed it answers `needs-consent` with the digest to send back as `acceptDigest`. */
	updatePlugin?(
		change: { id: string; acceptDigest?: string; opId?: string },
		projectId?: string,
	): Promise<PluginUpdateView | null>
	uninstallPlugin?(
		change: {
			id: string
			scope: PluginScope
			deleteData?: boolean
			/** Also delete what an extension the plugin carried collected. */
			deleteExtensionData?: boolean
			confirm: true
		},
		projectId?: string,
	): Promise<PluginUninstallView | null>
	/** Stops a long step by the id the app named it with. */
	cancelOp?(opId: string, projectId?: string): Promise<boolean>
	/** Which browser the engine would drive on this computer, read without launching it; null where the engine cannot say. */
	engineBrowser?(): Promise<EngineBrowserView | null>
	/**
	 * The Decision model section: where it runs, its points and what this computer offers; null where
	 * the engine cannot say. `otherGpu` asks for the fuller look at this computer (on Windows it starts
	 * PowerShell), which only a person's yes to a check should do.
	 */
	decisionModel?(options?: {
		otherGpu?: boolean
		/** The conversation in front: a subscription pause is shown for this one only. */
		sessionId?: string
	}): Promise<DecisionModelView | null>
	/** Changes where it runs, or one point's switch, and answers the new state. */
	changeDecisionModel?(change: DecisionModelChange): Promise<DecisionModelView>
	/** One cheap question to the chosen model; says in plain words how it went. `warm` only loads a model on this computer, with a long wait. */
	testDecisionModel?(request?: { warm?: boolean }): Promise<DecisionModelTestResult>
	/** Whether the offer to set up a faster decision model is due at the first computer-use step; null where the engine cannot say. */
	decisionOffer?(sessionId?: string): Promise<DecisionOfferView | null>
	/** Remembers the answer to that offer. */
	answerDecisionOffer?(answer: DecisionOfferAnswer): Promise<void>
	/** "Set it up for me": the title, the prepared message and the mode of the conversation to open; null where the engine cannot say. */
	decisionSetup?(recipe: string): Promise<DecisionSetupStart | null>
	/** One look at the engine for that job: still waiting, or connected and tested with its one result line. `giveUp` is the reason the conversation ended without it. */
	checkDecisionSetup?(request: {
		recipe: string
		model: string
		giveUp?: string
		/** The person chose "Use it" on a model found after they connected something else. */
		use?: boolean
		/** Names the job, so a cancel can tell the engine to save nothing for it. */
		job?: string
		/** The person cancelled the job: the engine drops that job's look and leaves what was saved as it was. */
		cancel?: boolean
	}): Promise<DecisionSetupCheck | null>
	/** Stops a download of that model, when one is running. */
	cancelDecisionModelGet?(id: string): Promise<boolean>
	/** Downloads a listed model through Ollama; the engine refuses unless the person confirmed the size. */
	getDecisionModel?(request: {
		id: string
		url: string
		confirmed: boolean
	}): Promise<DecisionModelGetResult>
	/** The person's own instructions every conversation starts from; null where the engine cannot say. */
	standingInstructions?(): Promise<StandingInstructionsView | null>
	/** Saves them; empty text removes them. */
	saveStandingInstructions?(text: string, revision?: string): Promise<StandingInstructionsView>
	/** The memories saved for a project; null where the engine cannot show them. */
	savedMemories?(projectId: string): Promise<SavedMemoriesView | null>
	readSavedMemory?(projectId: string, id: string): Promise<SavedMemoryDetail>
	/** Changes one memory, naming the version that was shown; 'changed' means it moved on since. */
	updateSavedMemory?(
		projectId: string,
		change: { id: string; revision: string; text: string; title?: string },
	): Promise<SavedMemoryOutcome>
	/** Deletes one memory for good, naming the version that was shown. */
	deleteSavedMemory?(
		projectId: string,
		change: { id: string; revision: string },
	): Promise<SavedMemoryOutcome>
	/** The tool servers in the person's own config file, as the Settings form edits them. */
	userMcpServers?(): Promise<UserMcpServersView>
	/** One tool server whole, for its edit form; the list carries no arguments or address path. */
	userMcpServer?(name: string): Promise<UserMcpServerView | undefined>
	/** Adds or edits one; a server that runs a command is answered with a question first. */
	saveUserMcpServer?(change: UserMcpServerChange, token?: string): Promise<UserMcpServerResult>
	removeUserMcpServer?(name: string): Promise<UserMcpServersView>
	/**
	 * Turns one tool server off or on, where it is defined. Saves only: nothing is started or
	 * contacted. Without a project only the person's own servers can be switched.
	 */
	setMcpServerEnabled?(
		projectId: string | undefined,
		name: string,
		origin: McpServerOrigin,
		enabled: boolean,
		/** The row switched was the person's own entry, not what the project uses under its name. */
		own?: boolean,
	): Promise<void>
	desktopInfo?(): Promise<DesktopInfo>
	/** Opens one of the app's own data folders in the file manager. */
	openDataFolder?(kind: DataFolderKind): Promise<void>
	/** Reveal one Pal's workspace folder in the file manager; main resolves the path from the Pal. */
	openPalFolder?(id: string): Promise<void>
	windowChrome(): Promise<WindowChrome>
	setWindowAppearance(appearance: WindowAppearanceSetting): Promise<void>
	/** How strongly a dialog or the viewer dims the page, 0 to 1 (0 when none does): the window's own buttons dim with it. */
	setWindowScrim(strength: number): Promise<void>
	windowMenuModel(): Promise<WindowMenuModel>
	runWindowMenuItem(id: string): Promise<void>
	projects(): Promise<ProjectView[]>
	pals(): Promise<PalView[]>
	/** The Recents filter the person chose; kept by main across restarts. */
	setSidebarFilter?(filter: SidebarFilter): Promise<void>
	/** How the sidebar is grouped and sorted; kept by main across restarts. */
	setSidebarView?(view: SidebarView): Promise<SidebarView>
	/** The order the person arranged the sidebar in. */
	sidebarArrangement?(): Promise<SidebarArrangement>
	setSidebarArrangement?(arrangement: SidebarArrangement): Promise<SidebarArrangement>
	/** Sidebar sections the person folded away; kept by main across restarts. */
	sidebarCollapsed?(): Promise<SidebarSectionId[]>
	setSidebarSectionCollapsed?(id: SidebarSectionId, collapsed: boolean): Promise<SidebarSectionId[]>
	/** Reports how the sidebar looks now; main keeps it for the next start's first frame. */
	setSidebarSnapshot?(snapshot: SidebarSnapshot): Promise<void>
	setTranscriptSnapshot?(snapshot: TranscriptSnapshot): Promise<void>
	/** The person has seen the start-up notice in `boot`; main stops handing it out. */
	acknowledgeNotice?(id: string): Promise<void>
	/** Ids of the Pals with an unread "New message" marker; kept by main across restarts. */
	palUnread?(): Promise<string[]>
	setPalUnread?(id: string, unread: boolean): Promise<string[]>
	/** Conversations that finished a turn while no window showed them; one owner in main. */
	conversationUnread?(): Promise<ConversationUnreadView>
	/** The pull request each conversation is linked to, as last looked up. */
	pullRequestMarks?(): Promise<PullRequestMarks>
	/** The panels this window can show and which are open, for the View menu. */
	setPaneMenuState?(state: PaneMenuState): Promise<void>
	/** Mark one conversation unread (menu) or read. Every window follows through an `unread` event. */
	setConversationUnread?(id: string, unread: boolean): Promise<ConversationUnreadView>
	palProviders(): Promise<ProviderView>
	/** The models of a new conversation with no project; needs no folder. */
	homeProviders?(): Promise<ProviderView>
	/** Their names, and what one of them can do, from the same place. */
	homeModels?(provider: string): Promise<ModelCatalogueView>
	homeModelSettings?(provider: string, model: string): Promise<ComposerModelSettings>
	/** Settings ▸ Models: every provider Namzu can use and how each is connected. */
	startProviderSignIn?(provider: string, way?: SignInWay): Promise<SignInStart>
	providerSignInStatus?(attemptId: string): Promise<SignInStatus>
	cancelProviderSignIn?(attemptId: string): Promise<SignInStatus>
	completeProviderSignIn?(attemptId: string, code: string): Promise<void>
	customEndpoints?(): Promise<CustomEndpointsView | undefined>
	customEndpointAction?(
		input: CustomEndpointAction,
	): Promise<CustomEndpointsView | { status: CustomEndpointCheck }>
	providerConnections?(): Promise<ProviderConnectionView[]>
	/** Saves a pasted key in the CLI's private store. The key is never returned or logged. */
	saveProviderKey?(provider: string, apiKey: string): Promise<ProviderConnectionView[]>
	removeProviderKey?(provider: string): Promise<ProviderConnectionView[]>
	/** Removes Namzu's own sign-in for a provider that has one (Microsoft 365 Copilot). */
	signOutProvider?(provider: string): Promise<ProviderConnectionView[]>
	/** A cheap authenticated check; never a model turn. */
	testProvider?(provider: string): Promise<ProviderTestResult>
	palModels(provider: string): Promise<ModelCatalogueView>
	createPal(input: PalCreateInput): Promise<PalView>
	updatePal(id: string, expectedRevision: number, changes: Partial<PalChanges>): Promise<PalView>
	/** Retire the profile after confirmed guest cleanup; workspace files and journals remain. */
	deletePal?(id: string, expectedRevision: number): Promise<{ id: string; deleted: true }>
	palCommunication?(sessionId: string, palId: string): Promise<PalCommunicationView>
	/** The inbox rows alone, read without disturbing an open settings dialog. */
	palInbox?(sessionId: string, palId: string): Promise<PalInboxView[]>
	updatePalPermission?(
		sessionId: string,
		palId: string,
		change: PalPermissionChange,
	): Promise<PalCommunicationView>
	createPalSubscription?(
		sessionId: string,
		palId: string,
		input: PalSubscriptionCreate,
	): Promise<PalCommunicationView>
	disablePalSubscription?(
		sessionId: string,
		palId: string,
		input: PalSubscriptionDisable,
	): Promise<PalCommunicationView>
	openPal(id: string): Promise<{
		pal: PalView
		project: ProjectView
		conversations: ConversationView[]
	}>
	palComputer(id: string): Promise<PalComputerView>
	/** What waits in one Pal's inbox. Optional: an older runtime cannot start a Pal from the app. */
	palInboxStart?(palId: string): Promise<PalInboxStartView>
	/**
	 * The person's click on "Start <Pal>". Main mints the evidence for the click itself; the caller
	 * supplies only the Pal.
	 */
	startPalInbox?(palId: string): Promise<PalInboxStartView>
	startPalComputer(id: string): Promise<PalComputerView>
	/**
	 * What this PC needs before a Pal's computer can run (Windows), checked again when `fresh`.
	 * Absent where the app has no host to ask.
	 */
	palComputerSetup?(fresh?: boolean): Promise<PalComputerSetupState>
	/**
	 * Run the setup plan the person agreed to, for the Pal whose Start began it. Main refuses a plan
	 * id it did not compute itself.
	 */
	runPalComputerSetup?(planId: string, palId?: string): Promise<PalComputerSetupState>
	/** Restart Windows. Only for the click on "Restart now", and only while setup waits for one. */
	restartPc?(): Promise<void>
	onPalComputerSetup?(listener: (state: PalComputerSetupState) => void): () => void
	stopPalComputer(id: string): Promise<PalComputerView>
	rebootPalComputer?(id: string, generation: string): Promise<PalComputerView>
	palScreen(id: string, generation?: string): Promise<PalScreenView>
	openPalComputerStream?(id: string, generation: string): Promise<PalComputerStreamView>
	closePalComputerStream?(id: string): Promise<void>
	humanComputer?(): Promise<HumanComputerView>
	/** Whether this window opens on the first-run page; read once, before the first paint. */
	firstRun?: FirstRunState
	/** Saves that the first run is over, by Start or by Skip. Rejects when the choice could not be saved. */
	finishFirstRun?(outcome: 'started' | 'skipped'): Promise<FirstRunState>
	/** Searches other tools' session history for folders. Reads paths and remotes only; main keeps nothing on disk. */
	scanProjects?(): Promise<ScanResult>
	/** Adds the folders the person ticked and confirmed; only paths the last search returned are accepted. */
	trustScannedFolders?(paths: string[]): Promise<TrustScannedResult>
	takeOverPalComputer?(id: string, generation: string): Promise<PalComputerView>
	returnPalComputerControl?(id: string, generation: string): Promise<PalComputerView>
	palComputerInput?(id: string, generation: string, input: PalComputerInput): Promise<void>
	openProject(): Promise<ProjectView | null>
	/**
	 * Takes a project out of Namzu: closes its connection, removes it from the list and from
	 * the trust list. Refused while work is running. Files and conversation journals stay.
	 */
	removeProject?(projectId: string): Promise<ProjectRemovalResult>
	/**
	 * Gives a project the name Namzu shows for it. A folder Namzu made is renamed with it
	 * (`folderRenamed`); a folder the person chose keeps its name, and `folderNote` says why when
	 * a Namzu folder could not move. An empty name clears the choice.
	 */
	renameProject?(
		projectId: string,
		name: string,
	): Promise<ProjectView & { folderRenamed?: true; folderNote?: string }>
	/** Saves the Edit project dialog: the project's name. Its folders are not touched. */
	saveProject?(projectId: string, input: SaveProjectInput): Promise<SaveProjectResult>
	/**
	 * Asks for the folder a missing project moved to, in the native picker, and keeps the
	 * project's conversations with it. Resolves null when the picker is cancelled.
	 */
	locateProject?(projectId: string): Promise<ProjectView | null>
	/** Adds a just-removed folder back (`token` came from the removal); a risky or broad one still asks. */
	restoreProject?(token: string): Promise<ProjectView>
	openChat?(): Promise<ProjectView>
	/**
	 * Opens the conversation of a scheduled task's run. A task made in a conversation that has no
	 * project works in that conversation's own folder; this opens that folder as a chat, not as a
	 * project. `folder` is the task's folder when the caller has it; only a folder a task of the
	 * schedule really works in is opened.
	 */
	openScheduledRun?(sessionId: string, folder?: string): Promise<ScheduledRunOpening>
	/**
	 * Creates a project from the new-project form. Without a folder, the project keeps its files in
	 * Namzu's own files area for it; with one from `pickProjectFolder`, that folder is used as it
	 * is. A folder that needs the person's say first comes back pending, as from a pick.
	 */
	createProject?(input: NewProjectInput): Promise<ProjectView>
	/** The folder a new project is made in when none is chosen, as the form shows it. */
	newProjectLocation?(): Promise<string>
	/**
	 * Opens the folder picker for the new-project form, or takes one dropped on it (`dropped` is
	 * the path the preload read). The answer is the only kind of folder `createProject` accepts.
	 */
	pickProjectFolder?(dropped?: File): Promise<ProjectFolderChoice | null>
	/** Adds a pending picked folder after the in-app trust dialog; `token` came from the pick. */
	trustFolder?(token: string): Promise<ProjectView>
	/** What a pending folder holds that would start by itself (`token` is the pick's `trustCheck`); runs while the dialog is open. */
	checkFolder?(token: string): Promise<FolderCheckView>
	/** The person closed the trust dialog: stops the check and forgets the folder. */
	cancelFolderCheck?(token: string): Promise<void>
	reconnectProject(projectId: string): Promise<ProjectView>
	restartProject(projectId: string): Promise<ProjectView>
	/**
	 * Archive every conversation of the project (Pal conversations stay). A working one is stopped
	 * first only when `stopRunning` is true; otherwise it stays and is counted as skipped.
	 */
	archiveProjectChats?(
		projectId: string,
		options: ArchiveProjectChatsOptions,
	): Promise<ArchiveProjectChatsResult>
	/** The folders pinned to the top of the project list. */
	projectPins?(): Promise<string[]>
	/** Pin or unpin a project; answers with the pinned folders afterwards. */
	setProjectPinned?(projectId: string, pinned: boolean): Promise<string[]>
	trustProject(projectId: string, token?: string): Promise<ProjectView>
	conversations(projectId: string): Promise<ConversationView[]>
	/**
	 * Whether the project has conversations older than the ones listed. With `load`, the next
	 * listing includes the next hundred of them.
	 */
	olderConversations?(projectId: string, load?: boolean): Promise<boolean>
	/**
	 * With `worktree`, the conversation works in one of its own; when it cannot be made, no
	 * conversation is. Wherever a call takes a project id for its files, Git or terminals, such a
	 * conversation is named by `conversationFilesId(sessionId)` instead.
	 */
	newConversation(
		projectId: string,
		/** `background`: the conversation joins the window behind the one in front. */
		options?: { worktree?: WorktreeRequest; background?: true },
	): Promise<ConversationView>
	/** The project's Overview conversation, made on first use; one per project. */
	openOverview?(projectId: string): Promise<ConversationView>
	harnesses?(projectId: string, sessionId?: string): Promise<HarnessView>
	selectHarness?(sessionId: string, engine: HarnessView['selected']): Promise<HarnessView>
	openConversation(
		projectId: string,
		sessionId: string,
	): Promise<{
		messages: ChatMessage[]
		partial: boolean
		thread?: import('./projection.js').ThreadState
	}>
	/**
	 * What can be drawn of a conversation before `openConversation` answers: what the engine of a
	 * start told of the one on screen, or the newest turns of a long one that is being opened. Null
	 * where nothing is told. `openConversation` is asked all the same, and what it answers takes the
	 * place of this.
	 */
	firstRead?(
		projectId: string,
		sessionId: string,
	): Promise<{
		messages: ChatMessage[]
		partial: boolean
		thread?: import('./projection.js').ThreadState
	} | null>
	/** A press began on this conversation, or on this project for its chat: its log is read meanwhile. */
	readAhead?(projectId: string, sessionId?: string): Promise<void>
	/** Reads a scheduled run's conversation again after the scheduler wrote to it; null when unchanged here. */
	rereadScheduledConversation?(
		projectId: string,
		sessionId: string,
		waiting: boolean,
	): Promise<{
		messages: ChatMessage[]
		partial: boolean
		thread?: import('./projection.js').ThreadState
	} | null>
	/** Refresh tasks/retry state after history is visible, before admitting actions. */
	readyConversation?(projectId: string, sessionId: string): Promise<void>
	/** Durable title for a Namzu conversation; an empty title restores the automatic one. */
	renameConversation?(sessionId: string, title: string): Promise<ConversationView>
	/** A name to offer while the rename field is empty; null where there is none. */
	suggestConversationTitle?(sessionId: string): Promise<string | null>
	/** Desktop-local pin; pinned conversations lead their project list and Recents. */
	setConversationPinned?(sessionId: string, pinned: boolean): Promise<ConversationView>
	/** Copies a Namzu conversation's history into a new conversation in the same project. */
	askSideChat?(sessionId: string, request: SideChatRequest): Promise<string | null>
	cancelSideChat?(sessionId: string, requestId: string): Promise<void>
	/** The conversation's goal, and whether it can have one. */
	readGoal?(sessionId: string): Promise<GoalState>
	/** One of the person's goal commands, by the rules of the terminal's "/goal". */
	changeGoal?(
		sessionId: string,
		action: GoalAction,
		text?: string,
		/** For a conversation nothing was sent in yet: the worktree to make before the goal. */
		worktree?: WorktreeRequest,
	): Promise<GoalAnswer>
	/** "Not now" to resuming the goal of a conversation just opened. */
	dismissGoalResume?(sessionId: string): Promise<void>
	forkConversation?(sessionId: string, before?: ForkPrompt): Promise<ForkedConversation>
	/**
	 * Moves conversations that are not running to another project's folder (the chat workspace is
	 * "No project"). A conversation that cannot move stays where it was and is named in `failed`.
	 */
	moveConversations?(ids: string[], projectId: string): Promise<MoveConversationsResult>
	/** The conversation as Markdown, bounded to 4 MiB UTF-8. */
	conversationMarkdown?(sessionId: string): Promise<{ markdown: string; truncated: boolean }>
	/** Branch and last commit subject, or null when not a repository, untrusted or unavailable. */
	projectGit?(projectId: string): Promise<ProjectGitView | null>
	/**
	 * What each provider in use says about its account, read again. The host asks a vendor at most once
	 * a minute; null where the engine cannot say. Account data: never stored or logged.
	 */
	refreshLimits?(projectId: string, force?: boolean): Promise<LimitsNotification | null>
	/**
	 * What the conversations on this machine cost over the last `days` days, by day and by the chosen
	 * grouping; an estimate at list prices. Null where the engine cannot say. Reads only.
	 */
	usageReport?(projectId: string, days: number, groupBy: UsageGroupBy): Promise<UsageReport | null>
	/**
	 * The folder's changed files, the conversation's own told apart; null when this engine or folder
	 * cannot commit.
	 */
	commitPreview?(
		sessionId: string,
		paths: string[],
		folder?: string,
	): Promise<CommitPreviewView | null>
	/** Commits the confirmed files of one conversation. Never pushes; a refusal carries git's own words. */
	commit?(
		sessionId: string,
		request: CommitRequestView,
		folder?: string,
	): Promise<CommitOutcomeView>
	/**
	 * Pushes the conversation's branch to where the window showed it goes; never forced, hooks never
	 * skipped. A refusal carries git's own words.
	 */
	pushBranch?(sessionId: string, target: PushTargetView, folder?: string): Promise<PushOutcomeView>
	/** Where a pull request of the conversation's branch would go; null when this engine cannot say. */
	pullRequestPreview?(sessionId: string): Promise<PrPreviewView | null>
	/** Pushes what is left and opens the pull request; a refusal carries git's or gh's own words. */
	createPullRequest?(sessionId: string, request: PrRequestView): Promise<PrOutcomeView>
	/** The project's tool servers and where each stands; null where the engine cannot say. */
	startMcpSignIn?(
		projectId: string,
		name: string,
	): Promise<Pick<SignInStart, 'attemptId' | 'expiresAt'>>
	mcpSignInStatus?(attemptId: string): Promise<SignInStatus>
	cancelMcpSignIn?(attemptId: string): Promise<SignInStatus>
	mcpServerAction?(
		projectId: string,
		name: string,
		action: 'test' | 'logout',
	): Promise<McpServersView | null>
	mcpServers?(projectId: string): Promise<McpServersView | null>
	/** One connector's tools; asking starts the server to list them. */
	connectorTools?(projectId: string, name: string): Promise<ConnectorToolsView>
	setConnectorToolChoice?(
		projectId: string,
		name: string,
		effect: ConnectorToolEffect,
		tools: ConnectorToolChoice[],
	): Promise<void>
	setConnectorSkills?(projectId: string, name: string, on: boolean): Promise<void>
	/**
	 * What runs by itself in the project's folder (or, with no project, in the person's own settings);
	 * null where the engine cannot say.
	 */
	hooksView?(projectId?: string): Promise<HooksView | null>
	/** Approve (`run`) or turn off one hook or tool server of a project's own files. */
	hooksAnswer?(
		projectId: string,
		answer: 'run' | 'off',
		entry: { key: string; fingerprint: string },
	): Promise<void>
	/** Scheduled jobs with state and last run; null where the engine cannot say. Read only. */
	scheduleJobs?(): Promise<ScheduleJobsView | null>
	/** One scheduled job by id. */
	scheduleJob?(id: string): Promise<ScheduleJobAnswer | null>
	/** A job's recent runs and changes, newest first; `limit` is 1 to 200. */
	scheduleHistory?(id: string, limit?: number): Promise<ScheduleHistoryAnswer | null>
	/** Whether a schedule service is installed and its daemon alive; read from files, starts nothing. */
	scheduleService?(): Promise<ScheduleServiceAnswer | null>
	/** Pause, resume, run now or delete one job; the engine answers whether it was done. Null where the engine cannot. */
	scheduleAction?(action: ScheduleActionName, id: string): Promise<ScheduleActionAnswer | null>
	/** Turns the optional schedule service on or off; null where the engine predates the switch. */
	scheduleServiceSet?(enabled: boolean, repair?: boolean): Promise<ScheduleActionAnswer | null>
	/** The "Set up manually" form: creates one task waiting for confirmation; null where the engine predates it. */
	scheduleCreate?(request: ScheduleCreateRequest): Promise<ScheduleCreateAnswer | null>
	/** What a held or unconfirmed task will run, word for word, with a token to confirm it; null where the engine cannot. */
	scheduleConfirmReview?(id: string): Promise<ScheduleConfirmReviewAnswer | null>
	/** Confirms the task the review described; the engine refuses when it changed since. */
	scheduleConfirm?(id: string, token: string): Promise<ScheduleActionAnswer | null>
	/** What a waiting scheduled run asks; null where the engine cannot take answers. */
	scheduleAsk?(id: string): Promise<ScheduleAskAnswer | null>
	/** The results scheduled tasks posted to a conversation; null where the engine cannot say. */
	scheduleResults?(sessionId: string): Promise<ScheduleResultsAnswer | null>
	/** The person's answer to it; `token` names what they were shown. */
	scheduleAnswer?(
		id: string,
		token: string,
		answer: ScheduleAnswerKind,
		feedback?: string,
		/** With `approve`: the `later.token` of what was shown, to allow it in later runs too. */
		later?: string,
	): Promise<ScheduleActionAnswer | null>
	/** Takes back one rule a task allows without asking; null where the engine cannot. */
	scheduleForget?(id: string, key: string): Promise<ScheduleActionAnswer | null>
	/** What changing a task would confirm; writes nothing. Null where the engine cannot change one. */
	scheduleEditReview?(
		id: string,
		source: ScheduleEditSource,
	): Promise<ScheduleEditReviewAnswer | null>
	/** Saves exactly the reviewed change and confirms the task. */
	scheduleEditSave?(
		id: string,
		source: ScheduleEditSource,
		token: string,
		at: string,
	): Promise<ScheduleActionAnswer | null>
	/** The person's answer to "also run tasks while Namzu is closed?"; yes installs the service. */
	scheduleBackgroundAnswer?(run: boolean): Promise<ScheduleActionAnswer | null>
	/** Discards a suggested or waiting change. */
	scheduleEditDrop?(id: string, source: ScheduleEditSource): Promise<ScheduleActionAnswer | null>
	/**
	 * One call of the engine's `namzu/extensions/*` group, for the Extensions page. Only the methods in
	 * `EXTENSION_BRIDGE_METHODS` go through; a refusal the person can read comes back as `{ error }`.
	 * Absent or answering null where the engine does not offer extensions.
	 */
	extensionsCall?(method: string, params?: Record<string, unknown>): Promise<unknown>
	/**
	 * Show an extension's page in the rectangle the renderer measured, or move it. The main process loads the
	 * page from the extension's own origin in its own view; the renderer never loads it. Absent where the
	 * engine offers no pages.
	 */
	extensionPageShow?(
		extensionId: string,
		pageId: string,
		bounds: PageBounds,
	): Promise<{ ok: boolean; reason?: string }>
	extensionPageBounds?(extensionId: string, pageId: string, bounds: PageBounds): Promise<void>
	extensionPageClose?(extensionId: string, pageId: string): Promise<void>
	/** The tokens the pages may use, measured from the app's own page; sent again on every theme change. */
	extensionPageTheme?(theme: { dark: boolean; tokens: Record<string, string> }): Promise<void>
	/** Opens the file dialog for a `.nzx` package and adds the chosen file; null when cancelled or unsupported. */
	extensionsAddFromFile?(locale?: string, opened?: boolean): Promise<unknown>
	/** True while the system has handed the app a `.nzx` (a double-click) that the page has not taken yet. */
	extensionsHasOpenedFile?(): Promise<boolean>
	/** Quits and starts the app again, for a change that takes effect at the next start. */
	restartApp?(): Promise<void>
	/** Approves the project's waiting tool servers, as listed; returns the list afterwards. */
	approveMcpServers?(
		projectId: string,
		servers: { name: string; fingerprint: string }[],
	): Promise<McpServersView | null>
	/** Conversations whose text matches, from every ready project, with a short excerpt each. */
	searchConversations?(query: string): Promise<ConversationSearchHit[]>
	/** The project's branch and its pull request through `gh`; null when there is neither to show. */
	projectPr?(projectId: string): Promise<ProjectBranchView | null>
	/** The failing checks and review comments of the branch's pull request, read when asked. */
	projectPrReview?(projectId: string): Promise<PrReviewView>
	/** Does what the person just pressed on the pull request; a refusal is an answer with its reason. */
	projectPrAction?(projectId: string, request: PrActionRequest): Promise<PrActionResult>
	/** What is watched on this pull request for this conversation. */
	prWatch?(sessionId: string, number: number): Promise<PrWatchView>
	/** Turns watching on or off for this conversation, by the person's own switch. */
	setPrWatch?(sessionId: string, change: PrWatchChange): Promise<PrWatchView>
	/** What a review of the target sends; a refusal is an answer with its reason. */
	projectReview?(projectId: string, target: ReviewTargetView): Promise<ReviewReplyView>
	/** The local branches; null where the folder is not a repository. */
	projectBranches?(projectId: string): Promise<ProjectBranchesView | null>
	/** Whether a new conversation can be given a worktree; null where it cannot. */
	projectWorktreeBase?(projectId: string): Promise<WorktreeBaseView | null>
	/** Switch to a branch, or create one and switch; a refusal is an answer with git's reason. */
	projectSwitchBranch?(
		projectId: string,
		request: BranchSwitchRequestView,
	): Promise<BranchSwitchOutcomeView>
	/** Remove a conversation from active lists; its durable journal remains readable. */
	removeConversation?(
		sessionId: string,
		/** `stop`: the person asked to stop the running reply first. */
		options?: { stop?: boolean },
		/** `restoreId`, where the archive is kept under another id than the one removed. */
	): Promise<{ sessionId: string; removed: true; archived: boolean; restoreId?: string }>
	/** `lookAgain` has the engine look at the computer's services anew before it answers. */
	providers(projectId: string, sessionId?: string, lookAgain?: boolean): Promise<ProviderView>
	modelMemory?(): Promise<ModelMemory>
	setModelMemory?(
		kind: 'favourites' | 'hidden',
		model: RememberedModel,
		enabled: boolean,
	): Promise<ModelMemory>
	models(projectId: string, provider: string, sessionId?: string): Promise<ModelCatalogueView>
	modelSettings(
		projectId: string,
		provider: string,
		model: string,
		sessionId?: string,
	): Promise<ComposerModelSettings>
	plugins(projectId: string, sessionId?: string): Promise<PluginInventoryView>
	setPluginEnabled(sessionId: string, name: string, enabled: boolean): Promise<PluginInventoryView>
	selectProvider(sessionId: string, provider: string, model?: string): Promise<void>
	/** Make Auto (per-task model routing) what the conversation runs on; picking a model ends it. */
	selectAuto?(sessionId: string): Promise<void>
	pickAttachments(ownerId: string): Promise<AttachmentInput[]>
	addAttachments(ownerId: string, files: AttachmentInput[]): Promise<AttachmentView[]>
	attachments(ownerId: string): Promise<AttachmentView[]>
	/** Whether a tab this window is closing holds anything unsent; `gone` when the window no longer has it. */
	unsentOfTab?(tabId: string): Promise<'gone' | 'empty' | 'unsent'>
	removeAttachment(ownerId: string, id: string): Promise<void>
	/**
	 * Puts a marked copy in a draft picture's place, keeping its order and name. All or nothing:
	 * a refusal leaves the picture as it was.
	 */
	replaceAttachment?(
		ownerId: string,
		id: string,
		file: AttachmentInput,
		notes?: string,
	): Promise<AttachmentView[]>
	/** `toOwner` is a conversation, or the box of a pane that has none yet. */
	/** Given `words`, the text moves with the files: the destination keeps it, the source is emptied. */
	moveAttachments(
		fromOwner: string,
		toOwner: string,
		words?: string,
		/** The files that go; all of the box's when absent. */
		only?: string[],
	): Promise<AttachmentView[]>
	send(sessionId: string, prompt: string, options?: DesktopSendOptions): Promise<void>
	/** Text-only current-turn input when supported; otherwise uses the normal next-turn queue. */
	sendCurrent?(
		sessionId: string,
		prompt: string,
		options?: DesktopSendOptions,
	): Promise<'accepted' | 'queued'>
	retryLastTurn?(id: string): Promise<void>
	retryTurn?(
		sessionId: string,
		turnId: string,
		checkpointId: string,
		options?: Omit<DesktopSendOptions, 'attachmentIds'>,
	): Promise<void>
	/**
	 * Close a turn a tool paused for the person (Stop on the card). Its message and what the tool
	 * found stay in the conversation; nothing goes back to the composer. Absent when the runtime cannot.
	 */
	stopHandoff?(sessionId: string): Promise<void>
	/**
	 * Close a paused turn without repeating it and put its message back in the composer, not sent.
	 * Absent when the runtime cannot.
	 */
	continueWithoutReply?(sessionId: string): Promise<{ text: string; attachments: AttachmentView[] }>
	/** Put the last message back in this conversation's composer without closing anything. */
	/**
	 * Reads the last message back to change it and send it again. Its words and files go into the
	 * message box, or stay out of it when it is edited `inPlace`.
	 */
	reopenLastMessage?(
		sessionId: string,
		messageId: string,
		options?: { inPlace?: boolean },
	): Promise<ReopenedMessage>
	/** Sends new words in place of the last message, with its files; the message box is not read. */
	editLastMessage?(
		sessionId: string,
		messageId: string,
		prompt: string,
		options?: DesktopSendOptions,
	): Promise<void>
	/** Stops a reply; one that has shown nothing gives its message back to the box. */
	takeBackMessage?(sessionId: string): Promise<TakeBackResult>
	/** Per-reply file undo; absent when the CLI keeps no file history. State arrives as `undo-status` events. */
	undoStatus?(sessionId: string, turnIds?: string[]): Promise<void>
	readToolImage?(sessionId: string, toolCallId: string, index: number): Promise<string>
	/**
	 * A picture the person sent, read again from the conversation: a small copy by default, the
	 * whole picture with `full`. Rejects when the engine no longer holds it.
	 */
	readAttachmentImage?(
		sessionId: string,
		messageId: string,
		index: number,
		full?: boolean,
	): Promise<string>
	toolOutputSupported?(sessionId: string): Promise<boolean>
	toolOutput?(
		sessionId: string,
		turnId: string,
		toolCallId: string,
		byteOffset?: number,
	): Promise<SavedToolOutput>
	turnRestoreSupport?(
		sessionId: string,
	): Promise<{ redo: boolean; rewind: boolean; replace?: boolean; inPlace?: boolean }>
	/** Puts a message's words and files in the box, to be rewound to when it is sent. */
	prepareRewind?(sessionId: string, before: ForkPrompt): Promise<PreparedRewind>
	/** Undoes or redoes a rewind; the conversation arrives read again as a `history-replaced`. */
	switchRewind?(sessionId: string, rewind: { rewindId: string; restoresSeq: number }): Promise<void>
	/**
	 * Which of these dropped files the draft's conversation can already reach, in their order.
	 * A file another app handed over without a path answers `other`.
	 */
	locateFiles?(owner: string, files: File[]): Promise<LocatedFile[]>
	/** Attaches a copy of a file the draft names by its path. */
	attachFileCopy?(owner: string, path: string): Promise<AttachmentView[]>
	/** The person's own commands and skills for a project's conversation; empty where they cannot run. */
	listCommands?(projectId: string, sessionId?: string): Promise<DesktopCommands>
	/** The agents, skills, plugins and earlier conversations `@` can name; empty where it cannot. */
	listMentions?(projectId: string, sessionId?: string): Promise<DesktopMentions>
	compactConversation?(sessionId: string, instructions?: string): Promise<DesktopCompaction>
	rewindCode?(
		sessionId: string,
		before: ForkPrompt,
	): Promise<{
		changed: number
		kept: number
		uncovered: boolean
	}>
	undoPreview?(
		sessionId: string,
		turnId: string,
		options?: { alsoUndoLater?: boolean; redo?: boolean },
	): Promise<DesktopUndoPreview>
	undoTurn?(
		sessionId: string,
		turnId: string,
		planToken: string,
		options?: DesktopUndoOptions,
	): Promise<DesktopUndoResult>
	draft(sessionId: string): Promise<string>
	saveDraft(sessionId: string, draft: string): Promise<void>
	draftSettings(ownerId: string): Promise<DraftSettings>
	saveDraftSettings(ownerId: string, value: DraftSettings): Promise<DraftSaveAnswer>
	cancel(sessionId: string): Promise<void>
	takeQueued(sessionId: string, itemId?: string): Promise<string | null>
	/**
	 * Takes back a message sent into the running reply that the model has not read: its words go
	 * back to the box and the reply goes on. Absent in an older shell.
	 */
	withdrawLiveInput?(sessionId: string, inputId: string): Promise<LiveWithdrawResult>
	removeQueued(sessionId: string, itemId: string): Promise<void>
	/** Puts a waiting message before `beforeId`, or last with `null`. Absent in an older shell. */
	moveQueued?(sessionId: string, itemId: string, beforeId: string | null): Promise<void>
	/** Run a waiting message now: stop the reply and start it in its place. Absent in an older shell. */
	sendNow?(sessionId: string, itemId?: string): Promise<void>
	/** Release the parked messages: they run in order. Absent in an older shell. */
	resumeQueued?(sessionId: string): Promise<void>
	/**
	 * Move the command the running reply waits on to the background, then hand that reply the named
	 * waiting message, unless a Stop came in between. Absent in an older shell.
	 */
	runInBackground?(sessionId: string, itemId?: string): Promise<void>
	/**
	 * Runs the person's own command in the conversation's folder and answers with its record; no
	 * reply starts. `runId` names the run for `stopShellCommand`. `worktree` is what the window's
	 * switch asks for a conversation with none: it is made before the command runs.
	 */
	runShellCommand?(
		sessionId: string,
		command: string,
		runId: string,
		worktree?: WorktreeRequest,
	): Promise<{ record: string; interrupted: boolean }>
	stopShellCommand?(sessionId: string, runId: string): Promise<void>
	/** What waits to replace a message no longer does: its edit was cancelled. Absent in an older shell. */
	dropReplacement?(sessionId: string, messageId: string): Promise<void>
	/** Change the text of a waiting message in place. It cannot change one that has gone out. */
	/** `command` is set when the name a waiting command starts with is still the person's own. */
	updateQueued?(sessionId: string, itemId: string, prompt: string, command?: boolean): Promise<void>
	/** A waiting message is open in an editor, or no longer is: meanwhile it does not start by itself. */
	holdQueued?(sessionId: string, itemId: string, held: boolean, unsaved?: boolean): Promise<void>
	respondPermission(
		sessionId: string,
		requestId: string,
		response: PermissionResponse,
	): Promise<void>
	/**
	 * "For this project" on a card: gives the project the folder main offered for that request and
	 * answers the request with one yes. Absent in an older shell.
	 */
	allowPermissionFolder?(
		sessionId: string,
		requestId: string,
	): Promise<import('./project-usage-protocol.js').ProjectAccessView>
	/** Answer a question the agent put to the person, or decline it. Absent in an older shell. */
	answerQuestion?(sessionId: string, requestId: string, response: QuestionResponse): Promise<void>
	/** The password boxes a conversation waits on, for a window that loaded after they were asked. */
	secretPrompts?(sessionId: string): Promise<SecretPromptView[]>
	/** Hands a command's password to the program waiting for it; null declines. */
	answerSecret?(sessionId: string, requestId: string, answer: string | null): Promise<void>
	/** Take an application back from the conversation: the next action in it asks again. Absent in an older shell. */
	revokeComputerApp?(sessionId: string, app: string): Promise<ComputerAppsView>
	/** The applications allowed for every conversation. Absent in an older shell. */
	computerAllowedApps?(): Promise<ComputerAllowedApp[]>
	/** Take one of them back; returns the list that is left. */
	removeComputerAllowedApp?(app: string): Promise<ComputerAllowedApp[]>
	/** The sites "Always allow" was chosen for on a site question. */
	browserAllowedSites?(): Promise<string[]>
	removeBrowserAllowedSite?(origin: string): Promise<string[]>
	/** Take one allowance back, named by its key: the next such call asks again. Absent in an older shell. */
	removeConversationAllow?(sessionId: string, key: string): Promise<void>
	jobs(sessionId: string): Promise<JobView[]>
	/** Metadata for already observed ordinary work; never admission or a job-output read. */
	backgroundWorkStatuses?(): Promise<Record<string, BackgroundWorkStatus>>
	/** Refresh the existing planning projection without starting a turn. */
	refreshTasks?(sessionId: string): Promise<void>
	/**
	 * Where the conversation's context window goes. Null when the engine has not counted yet or
	 * cannot say. Absent in an older shell.
	 */
	contextUsage?(sessionId: string, detail?: 'summary' | 'full'): Promise<ContextReport | null>
	/**
	 * Keeps the size `model` of `provider` is summarised at (tokens, or `auto`) and returns the new
	 * report; null when the conversation changed meanwhile. Rejects when the pick could not be kept.
	 * Absent in an older shell.
	 */
	setAutoCompact?(
		sessionId: string,
		provider: string,
		model: string,
		value: 'auto' | number,
	): Promise<ContextReport | null>
	/** The last 64 KB of the job's output; `size` is what the engine holds, so a large output is read less often. */
	/** `asleep`: the engine sleeps and nothing was read from it yet, so there is nothing to say. */
	listAgents?(sessionId: string): Promise<{ live: LiveAgentActivity[]; asleep?: true }>
	agentSupport?(sessionId: string): Promise<boolean>
	readAgent?(
		sessionId: string,
		childSessionId: string,
		cursor?: number,
	): Promise<AgentTranscriptPage>
	stopAgent?(sessionId: string, childSessionId: string): Promise<{ stopped: boolean }>
	/**
	 * Pauses or resumes one thread of a project's Overview. Absent until the engine can pause one: the
	 * Threads tab offers Pause and Resume only for a row that carries a `paused` state and a window that has this.
	 */
	setThreadPaused?(
		sessionId: string,
		childSessionId: string,
		paused: boolean,
	): Promise<{ paused: boolean }>
	/** When each thread of a project was last looked at, and which were resolved. */
	threadMarks?(projectId: string): Promise<ThreadMarks>
	markThread?(projectId: string, name: string, change: ThreadMarkChange): Promise<ThreadMarks>
	/** Whether the engine takes a message the person writes to one of its agents. */
	agentMessageSupport?(sessionId: string): Promise<boolean>
	/** The person writes to an agent: queued into a running one, or a finished one starts again. */
	sendAgent?(
		sessionId: string,
		childSessionId: string,
		message: string,
	): Promise<{ accepted: boolean; kind: 'queued' | 'started' }>
	readJob(
		sessionId: string,
		jobId: string,
	): Promise<{ output: string; truncated?: boolean; size?: number }>
	stopJob(sessionId: string, jobId: string): Promise<void>
	/** Skips one agent of a running run. */
	skipWorkflowAgent?(sessionId: string, runId: string, index: number): Promise<{ skipped: boolean }>
	/** App updates. Absent in a preview that has no updater. */
	updateState?(): Promise<UpdateState>
	updateInfo?(): Promise<UpdateInfo>
	/** Fetch an update that was only offered because automatic download is off. */
	downloadUpdate?(): Promise<void>
	checkForUpdate?(): Promise<void>
	/** A check the person chose from a menu; its answer is shown in a dialog of the system's own. */
	checkForUpdateByHand?(): Promise<void>
	/** Restart now. A blocked install waits for the next idle moment until `cancelUpdateInstall`. */
	installUpdate?(options?: UpdateInstallOptions): Promise<UpdateInstallResult>
	cancelUpdateInstall?(): Promise<void>
	reportUiBusy?(busy: UpdateUiBusy): Promise<void>
	onUpdateState?(listener: (state: UpdateState) => void): () => void
	/** The engine the app runs and keeps current: what runs, where it came from, how the check stands. */
	engineDelivery?(): Promise<EngineDeliveryView>
	/** "Use this app's own engine": the next project open starts the engine inside the installer. */
	useOwnEngine?(): Promise<EngineDeliveryView>
	/** "Use it now": restart the engine on the installed build; `confirmed` when a reply is under way. */
	switchEngineNow?(options?: { confirmed?: boolean }): Promise<EngineSwitchAnswer>
	onEngineDelivery?(listener: (view: EngineDeliveryView) => void): () => void
	/** The two external engines and a standalone Namzu CLI: versions and the update action. */
	engineUpdates?(): Promise<EngineUpdatesState>
	checkEngineUpdates?(): Promise<void>
	/** The Python the app carries for documents: whether it really runs. `recheck` runs the check again now. */
	documentRuntimeStatus?(request?: DocumentRuntimeRequest): Promise<DocumentRuntimeStatus>
	/** The other programs the app carries (Node, Git, the command shell, the computer use driver): ready, or not working with the reason. */
	bundledProgramsStatus?(): Promise<BundledProgramsStatus>
	/** Runs the update in a visible terminal tab in the given pane; only ever for a click. */
	updateEngine?(request: EngineUpdateRequest): Promise<EngineUpdateResult>
	/** Installs a program that is not on this computer, in the background, with no terminal. */
	installEngine?(request: EngineInstallRequest): Promise<EngineUpdateResult>
	/** Versions found since the person was last told, each returned once across all windows. */
	claimEngineUpdateAnnouncements?(): Promise<EngineUpdateAnnouncement[]>
	onEngineUpdates?(listener: (state: EngineUpdatesState) => void): () => void
	onEngineUpdateNotice?(listener: (notice: EngineUpdateNotice) => void): () => void
	/** Terminal tabs. Absent in a preview with no host to run them. */
	terminals?(): Promise<TerminalTabView[]>
	terminalAvailability?(projectId: string): Promise<TerminalAvailability>
	/** The shells a plain terminal tab can open on this machine, for the setting. */
	/** What the system says about the rows it applies (start at sign-in, tray, metered connection). */
	osState?(): Promise<import('./os-state.js').OsState>
	/** Export your data: what a date range would hold. Reads names and sizes only. */
	exportPreview?(
		range: import('./export-protocol.js').ExportRange,
	): Promise<import('./export-protocol.js').ExportPreview>
	/**
	 * Asks where to save in a native dialog, then writes the zip. Nothing is written before a place
	 * is chosen; a cancel leaves nothing behind. Progress arrives through `onExportProgress`.
	 */
	exportRun?(
		range: import('./export-protocol.js').ExportRange,
	): Promise<import('./export-protocol.js').ExportOutcome>
	/** Stops the export under way; it answers `cancelled` and leaves no file. */
	exportCancel?(): Promise<void>
	/** Shows a file this app just wrote in the file manager. Any other path is refused. */
	exportShow?(path: string): Promise<void>
	onExportProgress?(
		listener: (progress: import('./export-protocol.js').ExportProgress) => void,
	): () => void
	/** Opens one tool server's log in the system's default app. The window names the server, never a path. */
	revealToolServerLog?(name: string): Promise<void>
	/** Shows the settings file that holds the tool servers in the file manager, creating it first when it is missing. */
	revealToolServerConfig?(): Promise<void>
	/** How much space Namzu uses on this computer, by part. */
	storageUsage?(): Promise<import('./storage-protocol.js').StorageReport>
	/** Empties one part that is safe to clear (logs, caches) and answers the new sizes. */
	clearStorage?(
		id: import('./storage-protocol.js').StoragePartId,
	): Promise<import('./storage-protocol.js').StorageReport>
	/** Project settings, Usage: what a project's conversations used, from the figures turns report when they end. */
	projectUsage?(projectId: string): Promise<import('./project-usage-protocol.js').ProjectUsageView>
	/** Project settings, Environment: the computer switch and the folders listed for a project. */
	projectAccess?(
		projectId: string,
	): Promise<import('./project-usage-protocol.js').ProjectAccessView>
	setProjectComputer?(
		projectId: string,
		on: boolean,
	): Promise<import('./project-usage-protocol.js').ProjectAccessView>
	/**
	 * "Give access to a folder", step one: opens the folder dialog in main and names the folder the
	 * person picked, once it is checked; null when cancelled. Nothing is given yet.
	 */
	chooseProjectFolder?(projectId: string): Promise<{ path: string } | null>
	/** Step two: the person confirmed the consent for exactly the folder step one named. */
	grantProjectFolder?(
		projectId: string,
		path: string,
	): Promise<import('./project-usage-protocol.js').ProjectAccessView>
	/** Approves a folder that was switched off, so Namzu may use it without asking again. */
	allowProjectFolder?(
		projectId: string,
		path: string,
	): Promise<import('./project-usage-protocol.js').ProjectAccessView>
	/** Marks the folder new conversations work in: its path, or `natural` for the project's own choice. */
	setProjectStart?(
		projectId: string,
		value: string,
	): Promise<import('./project-usage-protocol.js').ProjectAccessView>
	removeProjectFolder?(
		projectId: string,
		path: string,
	): Promise<import('./project-usage-protocol.js').ProjectAccessView>
	/** Project settings, Advanced: whether a project is paused; pausing stops its engine. */
	projectPaused?(projectId: string): Promise<import('./project-usage-protocol.js').ProjectPauseView>
	/** How many threads of a project are working or waiting to go on. */
	projectThreadWork?(projectId: string): Promise<{ working: number }>
	pauseProject?(projectId: string): Promise<import('./project-usage-protocol.js').ProjectPauseView>
	resumeProject?(projectId: string): Promise<import('./project-usage-protocol.js').ProjectPauseView>
	/** The folders the engine trusts: the list that decides trust. */
	trustedFolders?(): Promise<import('./storage-protocol.js').TrustedFoldersView>
	/** Takes one folder off that list (and forgets Desktop's fingerprint of it); it asks again next time. */
	removeTrustedFolder?(path: string): Promise<import('./storage-protocol.js').TrustedFoldersView>
	/** Starts an empty list in place of one that cannot be read; the old one is kept in backups/. */
	startNewTrustedFolders?(): Promise<import('./storage-protocol.js').TrustedFoldersView>
	/**
	 * What global shortcuts left for a window: Quick Entry lines and a voice request. Each is handed out
	 * once. `computerUse` takes only the Computer Use shortcut and leaves the rest waiting.
	 */
	takePendingEntries?(only?: 'computerUse'): Promise<{
		/** A bare line, or one that brought files or names where it goes. */
		quickEntries: (string | QuickEntryItem)[]
		voice: boolean
		computerUse?: true
		/** Menu and tray rows the person chose, oldest first. */
		commands?: MenuCommand[]
		/** A conversation a tray or Dock menu, or a notification, asked to see while there was no window. */
		conversation?: string
		/** The scheduled task a notification was about: shown where it has no conversation to open. */
		task?: string
		/** The folder that task's run worked in, where the notification knew it. */
		folder?: string
		/** The place in Settings another window asked for while there was none to tell. */
		settings?: { section?: SettingsSection; focusId?: string }
		/** Quick Entry messages a window that closed still had. */
		unsent?: HeldQuickEntry[]
	}>
	/** Says what this window still has of Quick Entry, so that closing it loses none of it. */
	holdQuickEntries?(entries: HeldQuickEntry[]): Promise<void>
	/** Whether Back and Forward have somewhere to go, for their menu rows. */
	setHistoryState?(back: boolean, forward: boolean): Promise<void>
	setTabMenuState?(state: TabMenuState): Promise<void>
	/** This pane of a start has brought back its conversation, or has shown why it cannot. */
	paneRestored?(groupId: string): Promise<void>
	/** Where a new conversation from here would be, for Quick Entry to show: a project, or none. */
	setQuickEntryDestination?(projectId: string | null): Promise<void>
	/**
	 * Scheduled-run notices sent while the window was still opening; each is handed out once, and only for
	 * a minute. With `handled`, the key of one a pane got as it happened, that one is taken off the list
	 * and nothing is handed out.
	 */
	takeScheduledRunNotices?(
		handled?: string,
	): Promise<Extract<DesktopEvent, { kind: 'scheduled-run-notice' }>[]>
	terminalShells?(): Promise<TerminalShellChoice[]>
	/** Start a terminal in a project and open it as a tab in the given pane. */
	openTerminal?(request: TerminalOpenRequest): Promise<TerminalOpenResult>
	attachTerminal?(
		tabId: string,
		viewerId: string,
		options?: TerminalAttachOptions,
	): Promise<TerminalAttachView>
	detachTerminal?(tabId: string, viewerId: string): Promise<void>
	/** The person has this terminal in front, so it is the one Namzu reads when asked about theirs. */
	showTerminal?(tabId: string): Promise<void>
	writeTerminal?(tabId: string, viewerId: string, data: string): Promise<void>
	resizeTerminal?(tabId: string, viewerId: string, cols: number, rows: number): Promise<void>
	/** End the terminal's whole process tree, forget it and close its tab. */
	closeTerminal?(tabId: string): Promise<void>
	/** Output and endings of the terminals this window has open. */
	onTerminalEvent?(listener: (event: TerminalEvent) => void): () => void
	onEvent(listener: (event: DesktopEvent) => void): () => void
}

export interface DesktopDiagnosticsView {
	path: string
	previousPath: string
	available: boolean
	notice?: string
}
declare global {
	interface Window {
		namzu: DesktopApi
	}
}

export interface AgentTranscriptPage {
	messages: ChatMessage[]
	work?: import('./history-work.js').HistoryWorkSnapshot
	running: boolean
	nextCursor?: number
	/** What the agent was asked to do: its first message, on the first page only. */
	task?: string
	/**
	 * A thread's task alone: the part of its first message the project chat wrote, without Namzu's
	 * framing and team notes. Absent for any other agent.
	 */
	threadTask?: string
	/** What the person wrote to a closed thread to carry it on; shown under the task. */
	threadWords?: string
	title?: string
	model?: string
	status?: string
	startedAt?: number
	/** A continued agent: when its present run began and how long the earlier runs worked. */
	runStartedAt?: number
	activeBeforeMs?: number
	completedAt?: number
	stoppedBy?: 'user' | 'parent'
	stats?: { toolCalls: number; tokens: number; durationMs: number }
	/** A saved record: nothing is attached to it, so nobody can write to it. */
	replayed?: boolean
	/** The Git worktrees a thread was given and what it changed in them, oldest first. */
	copies?: AgentCopy[]
}

/** One Git worktree a thread worked in. Read only: nothing in the app merges or removes it. */
export interface AgentCopy {
	branch: string
	path: string
	folderGone?: boolean
	branchGone?: boolean
	files: {
		path: string
		change: 'added' | 'changed' | 'deleted'
		/** Not in a commit yet, so a merge of the branch leaves it out. */
		uncommitted?: boolean
	}[]
	/** Further changed files that are not listed. */
	more?: number
	/** Commits the branch has that it did not start with. */
	commits?: number
	/** Those commits are already in the project folder's branch. */
	merged?: boolean
	/** Git could not be read, so the list may be incomplete. */
	unread?: boolean
}

/** What a row says while its agent's request cannot leave this computer: the engine's own words. */
export const WAITING_FOR_NETWORK = 'Waiting for the network'

export interface LiveAgentActivity {
	sessionId?: string
	toolUseId?: string
	status: string
	running: boolean
	activity?: string
	/** The name of the tool it started last. */
	latestTool?: string
	/** It is running and its request cannot leave this computer. */
	waiting?: 'connection'
	title?: string
	model?: string
	tokens?: number
	toolCalls?: number
	startedAt?: number
	completedAt?: number
	stoppedBy?: 'user' | 'parent'
	/**
	 * What a project's Overview adds to a thread row. Every field is optional: an engine that does
	 * not send one leaves the row without it, and the Threads tab shows what it has.
	 */
	/** The row is a thread of the project, not another helper the conversation started. */
	thread?: boolean
	/** What the thread tools call it: how the card of the call that started it finds this row. */
	threadName?: string
	/** A thread the person's message would reach now; absent with an engine that does not say. */
	takesMessages?: boolean
	/** The thread asked the person something and waits; `ask` says what. */
	needsYou?: boolean
	ask?: string
	/** The thread is paused by the person; it can be resumed. */
	paused?: boolean
	/** Its turn paused on a failure, and why. Its work is kept and it has not finished. */
	pausedCause?: string
	/** The thread stopped on the provider's limit and continues by itself at `resumesAt` (ms since the epoch), when that is known. */
	waitingForLimit?: boolean
	resumesAt?: number
	/** The thread was cut off before it finished (Namzu closed); it is not done and Resume carries it on. */
	interrupted?: boolean
	/** The thread has no conversation to open yet (it waits to start, or it is from before the engine restarted). */
	unopened?: boolean
	/** The folder copy or branch the thread works in, and the files it said it would change. */
	worktree?: string
	/** The branch of the thread's own copy, while that copy is there. */
	branch?: string
	paths?: string[]
	/** Effort the thread runs with. */
	effort?: string
}

export interface SavedToolOutput {
	text: string
	totalBytes: number
	nextByteOffset: number | null
	completeness: 'full' | 'partial' | 'expired'
}
