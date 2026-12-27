/**
 * The methods a host must list in its `initialize` answer for the app to use it at all. One list,
 * read by the connection that starts a host and by the check that runs a fetched engine before it
 * is kept, so the two can never disagree about what a usable engine is.
 */
export const REQUIRED_EXTENSIONS = [
	'namzu/project/status',
	'namzu/project/trust',
	'namzu/conversations/list',
	'namzu/conversations/history',
	'namzu/providers/status',
	'namzu/providers/select',
	'namzu/jobs/list',
	'namzu/jobs/read',
	'namzu/jobs/stop',
] as const

/**
 * What the app tells a host in `initialize`. One shape, sent by the connection that starts a host and
 * by the check that runs a fetched engine, and recorded in packages/cli/desktop-contract/inventory.json.
 */
export const DESKTOP_CLIENT_NAME = 'namzu-desktop'
export const DESKTOP_CLIENT_CAPABILITIES = ['permission', 'namzu/tasks'] as const

/**
 * Named at `initialize` only when the app can host the agent's browser in its Browser pane: the
 * setting leaves it there and a window or display exists. The engine then asks the app for a tab
 * (`namzu/browser/pane/*`); an app that does not name it is never asked, and the engine opens a
 * browser of its own.
 */
export const DESKTOP_BROWSER_PANE_CAPABILITY = 'namzu/browser-pane'
export const DESKTOP_BROWSER_PANE_NEW_TAB_CAPABILITY = 'namzu/browser-pane/new-tab'
export const DESKTOP_BROWSER_PANE_PERSON_TABS_CAPABILITY = 'namzu/browser-pane/person-tabs'

/**
 * Named at `initialize` by every app that can draw the schedule confirmation card (a job the model
 * proposed, with Cancel and Confirm). An engine that does not see it never gives the model the
 * `schedule` tool, so an older app is never asked to confirm a job it cannot show.
 */
export const DESKTOP_SCHEDULE_CARD_CAPABILITY = 'namzu/schedule-card'

/**
 * Named at `initialize` by every app that can draw a workflow: the review before a run starts, the
 * run's card, its row among the background tasks and the line when it ends. An engine that does not
 * see it never offers the model the `workflow` tool, so an older app is never handed a run it
 * cannot show.
 */
export const DESKTOP_WORKFLOWS_CAPABILITY = 'namzu/workflows'

/**
 * Named at `initialize` by every app that counts a project's working threads itself and takes their
 * results as they come, so a thread runs apart from the reply of the project chat. An engine that
 * does not see it holds that reply while threads work.
 */
export const DESKTOP_PROJECT_THREADS_CAPABILITY = 'namzu/project-threads'

/**
 * Named at `initialize` by every app that owns the Microsoft sign-in window, which reads the address
 * Microsoft's sign-in ends on. An engine that does not see it never offers the Microsoft 365 Copilot
 * sign-in, so an older app is never sent to a browser page it cannot finish.
 */
export const DESKTOP_MICROSOFT_SIGN_IN_CAPABILITY = 'namzu/microsoft-sign-in'

/**
 * Named at `initialize` by every app that shows a sign-in which returns from the browser by itself,
 * with the code as a second way. An engine that does not see it offers the code flows only.
 */
export const DESKTOP_BROWSER_SIGN_IN_CAPABILITY = 'namzu/browser-sign-in'

/**
 * Named at `initialize` by every app that can show a JPEG computer frame. An engine that does not
 * see it sends PNG frames only, so an older app is never handed a picture it cannot draw.
 */
export const DESKTOP_COMPUTER_FRAME_JPEG_CAPABILITY = 'namzu/computer-frame-jpeg'

/**
 * Named at `initialize` by every app that shows which tool servers a conversation is working
 * without. An engine that does not see it refuses the conversation instead, so an older app never
 * runs short of tools unseen.
 */
export const DESKTOP_TOOL_SERVERS_CAPABILITY = 'namzu/tool-servers'

/**
 * Named at `initialize` by every app that accounts for a message written during a retried reply:
 * one the reply never read waits to be sent. An engine that does not see it takes no message into a
 * retry, so an older app queues it instead of losing it.
 */
export const DESKTOP_RETRY_LIVE_INPUT_CAPABILITY = 'namzu/retry-live-input'

/**
 * Named at `initialize` by every app that can show the screen of a shell tab the person has open.
 * An engine that does not know it never asks, and one that does offers no way to read a terminal to
 * an app that did not name it.
 */
export const DESKTOP_SHELL_TAB_CAPABILITY = 'namzu/shell-tab'
/** The engine's request for that screen, with `sessionId` and at most a `tabId`. */
export const DESKTOP_SHELL_TAB_READ_METHOD = 'namzu/shell-tab/read'
/**
 * Named at `initialize` by an app that keeps a question which does not wait above the message box,
 * drawn from the call itself. An engine offers no such question to an app that did not name it.
 */
export const DESKTOP_QUESTION_ASIDE_CAPABILITY = 'namzu/question-aside'
/**
 * Named at `initialize` by an app that can offer a task the reply noticed and start it in a
 * conversation of its own. An engine gives the model no way to offer one to an app that did not.
 */
export const DESKTOP_TASK_SUGGESTION_CAPABILITY = 'namzu/task-suggestion'
/**
 * Named at `initialize` by an app that can act on its own conversation list and open a file, the
 * changes or a terminal when a reply asks. An engine gives the model no way to ask an app that did
 * not name it.
 */
export const DESKTOP_APP_ACTIONS_CAPABILITY = 'namzu/app-actions'
/**
 * Named at `initialize` by an app with a box that hides what is typed. An engine points a command's
 * password prompt at an app only when it named this; otherwise the command fails as before.
 */
export const DESKTOP_SECRET_PROMPT_CAPABILITY = 'namzu/secret-prompt'
export const DESKTOP_SECRET_ASK_METHOD = 'namzu/secret/ask'
export const DESKTOP_SECRET_CANCEL_METHOD = 'namzu/secret/cancel'
/** The engine's request, with `sessionId`, `action` and what the action needs. */
export const DESKTOP_APP_ACT_METHOD = 'namzu/app/act'

/**
 * Named at `initialize` by every app that moves a conversation into a worktree when the model asks
 * for it. An engine that does not see it never offers the tool, so no reply ends waiting for a move
 * nobody makes.
 */
export const DESKTOP_WORKTREE_MOVE_CAPABILITY = 'namzu/worktree-move'

export function desktopInitializeParams(clientVersion?: string, added: readonly string[] = []) {
	return {
		protocolVersion: 1,
		capabilities: [...DESKTOP_CLIENT_CAPABILITIES, ...added],
		clientInfo: {
			name: DESKTOP_CLIENT_NAME,
			...(clientVersion ? { version: clientVersion } : {}),
		},
	}
}
