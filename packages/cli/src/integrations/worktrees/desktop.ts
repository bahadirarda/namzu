/**
 * The words the Desktop app and the engine must agree on for a move into a worktree that the model
 * asked for. The engine says the reply that asked has ended; the app makes the move it already
 * makes for the person, then starts the turn that goes on there by sending the prompt below. The
 * engine writes that turn's message itself, so the person's request is not sent a second time.
 */

/** Named at `initialize` by an app that makes such a move. Without it the tool is not offered. */
export const WORKTREE_MOVE_CAPABILITY = 'namzu/worktree-move'

export const WORKTREE_REQUESTED_NOTIFICATION = 'namzu/conversations/worktree-requested'

export const WORKTREE_WAKE_PREFIX = '\u0001worktree-moved'

/** What the model reads as that turn's message; the note about the move goes beside it. */
export const WORKTREE_WAKE_TEXT =
	'The conversation is in its worktree now. This is not a new request: carry on here with what the person asked.'
