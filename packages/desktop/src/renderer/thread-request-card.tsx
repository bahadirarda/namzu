/**
 * What a sidebar row's card holds while its conversation waits for the person: the title and, under
 * it, the request with its own buttons, answered without opening the conversation. The cards are the
 * conversation's own, so an answer from here is the same answer.
 */
import { conversationThreadGlyph } from '../shared/conversation-status.js'
import type { ThreadState } from '../shared/projection.js'
import type {
	ConversationView,
	PermissionResponse,
	PermissionView,
	ProjectView,
} from '../shared/protocol.js'
import type { QuestionResponse } from '../shared/question-protocol.js'
import { buildApprovalCard } from './approval-card-model.js'
import { ComposerApproval } from './composer-approval.js'
import { ComposerQuestion } from './composer-question.js'
import { ArrowUpRightIcon } from './icons.js'
import { Button } from './ui/button.js'
import { workPlace } from './worktree.js'

/** How a sidebar card answers: true once the answer got through. A failure is said by the window. */
export interface RowAnswers {
	respond(permission: PermissionView, response: PermissionResponse): Promise<boolean>
	/** Absent in a window that cannot answer a question. */
	question?:
		| ((permission: PermissionView, response: QuestionResponse) => Promise<boolean>)
		| undefined
	palNames?: ReadonlyMap<string, string> | undefined
	palRunning?: ReadonlySet<string> | undefined
}

/** What the person is waited for: a request, or a message of theirs that did not go. */
export interface RowWaiting {
	request?: PermissionView
	count: number
}

export function rowWaiting(
	thread: Pick<ThreadState, 'permissions' | 'messages' | 'queuedItems'> | undefined,
): RowWaiting | undefined {
	const request = thread?.permissions[0]
	if (thread && request) return { request, count: thread.permissions.length }
	if (!thread) return undefined
	// The person's last message, looked for from the end: a row is drawn often.
	let at = thread.messages.length - 1
	while (at >= 0 && thread.messages[at]?.role !== 'user') at--
	return thread.messages[at]?.unsent || thread.queuedItems.some((item) => item.uncertain)
		? { count: 0 }
		: undefined
}

/**
 * Whether the request can be answered here: a question, or a step that a yes for this once
 * allows. A plan, a schedule, a skill to save, and anything whose yes lasts longer than once are
 * answered in the conversation, where all of it is shown.
 */
export function answersFromCard(request: PermissionView): boolean {
	if (request.planApproval || request.scheduleReview || request.skillSave) return false
	if (request.question) return true
	if (request.calls.length === 0 || request.sharesScreen) return false
	const model = buildApprovalCard(request)
	return !model.appAccess && !model.screenMoment
}

/** A request on its way, so that a card closed and opened again does not send a second answer. */
const sending = new Set<string>()

export function answerOnce(id: string, send: () => Promise<boolean>): Promise<boolean> {
	if (sending.has(id)) return Promise.resolve(false)
	sending.add(id)
	return send().finally(() => sending.delete(id))
}

/** The one line for a request that is answered in its conversation. */
function requestName(request: PermissionView | undefined): string {
	if (!request) return 'Unsent message'
	if (request.planApproval) return 'A plan waits for your answer'
	if (request.scheduleReview) return 'A schedule waits for your answer'
	if (request.skillSave) return 'A skill waits to be saved'
	if (request.calls.length === 0)
		return conversationThreadGlyph({ permissions: [request], running: false }, false).label
	return buildApprovalCard(request).title
}

export function ThreadRequestCard({
	conversation,
	project,
	waiting,
	answers,
	onOpen,
}: {
	conversation: ConversationView
	project: ProjectView
	waiting: RowWaiting
	answers: RowAnswers
	/** Opens the conversation. */
	onOpen: () => void
}) {
	const { request, count } = waiting
	const answerable =
		request && answersFromCard(request) && (!request.question || Boolean(answers.question))
	return (
		<div className="thread-hover-card" data-slot="thread-hover-card" data-request="">
			<p className="thread-hover-card-title" dir="auto">
				{conversation.title}
			</p>
			{!request || !answerable ? (
				<div className="thread-hover-card-waiting">
					<span>{requestName(request)}</span>
					<span className="sr-only">
						{request
							? 'Open the conversation to respond.'
							: 'Unsent message. Open the conversation to send it.'}
					</span>
					<Button variant="ghost" size="xs" onClick={onOpen}>
						Open conversation
						<ArrowUpRightIcon aria-hidden="true" />
					</Button>
				</div>
			) : request.question ? (
				<ComposerQuestion
					key={request.id}
					permission={request}
					count={count}
					peek
					onAnswer={(permission, response) =>
						answerOnce(permission.id, async () =>
							Boolean(await answers.question?.(permission, response)),
						)
					}
				/>
			) : (
				<ComposerApproval
					key={request.id}
					permission={request}
					palNames={answers.palNames}
					palRunning={answers.palRunning}
					count={count}
					folder={workPlace(project, conversation).folder}
					projectName={project.isChat ? undefined : project.name}
					noProject={project.isChat}
					peek
					onRespond={(permission, response) =>
						answerOnce(permission.id, () => answers.respond(permission, response))
					}
				/>
			)}
		</div>
	)
}
