import type { ReviewMode } from '../../runtime/query/review-policy.js'
import type { SerializableHostCommand } from '../command/index.js'
import type {
	AssistantTextPart,
	DocumentAttachment,
	ImageAttachment,
	MessageNotice,
} from '../message/index.js'
import type { ReasoningEffort } from '../provider/chat.js'
import type { ProviderErrorKind } from '../provider/error.js'
import type { ProviderErrorCode } from '../provider/errors.js'
import type { HostedSearchSource } from '../provider/stream.js'
import type { MessageStopReason } from '../session/stop-reason.js'
import type { TaskStatus } from '../task/index.js'
import type { ToolCallView, ToolFacts } from '../tool/presentation.js'

/**
 * The wire shapes an editor or an orchestrator sees.
 *
 * Declared here rather than inferred from the server's own returns, because
 * these cross a process boundary: a shape that only exists as a function's
 * inferred return type is a contract nobody can read, and the reader is
 * frequently writing the client in another language.
 *
 * Everything here is JSON. No `Date`, no `Map`, no branded id reaching the
 * wire as anything but a string — a peer cannot construct a branded id and
 * should not have to.
 */

/** What the client says it can do. */
export interface AcpClientCapabilities {
	/**
	 * Capability names the client supports.
	 *
	 * An array of strings rather than a booleans object, so a client can
	 * declare a capability this agent has not heard of without the field
	 * being dropped by a parser that only knew the old shape.
	 */
	readonly capabilities?: readonly string[]
}

export interface AcpInitializeParams extends AcpClientCapabilities {
	/** The revision the client speaks. */
	readonly protocolVersion?: number
	/** Free-form, for logs. Never used to vary behaviour. */
	readonly clientInfo?: { readonly name?: string; readonly version?: string }
}

/**
 * What a host says about the engine it runs, in `initialize`. A reader that
 * does not know this object ignores it.
 */
export interface AcpKernelFacts {
	/** The engine's own version (this package's). */
	readonly engine: string
	/** The data epoch of the on-disk formats this engine writes. */
	readonly dataEpoch: number
	/** The version of the application that hosts the engine, when that application says one. */
	readonly commandLine?: string
	/** The contract number an installed client application checks, when the host was started for one. */
	readonly desktopContract?: number
}

/** The two facts a host application adds to `AcpKernelFacts`; the engine states the rest itself. */
export type AcpHostKernelFacts = Pick<AcpKernelFacts, 'commandLine' | 'desktopContract'>

export interface AcpInitializeResult {
	/** The engine and data facts a client may use to decide whether this host is safe for it. */
	readonly kernel?: AcpKernelFacts
	/** True only when the host gateway opts into inline user attachment delivery. */
	readonly promptAttachments?: boolean
	/** True only when this host applies captured effort and review settings per prompt. */
	readonly promptOptions?: boolean
	/** True only when this host sets `pasted` ranges of a prompt apart from the person's own words. */
	readonly promptPasted?: boolean
	/** True only when this host runs the command a prompt's `command` line names. */
	readonly promptCommands?: boolean
	/** True when this host cannot read the client's own files, so a path alone would not reach it. */
	readonly noHostFiles?: boolean
	/** A prompt may carry `replaces`, the last message it takes the place of. */
	readonly promptReplaces?: boolean
	/**
	 * The review modes beyond the original five (`prompt`, `plan`,
	 * `accept-edits`, `auto`, `strict`) that this host applies per prompt:
	 * `bypass` and `classify`, when it supports them. Absent: it accepts only
	 * the original five, and refuses the others before a turn starts.
	 */
	readonly promptPermissionModes?: readonly ('bypass' | 'classify')[]
	/** Optional, explicitly installed Namzu host methods; core ACP peers can ignore them. */
	readonly extensions?: readonly string[]
	readonly protocolVersion: number
	readonly agentInfo: { readonly name: string; readonly version: string }
	/**
	 * The commands a client may offer its operator.
	 *
	 * Comes from `HostCommandRegistry.describe()`, never hand-written here.
	 * A front end that authored its own list would be a second definition of
	 * the command surface, and the one that drifted would be the one an
	 * operator was looking at.
	 */
	readonly commands: readonly SerializableHostCommand[]
	/** Which capabilities this agent needs the client to have. */
	readonly requiredClientCapabilities: readonly string[]
	/**
	 * Capabilities that change what this agent can do without being required.
	 *
	 * Kept apart from `required` because demanding a filesystem of a peer that
	 * is not an editor would refuse a session that is perfectly able to run.
	 */
	readonly optionalClientCapabilities: readonly string[]
}

export interface AcpSessionNewParams {
	/** Where the agent works. Absent means the process's own directory. */
	readonly cwd?: string
}

export interface AcpSessionNewResult {
	readonly sessionId: string
}

export interface AcpSessionLoadParams {
	/** The session to resume. Answered with the SAME id, never a new one. */
	readonly sessionId: string
	readonly cwd?: string
}

/**
 * The file change a pending `edit` or `write` call would make, computed by the
 * agent with the tool's own apply code against the file as it is now.
 *
 * Optional on the wire: an older client ignores it, and an agent that cannot
 * establish it (a binary or oversized file, a path outside the turn's roots, a
 * call the tool would refuse) simply omits it.
 */
export interface AcpFileChangePreview {
	/** The absolute path the tool resolves the call's `path` to. */
	readonly path: string
	/** The current body, or `null` when the call would create the file. */
	readonly before: string | null
	/** The body after the call. */
	readonly after: string
	/** True when `before` and `after` were cut to a bounded size. */
	readonly truncated?: boolean
}

/** One changed line of a `sed -i` preview: the line as it is now (`remove`) and as it would be (`add`). */
export interface AcpSedEditRow {
	readonly kind: 'remove' | 'add'
	/** The line number in the file, counted from 1. */
	readonly line: number
	/** The line's text, cut at a bounded length. */
	readonly text: string
}

/**
 * What a `bash` call that is exactly one `sed -i` of plain substitutions would
 * change, worked out from the files as they are now without running `sed`.
 *
 * Preview only: the command runs as written and is asked as before. Absent for
 * every other call and whenever the command or a file is not fully understood
 * (a glob, a pipe, an address, a pattern the translation cannot make exact, a
 * binary or oversized file).
 */
export interface AcpSedEditPreview {
	readonly files: readonly {
		/** The file as the command names it. */
		readonly path: string
		/** How many lines differ. */
		readonly changedLines: number
		/** The first changed lines, a remove row then an add row each. */
		readonly rows: readonly AcpSedEditRow[]
		/** Changed lines beyond those in `rows`. */
		readonly moreLines?: number
	}[]
	/** The suffix of the copy the command keeps (`-i.bak`), when it keeps one. */
	readonly backupSuffix?: string
}

/** The teammate a permission request is about. */
export interface AcpPermissionTeammate {
	readonly name: string
	readonly team: string
	/** What the person sees the member called, when that differs from its name. */
	readonly title?: string
	/** The member's own conversation id, so a client can open it from the question. */
	readonly sessionId?: string
	/**
	 * The question is not tied to a reply: it stays open when the reply ends or is stopped, until it
	 * is answered or taken back (`$/cancel_request`), and an `approve_all` answer covers this member
	 * only. Absent when the question belongs to a prompt, and from an older agent.
	 */
	readonly detached?: true
}

/** What the agent asks the client before running a tool batch. */
export interface AcpRequestPermissionParams {
	readonly sessionId: string
	/**
	 * Present when the ask is a teammate's: its name and team. A client names the member in the
	 * question ("<name> wants to run ..."). Absent on the session's own calls and from an older agent.
	 */
	readonly teammate?: AcpPermissionTeammate
	/**
	 * True when the question belongs to no reply: the person asked for the call themselves outside
	 * a prompt. A client keeps it on screen while no reply runs, and past the end of one. Absent on
	 * every call of a reply and from an older agent.
	 */
	readonly outsideTurn?: true
	readonly toolCalls: readonly {
		readonly id: string
		readonly name: string
		readonly input: unknown
		readonly isDestructive: boolean
		/** For `edit` and `write` calls, when the agent could compute it. */
		readonly preview?: AcpFileChangePreview
		/** For a `bash` call that is one `sed -i` of plain substitutions, when the agent could compute it. */
		readonly sedEdit?: AcpSedEditPreview
		/**
		 * True on a call the agent asks about every time, whatever the person
		 * said before. An `approve_all` given to a request holding one approves
		 * that request only. Absent on an ordinary call and from an older agent.
		 */
		readonly alwaysAsk?: true
		/**
		 * True on a call whose question only a person can answer, because the agent
		 * cannot see what the command will run (a script it writes and runs, built
		 * or decoded text). A card says so plainly. Absent on other calls and from
		 * an older agent.
		 */
		readonly personOnly?: true
		/**
		 * For a `computer_use` call, when the agent could tell: the application it
		 * works on, and why it should be put to a person even where that application
		 * was allowed (it closes, deletes, sends or submits). Absent on other calls
		 * and from an older agent.
		 */
		readonly computer?: {
			readonly app?: string
			readonly consequence?: string
			/** Browsers this call acts in that the engine will put its own question about. */
			readonly browserAsk?: readonly string[]
		}
	}[]
}

/**
 * The client's answer.
 *
 * `approve_all` is a distinct outcome rather than `approve` plus a flag,
 * because the two mean different things to the human who chose one and a
 * boolean beside an enum invites a client to send `approve` with the flag on.
 */
export interface AcpRequestPermissionResult {
	readonly outcome: 'approve' | 'approve_all' | 'reject'
	/**
	 * With `approve`, on a request that would first show the screen: the yes was for this request
	 * only and is no consent to later screen captures. See `ToolReviewAnswer.screenOnce`.
	 */
	readonly screenOnce?: true
	/** Why, for a rejection. Reaches the MODEL, so it is worth writing. */
	readonly feedback?: string
	/**
	 * For a rejection: set by a client that is reporting a person's No, so
	 * the session record can say the call was declined by them rather than
	 * refused by policy. `note` is what they said, without any wrapper the
	 * client put around it in `feedback`, which is for the model. A bare
	 * `reject` without this is recorded as it always was.
	 */
	readonly declined?: { readonly note?: string }
}

export interface AcpFsReadParams {
	readonly sessionId: string
	readonly path: string
}

export interface AcpFsReadResult {
	readonly content: string
}

export interface AcpFsWriteParams {
	readonly sessionId: string
	readonly path: string
	readonly content: string
}

export interface AcpPromptOptions {
	/** An accelerated inference tier for this message when confirmed by the host. */
	readonly speed?: 'fast' | 'ultrafast'
	readonly effort?: ReasoningEffort
	readonly permissionMode?: ReviewMode
	/** The standing orchestration mode for this turn onward; the host decides whether it may run. */
	readonly hypermode?: boolean
}
export interface AcpSessionPromptParams {
	readonly sessionId: string
	/** The operator's message, already plain text. */
	readonly prompt: string
	/** Inline user-owned bytes; store references are not admitted across this boundary. */
	readonly attachments?: readonly (ImageAttachment | DocumentAttachment)[]
	readonly options?: AcpPromptOptions
	/**
	 * Which stretches of `prompt` the person pasted: `[start, end)` in UTF-16
	 * units, in order, not overlapping. The host sets them apart from the
	 * person's own words in the model request. Sent only to a host that
	 * advertises `promptPasted`; a prompt that is plain text omits it.
	 */
	readonly pasted?: readonly AcpPastedRange[]
	/**
	 * The host wrote this prompt from news it watches. It is kept with the message, so a view of the
	 * saved conversation can draw the news and not the words. A host that does not read it keeps the
	 * message as an ordinary one.
	 */
	readonly notice?: MessageNotice
	/**
	 * The line the person sent to run one of their own commands, `/name arguments`;
	 * `prompt` starts with it. Sent only to a host that advertises `promptCommands`,
	 * and only for a line the person submitted themselves: without it a prompt that
	 * starts with `/` is an ordinary message.
	 */
	readonly command?: string
	/**
	 * This prompt replaces the person's last message: the conversation from that
	 * message on is left out before the turn starts, and stays in the log. Sent
	 * only to a host that advertises `promptReplaces`.
	 */
	readonly replaces?: AcpPromptReplaces
}

/** The message a prompt replaces; see `ReplacedUserMessage`. */
export interface AcpPromptReplaces {
	readonly ordinal: number
	readonly messageId?: string
	readonly content: string
	/** The person rewound to before this message; it need not be the last one. */
	readonly rewind?: boolean
}

/** One pasted stretch of a prompt. */
export interface AcpPastedRange {
	readonly start: number
	readonly end: number
}

/** Why a prompt stopped, in the peer's vocabulary. */
export type AcpStopReason = 'end_turn' | 'cancelled' | 'refused' | 'error' | 'max_turns'

export interface AcpSessionPromptResult {
	readonly stopReason: AcpStopReason
	/** Exact runtime reason, when available; a cancelled preparation also names cancellation. */
	readonly reason?: string
	/** The prompt was stopped before its turn started: the conversation never recorded it. */
	readonly notSent?: true
	/**
	 * Why the reply ended with a failure, for a client's log. Present when the
	 * turn failed, when a failure paused it, or when its stop reason counts as
	 * an error; `reason` says which.
	 */
	readonly stopDetail?: AcpStopDetail
}

/** A failure's classification: code words and numbers only, never free text. */
export interface AcpStopDetail {
	/**
	 * A lower-case code word: the provider failure (`network`, `timeout`,
	 * `rate_limit`, `auth`, `server_error`, …), the runtime's own error code, or
	 * the stop reason. `unknown` when the runtime had no classification.
	 */
	readonly code: string
	/** The HTTP status the provider answered with. */
	readonly status?: number
	/** Retries announced while this request was answered, automatic resumes included. */
	readonly retries: number
}

export interface AcpSessionCancelParams {
	readonly sessionId: string
	/**
	 * End the reply but not what it was running: a command in the foreground
	 * moves to a background job. For making way for a waiting message; a Stop
	 * leaves it out. A host that does not know the field stops the command.
	 */
	readonly keepCommands?: boolean
}

/**
 * One streamed update.
 *
 * A discriminated union on `kind`, and closed: an open one would let this
 * bridge emit an update shape no client can render, which fails silently at
 * the far end — the same reason `ToolCallView` is closed.
 */
export type AcpSessionUpdate =
	/** A fragment of the assistant's answer. */
	| {
			readonly kind: 'agent_message_chunk'
			readonly text: string
			readonly messageId?: string
			readonly turnId?: string
			readonly iteration?: number
			/** Public provider phase only; absent means the provider did not name one. */
			readonly phase?: AssistantTextPart['phase']
			readonly textPart?: Omit<AssistantTextPart, 'text'>
	  }
	/** A completed message; content selects the provider's explicit final-answer parts. */
	| {
			readonly kind: 'agent_message'
			readonly status: 'completed'
			readonly messageId?: string
			readonly turnId?: string
			readonly iteration?: number
			readonly content?: string
			readonly textParts?: readonly AssistantTextPart[]
			/** Sources the answer rests on, as the provider reported them. */
			readonly citations?: readonly import('../message/index.js').Citation[]
			readonly stopReason: MessageStopReason
	  }
	/** A fragment of the assistant's reasoning, when the model emits any. */
	| {
			readonly kind: 'agent_thought_chunk'
			readonly text: string
			readonly messageId?: string
			readonly turnId?: string
			readonly iteration?: number
			readonly blockId?: string
	  }
	/** Reasoning boundaries also represent redacted blocks, without exposing their payload. */
	| {
			readonly kind: 'agent_thought'
			readonly status: 'pending' | 'completed'
			readonly messageId?: string
			readonly turnId?: string
			readonly iteration?: number
			readonly blockId?: string
	  }
	/**
	 * A tool call, rendered by the TOOL rather than by this bridge.
	 *
	 * `view` is a `ToolCallView` verbatim. This module never compares a tool
	 * name: the moment a front end writes `name === 'edit'`, a tool it has
	 * not heard of can never be shown properly, which is the defect
	 * `createToolPresenter` exists to have fixed once.
	 */
	| {
			readonly kind: 'tool_call'
			readonly attachments?: readonly import('../../tools/tool-images.js').ToolImageReference[]
			readonly childSessionId?: string
			readonly childStatus?: import('../agent/task.js').AgentTaskState
			readonly toolCallId: string
			readonly title: string
			readonly status: 'pending' | 'completed' | 'failed'
			/**
			 * What the call asked of a connected server's tool, on its first, pending update. Bounded
			 * in size, with what the logs hide as secrets hidden. Absent for every other tool, and
			 * from an older engine.
			 */
			readonly input?: Readonly<Record<string, unknown>>
			/**
			 * The whole content a `write` call asked to put in its file, on its first, pending update.
			 * Absent for every other tool, for content too long to carry whole, and from an older
			 * engine.
			 */
			readonly written?: string
			/**
			 * Where the sources of a finished hosted web search are. Absent when the provider does not
			 * say, for every other call, and from an older engine.
			 */
			readonly sources?: readonly HostedSearchSource[]
			/**
			 * The call did not run: a pre-tool hook skipped it, or it came after a question in the
			 * same reply. `status` is still `completed`, and nothing the call would have done happened.
			 */
			readonly skipped?: true
			readonly view: ToolCallView
			/**
			 * What a finished call did, as typed fields (`ToolResult.facts`): the
			 * exit code and streams of a command, the path of a read. A host builds
			 * the person's view from these and not from the text in `view`.
			 */
			readonly facts?: ToolFacts
			/** Runtime-measured execution duration, present on completed calls when known. */
			readonly durationMs?: number
			/** Live progress for this call; preserve its prior presentation while updating. */
			readonly progress?: {
				readonly message: string
				readonly fraction?: number
				readonly output?: import('../tool/index.js').ToolOutputWindow
			}
	  }
	/**
	 * A model call failed transiently and will be tried again after `delayMs`.
	 * Lets a client say "waiting, retrying in N seconds" instead of a silent spinner.
	 * Carries no provider body, header or credential.
	 */
	| {
			readonly kind: 'provider_retry'
			/** 1-based attempt that just failed. */
			readonly attempt: number
			readonly maxRetries: number
			readonly delayMs: number
			/** The HTTP status of the failed attempt, when there was one. */
			readonly status?: number
			/** The provider asked for this delay itself (for example `Retry-After`). */
			readonly serverDirected: boolean
			/** The turn had paused and the host is resuming it, so a reply it had begun was cut. */
			readonly resumed?: true
			/**
			 * The request never left this computer and is waiting for a connection; this try is
			 * not one of the `maxRetries`.
			 */
			readonly waiting?: 'connection'
			readonly turnId?: string
	  }
	/**
	 * Auto mode's check began or finished judging the call `toolCallId`, so a client can say what
	 * the turn is waiting on. The call's own update says what was decided.
	 */
	| {
			readonly kind: 'auto_review'
			readonly toolCallId: string
			/** The command or path being judged; absent when the call has neither. */
			readonly subject?: string
			readonly status: 'started' | 'finished'
			readonly turnId?: string
	  }
	/**
	 * A hook that runs when a reply ends began (`running: true`) or finished. The fact
	 * only: the hook's command, name and output are not carried. Every hook of the event
	 * is told when it begins and again when it ends.
	 */
	| {
			readonly kind: 'stop_hook'
			readonly running: boolean
			readonly turnId?: string
	  }
	/**
	 * Pictures were left out of one model request only to fit its size. `text` is a plain
	 * sentence naming which and why; the conversation still holds them.
	 */
	| {
			readonly kind: 'media_omitted'
			readonly text: string
			readonly turnId?: string
	  }
	/** The turn is over. Carries the same reason the prompt result will. */
	| {
			readonly kind: 'turn_ended'
			/** Only a computer handler can attest its own result, including failures. */
			readonly panelReport?: 'app' | 'window'
			/** The app handler verified that the requested app is frontmost. */
			readonly panelAppFrontmost?: true
			/** Bounded display name accompanying this turn's verified foreground receipt. */
			readonly panelAppName?: string
			/** A live control's observed effect. Absent for unverified actions and app launches. */
			readonly panelEffect?: 'selected' | 'opened'
			/** Explicit live on-to-off transition, never inferred from an absent check mark. */
			readonly panelToggleOff?: true
			/** A local unsent edit verified in the same focused field. */
			readonly panelDraftInserted?: true
			readonly stopReason: AcpStopReason
			readonly error?: string
			/** Why the model provider stopped the turn, when it said so in a form that can be read. */
			readonly failure?: AcpTurnFailure
			readonly turnId?: string
			/** The settled answer's actual message identity, when the runtime recorded one. */
			readonly messageId?: string
			/** Exact runtime reason; for example, paused remains distinct from cancelled. */
			readonly reason?: string
			/** Authoritative settled answer. An empty string deliberately clears rejected output. */
			readonly result?: string
	  }

/**
 * The typed cause of a turn that a model provider stopped, so a client words it from facts instead
 * of reading the sentence. Holds no provider text and no credential.
 */
export interface AcpTurnFailure {
	/** The runtime's classification, such as a spent allowance or a refused sign-in. */
	readonly code?: ProviderErrorCode
	/** The driver's own classification, where it says more than the code (credit, moderation). */
	readonly kind?: ProviderErrorKind
	readonly providerId?: string
	readonly status?: number
	/** Whether the same request could succeed if sent again. */
	readonly retryable: boolean
	/** How long after the failure the provider said to come back. */
	readonly retryAfterMs?: number
	/** Part of the reply had arrived when the connection was lost. */
	readonly cutOff?: true
}

export interface AcpSessionUpdateNotification {
	readonly sessionId: string
	readonly update: AcpSessionUpdate
}

/** A full replacement row from the existing session planning-task store. */
export interface AcpTask {
	readonly taskId: string
	readonly subject: string
	readonly status: TaskStatus
	/** An explicit empty list clears prior dependencies. */
	readonly blockedBy: readonly string[]
	/** Absence clears any previously displayed owner. */
	readonly owner?: string
	/** What the task reads as while it is being worked on, such as "Running the tests". */
	readonly activeForm?: string
}

/** Optional Namzu planning notification; distinct from delegated worker state. */
export interface AcpTaskUpdate {
	readonly sessionId: string
	readonly task: AcpTask
	readonly deleted?: true
}
