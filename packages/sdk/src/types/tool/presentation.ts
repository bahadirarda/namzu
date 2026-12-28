import type { HostedSearchSource } from '../provider/stream.js'
import type { ToolResult } from './index.js'

/**
 * How a tool call should be shown, decided by the tool.
 *
 * Presentation lived in one host as four free functions switching on a
 * lowercased tool NAME: `name === 'write'` and `name === 'edit'` got a
 * diff, everything else got a truncated string. So a tool the host had
 * never heard of — an MCP server's, a plugin's, a second host's — could
 * not get a diff no matter what it did, and every new host started from
 * the raw arguments and rebuilt the same switch.
 *
 * The tool knows what it is doing; the host knows how its surface renders.
 * These are the shapes hosts have agreed to render, closed
 * deliberately: an open union would let a tool ask for a rendering no host
 * has, which is a request that fails silently at the far end.
 */
export type ToolCallView =
	/** A line of text. What everything that is not a diff or a command gets. */
	| {
			readonly kind: 'generic'
			readonly label: string
			/** Render this complete authored label without adding the registry name. */
			readonly presentation?: 'activity'
			/** Successful observations may be grouped by hosts without discarding output. */
			readonly activity?: 'exploration'
			/** A successful result may add no information beyond the completed call row. */
			readonly visibility?: 'hidden'
			/**
			 * For a result: the person declined on the tool's own screen (a
			 * confirmation they cancelled). The call did not succeed, but
			 * nothing failed either, so a host draws it as neither: `label` says
			 * what did not happen ("Cancelled — nothing was saved").
			 */
			readonly outcome?: 'cancelled'
			/**
			 * For a result: a person answered No to this call at review, so it
			 * never ran. `label` names what it was about (the file, the command)
			 * and `note` is what the person said, in their own words and capped
			 * at 4,000 characters. Set only from the review answer, never read
			 * out of text; a refusal by policy does not carry it.
			 */
			readonly declined?: { readonly note?: string }
			/**
			 * For a call: what the call is about, as fields. A host headlines the
			 * row ("Read a.ts", "Searched for export") from these and never from
			 * the text of `label`.
			 */
			readonly facts?: ToolFacts
	  }
	/**
	 * A change to a document. `path` is optional because not every diff is
	 * a file — a tool patching a remote record has a before and an after
	 * and no path a host could open.
	 */
	| {
			readonly kind: 'diff'
			/** Optional operation summary, distinct from the file path. */
			readonly label?: string
			readonly path?: string
			readonly before: string
			readonly after: string
	  }
	/** A command and what it printed. */
	| {
			readonly kind: 'terminal'
			readonly command?: string
			readonly output: string
			readonly paneFallback?: { readonly reason: string }
	  }

/**
 * A bounded window onto a block of text: the first lines, the last lines, and
 * how much lay between. Small enough to travel in an event, and enough for a
 * host to show "head, tail, Show more" without holding the whole output.
 */
export interface ToolTextWindow {
	/** The first lines, or the whole text when it fit. */
	readonly head: string
	/** The last lines, present only when lines were left out between `head` and it. */
	readonly tail?: string
	/** Lines left out between `head` and `tail`. */
	readonly omittedLines?: number
	/** Lines in the whole text. */
	readonly totalLines: number
	/** Bytes in the whole text. */
	readonly totalBytes: number
}

/**
 * One hunk of a line diff: the changed lines with up to three unchanged lines
 * around them. Every row of `lines` is a space, `+` or `-` followed by the
 * line's text, without its newline. Line numbers start at 1.
 */
export interface ToolDiffHunk {
	readonly oldStart: number
	readonly oldLines: number
	readonly newStart: number
	readonly newLines: number
	readonly lines: readonly string[]
}

/**
 * The one notebook cell a change touched. `source` is what the cell holds now, or what it held when
 * it was deleted.
 */
export interface ToolNotebookCell {
	readonly change: 'replaced' | 'inserted' | 'deleted'
	readonly type: 'code' | 'markdown' | 'raw'
	readonly source: string
	/** Only the start of the source is carried. */
	readonly truncated?: true
}

/** Why a call did not do what it was asked, as a kind a host can phrase for a person. */
export type ToolFailureReason =
	| 'not_found'
	| 'permission_denied'
	| 'not_a_file'
	| 'already_exists'
	| 'blocked'
	| 'needs_administrator'
	| 'unknown_tool'
	| 'timed_out'
	| 'invalid_input'
	/** An edit or write on a file the conversation never read. */
	| 'not_read'
	/** An edit or write based on a copy that has since changed on disk. */
	| 'changed_on_disk'
	/** An edit whose text is not in the file. */
	| 'text_not_found'
	/** An edit whose text appears more than once. */
	| 'not_unique'
	/** The call's arguments did not fit the tool's input schema, so the tool never ran. */
	| 'invalid_arguments'

/** One finding of a review, as `ToolFacts` of kind `findings` carry it. */
export interface ReviewFindingFact {
	readonly file: string
	readonly line?: number
	readonly title: string
	readonly summary: string
	/** The input or state that gives the wrong result. */
	readonly failure?: string
	/** What a fix did with it; only when the finding is reported again after one. */
	readonly outcome?: 'fixed' | 'skipped' | 'no_change_needed'
}

/**
 * What a call was about and what came of it, as typed fields.
 *
 * `output` is written for the model and its wording is the model's interface.
 * A person is shown a different thing, and reading their screen out of the
 * model's prose is how "STDOUT:" and "1 replacement(s)" reached it. These are
 * the same facts the tool already knew, stated once, so a host never has to
 * read text to learn an exit code, a file name or whether a file was created.
 *
 * Every field but `kind` is optional: the same shape describes a call that is
 * still running (what it was asked) and one that finished (what it did).
 * Paths are as the tool resolved them; a host shortens them for display.
 */
export type ToolFacts =
	| {
			readonly kind: 'delegate'
			readonly description?: string
			readonly childSessionId?: string
			readonly childStatus?: import('../agent/task.js').AgentTaskState
			/** With `failed`: the child only paused, and what it did is kept. */
			readonly paused?: true
	  }
	| {
			readonly kind: 'command'
			/** The command line, on the call. */
			readonly command?: string
			/** What the model said the command is for, in its own words, on the call. */
			readonly description?: string
			readonly exitCode?: number
			/**
			 * A non-zero `exitCode` that is the command's answer and not a failure
			 * (`grep` found nothing, `diff` found a difference): a short plain
			 * sentence. A host draws the call as having succeeded.
			 */
			readonly exitNote?: string
			readonly timedOut?: boolean
			/** The signal that ended it, when one did. */
			readonly signal?: string
			readonly stdout?: ToolTextWindow
			readonly stderr?: ToolTextWindow
			/** The output was not text; nothing of it is in `stdout`/`stderr`. */
			readonly binary?: { readonly bytes: number }
			/** The command was handed to a background job instead of being waited on. */
			readonly background?: true
			/** The command was already running when it was handed over (a key, a message, an interrupt or its timeout). */
			readonly continued?: true
			/** The background job this call started or took over, so a host can show what it is doing now. */
			readonly jobId?: string
			/** The time limit, in milliseconds, whose end moved the command to the background. */
			readonly timeLimitMs?: number
			/** The shell the line is written for, when it is not the host's `bash`. */
			readonly shell?: 'powershell'
	  }
	| {
			readonly kind: 'read'
			readonly path: string
			/** The file is not text; the person is told so instead of being shown its bytes. */
			readonly binary?: boolean
			readonly bytes?: number
			readonly totalLines?: number
			readonly returnedLines?: number
			/** Only a window of the file was returned. */
			readonly partial?: boolean
			/** The lines were not repeated: an earlier read of the same lines still holds. */
			readonly unchanged?: boolean
	  }
	| {
			readonly kind: 'search'
			readonly sample?: readonly SearchMatch[]
			readonly pattern: string
			readonly path?: string
			readonly matches?: number
			readonly filesMatched?: number
			readonly filesSearched?: number
			readonly truncated?: boolean
			/** A page or result cap cut the list; more results exist. */
			readonly limited?: boolean
			/** The search stopped before every file was examined. */
			readonly incomplete?: boolean
	  }
	| {
			readonly kind: 'list'
			readonly sample?: readonly SearchMatch[]
			readonly pattern: string
			readonly path?: string
			readonly count?: number
			readonly truncated?: boolean
			/** A result cap cut the list; more files match. */
			readonly limited?: boolean
			/** The search stopped before every file was examined. */
			readonly incomplete?: boolean
	  }
	| {
			readonly kind: 'edit'
			readonly path?: string
			readonly replacements?: number
			/** Lines added and removed, counted from a real line diff of the whole file. */
			readonly added?: number
			readonly removed?: number
			/** The change as hunks with three lines of context. Capped; see `hunksTruncated`. */
			readonly hunks?: readonly ToolDiffHunk[]
			/** Some rows of the change are not in `hunks`; `added` and `removed` still cover all of it. */
			readonly hunksTruncated?: true
			/** Present when the change was one cell of a notebook. */
			readonly cell?: ToolNotebookCell
	  }
	| {
			readonly kind: 'write'
			readonly path: string
			/** `wrote` when the file's earlier state could not be established. */
			readonly operation: 'created' | 'updated' | 'unchanged' | 'wrote'
			readonly bytes?: number
			readonly added?: number
			readonly removed?: number
			/** The change as hunks; a created file is one hunk of added lines. Capped; see `hunksTruncated`. */
			readonly hunks?: readonly ToolDiffHunk[]
			readonly hunksTruncated?: true
	  }
	| {
			readonly kind: 'shared'
			/** Files handed to the person, as absolute paths. */
			readonly files: readonly {
				readonly path: string
				/** Where the path led when the call checked it, links followed; a host compares it again at use. */
				readonly real?: string
				readonly bytes?: number
			}[]
			/** One line saying what they are. */
			readonly caption?: string
			/** The one file is an image the agent made: the prompt it was made from. A host draws the picture itself. */
			readonly generatedImage?: { readonly prompt: string }
	  }
	| {
			/**
			 * What the person answered to an `ask_user_question` call, one entry per
			 * question, as they gave it. A host draws its block from these and never
			 * reads the person's words back out of the model's receipt.
			 */
			readonly kind: 'questions'
			/**
			 * `discussed`: the person set the questions aside to talk them over.
			 * `unanswered`: they were put to the person and closed without an answer (skipped,
			 * declined, or withdrawn). Only `answered` carries answers.
			 */
			readonly outcome: 'answered' | 'discussed' | 'unanswered'
			readonly questions: readonly {
				readonly question: string
				/** The short label a batch answer is keyed by. */
				readonly header?: string
				/** What a number answer is counted in, when the question named it. */
				readonly unit?: string
				/** The options offered, in order (what a talk-it-over lists). */
				readonly options?: readonly string[]
				/** The labels the person picked. */
				readonly picked?: readonly string[]
				/** What the person typed: their own words when nothing was picked, or a note beside the pick. */
				readonly freeText?: string
				readonly answered: boolean
			}[]
	  }
	| {
			/**
			 * What the person decided about a plan they were shown, kept so a host can show it again
			 * later. A record only: nothing may read a permission mode back from it.
			 */
			readonly kind: 'plan'
			/** `handed-over`: approved, to be carried out in a separate conversation. */
			readonly decision: 'approved' | 'kept-planning' | 'handed-over'
			/** The text they decided on, as it stood then, never the plan file as it is now. */
			readonly plan: string
			/** `plan` was too long to keep whole. */
			readonly clipped?: true
			/** SHA-256, in hex, of the whole text they decided on. */
			readonly revision: string
			/** The permission mode they picked with an approval. */
			readonly mode?: string
			/** Words they typed with the decision. */
			readonly feedback?: string
	  }
	| {
			readonly kind: 'failure'
			readonly reason: ToolFailureReason
			/** What it was about: a path, or the tool's name for `unknown_tool`. */
			readonly subject?: string
			/**
			 * Why a refused call did not run, as one plain line the kernel wrote
			 * (a policy rule, the command guard). Absent when no reason was
			 * recorded; a host shows nothing for it rather than a guess.
			 */
			readonly note?: string
			/**
			 * Who refused a call the engine did not run: a rule, mode or guard of the session's
			 * permissions, the auto mode's review, or a hook. Absent when the engine did not write
			 * the refusal, as for a person's own No.
			 */
			readonly refusedBy?: 'permissions' | 'auto_mode' | 'hook'
	  }
	| {
			/**
			 * A page a fetch really read. Absent where the answer is only a notice (an HTTP error, a
			 * redirect, a file that is not text), which the call also reports as a success.
			 */
			readonly kind: 'page'
			/** The address the text came from, after any redirect. */
			readonly url: string
	  }
	| {
			/** A note the call was asked to keep for later, as it was given; on failure, what was not kept. */
			readonly kind: 'memory'
			readonly note: string
			/** `note` is cut short. */
			readonly truncated?: true
			/** Why it was not kept, in the words of the call's answer. */
			readonly error?: string
	  }
	| {
			/**
			 * A thread of a project that this call started, so a host can draw it as what it is and
			 * find it again in its own list of threads.
			 */
			readonly kind: 'thread'
			/** What the thread tools and the host's thread list call it. */
			readonly name: string
			/** The words the person sees for it. */
			readonly title: string
	  }
	| {
			/**
			 * Threads a call offered to the person without starting any: a host draws each with a way
			 * to start it, and the press comes back as the person's own message.
			 */
			readonly kind: 'thread_suggestions'
			readonly items: readonly {
				readonly title: string
				/** A line about the work, when there is more to say than the title. */
				readonly summary?: string
			}[]
	  }
	| {
			/**
			 * What a review reported, one entry per finding, so a host can draw each at its file and
			 * line and keep it with a saved conversation.
			 */
			readonly kind: 'findings'
			readonly findings: readonly ReviewFindingFact[]
	  }
	/** A task noticed beside the one given, offered to the person; the host starts it. */
	| { kind: 'task_suggestion'; taskId: string; title: string; tldr: string; prompt: string }
	/** The model took such an offer back. */
	| { kind: 'task_withdrawn'; taskId: string }
	/** Where the sources of a search the call ran are, for a host that lists them as links. */
	| { kind: 'search_sources'; sources: readonly HostedSearchSource[] }
	/**
	 * What one call did to the task list, for a host to name it. `cleared` is a whole list written
	 * empty; `updated` is any other edit, and the only change a refused call reports.
	 */
	| {
			kind: 'task_change'
			change:
				| 'added'
				| 'started'
				| 'completed'
				| 'failed'
				| 'reset'
				| 'removed'
				| 'renamed'
				| 'updated'
				| 'cleared'
			/** The task it was done to; absent where the list holds none by the id asked for. */
			subject?: string
	  }
	| {
			/**
			 * Questions a call put to the person without waiting: a host keeps each one in view
			 * until it is answered or dismissed, and the answer comes back as the person's own
			 * message.
			 */
			readonly kind: 'async_questions'
			readonly questions: readonly {
				readonly title: string
				readonly options?: readonly string[]
			}[]
	  }

/** The same shapes, for what a call produced. */
export type ToolResultView = ToolCallView

/**
 * Optional presentation hooks on a tool definition.
 *
 * Both may return `undefined`, which means "no opinion" and is different
 * from returning a generic view: the first defers to the host's fallback,
 * the second asserts that a plain label is the right rendering.
 */
export interface ToolPresentation<TInput = unknown> {
	presentCall?(input: TInput): ToolCallView | undefined
	presentResult?(input: TInput, result: ToolResult): ToolResultView | undefined
}

/** A project-relative file and, for content matches, its location and preview. */
export interface SearchMatch {
	readonly path: string
	readonly line?: number
	readonly text?: string
}
