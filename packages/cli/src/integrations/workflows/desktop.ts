/**
 * What the desktop app tells the engine at `initialize` when it draws a workflow: the review
 * before a run starts, the run's card, its row among the background tasks and the line when it
 * ends. An engine that does not see this name never offers the `workflow` tool to that app, so
 * an older app is never handed a run it cannot show.
 */
export const WORKFLOW_CAPABILITY = 'namzu/workflows'

/**
 * Told to the app when a run ends (`{ sessionId, runId, name, status }`). The app starts a turn
 * for an idle conversation, so the model can report the result; for a busy one the news waits for
 * the next message and the engine says it again when the turn ends.
 */
export const WORKFLOW_ENDED_NOTIFICATION = 'namzu/workflows/ended'

/**
 * The text of the prompt the app sends to start that turn: this mark and a run id. The engine
 * writes the turn's message itself, from the run's end, and the app shows no message of the
 * person's for it. A prompt with this mark is only ever read for a run whose end is waiting to be
 * told; it grants nothing the end notice does not.
 */
export const WORKFLOW_WAKE_PREFIX = '\u0001workflow-ended:'

/**
 * Told to the app when a background command ends (or a monitor says something) while no turn is
 * reading, `{ sessionId, news? }`. The app starts a turn for an idle conversation so the model can
 * say which finished; a busy conversation is told with its next turn and the engine says this again
 * when the turn ends. `news` is set when a thread or agent is the reason, so the app can write the
 * line itself where it must not start a turn. Sent only to an app that offers the workflows
 * capability.
 */
export const WORK_ENDED_NOTIFICATION = 'namzu/work/ended'

/**
 * Told to the app when a conversation is opened whose background commands were cut off,
 * `{ sessionId, commands }`: the names, for the line the app writes in the chat. It starts no
 * turn; the model is told with the next message. Sent only to an app that offers the workflows
 * capability, and an app that does not know the method ignores it.
 */
export const JOBS_CUT_NOTIFICATION = 'namzu/jobs/cut'

/** What a thread or agent did: it ended well, it ended badly, or it wrote while still at work. */
export type WorkNewsEvent = 'finished' | 'failed' | 'note'

/**
 * The text of the prompt the app sends to start that turn. The engine writes the turn's message
 * itself, from the jobs' own end notices; the app shows no message of the person's for it. It is
 * read only while such a notice waits, and grants nothing the notice does not.
 */
export const WORK_WAKE_PREFIX = '\u0001work-ended'
