import {
	type FormEvent,
	type MouseEvent,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from 'react'
import { createRoot } from 'react-dom/client'
import type { MiniApi, MiniItem, MiniView } from '../shared/mini-window.js'
import type { PermissionResponse, PermissionView } from '../shared/protocol.js'
import type { QuestionResponse } from '../shared/question-protocol.js'
import { CLICK_GUARD_MS } from './approval-gate.js'
import { startBrand } from './brand.js'
import { ComposerApproval } from './composer-approval.js'
import { ComposerPlanApproval } from './composer-plan-approval.js'
import { ComposerQuestion } from './composer-question.js'
import { ComposerScheduleReview } from './composer-schedule-review.js'
import { ComposerSkillSave } from './composer-skill-save.js'
import {
	LoaderCircleIcon,
	QuestionCircleIcon,
	ReplyIcon,
	ShieldQuestionIcon,
	XIcon,
} from './icons.js'
import { startInterfaceFont } from './interface-font.js'
import { TitleTooltips } from './ui/title-tooltips.js'
import { TooltipProvider } from './ui/tooltip.js'
import { WordmarkInitial } from './wordmark.js'
import './style.css'
import './thread-card.css'
import './mini.css'

/** The window follows the app's light or dark choice, which the system is told of. */
function followAppearance() {
	const dark = window.matchMedia('(prefers-color-scheme: dark)')
	const apply = () => document.documentElement.classList.toggle('dark', dark.matches)
	apply()
	dark.addEventListener('change', apply)
}

function Mark({ item }: { item: MiniItem }) {
	const { kind, label } = item.glyph
	if (kind === 'permission')
		return <ShieldQuestionIcon className="size-3.5 text-warning-foreground" aria-label={label} />
	if (kind === 'question')
		return <QuestionCircleIcon className="size-3.5 text-warning-foreground" aria-label={label} />
	if (kind === 'running')
		return (
			<LoaderCircleIcon
				className="thread-running-indicator"
				role="img"
				aria-label={label}
				aria-hidden={false}
			/>
		)
	if (kind === 'error')
		return <span className="connection-dot error" role="img" aria-label={label} />
	if (kind === 'idle') return null
	return <span className="thread-unread-dot" role="img" aria-label={label} />
}

/** The card the conversation shows for the request, with the same facts and rules. */
function RequestCard({
	api,
	item,
	request,
	palNames,
	palRunning,
	onProblem,
}: {
	api: MiniApi
	item: MiniItem
	request: PermissionView
	palNames: ReadonlyMap<string, string>
	palRunning: ReadonlySet<string>
	onProblem: (problem: string | undefined) => void
}) {
	// A refused or lost answer leaves the card to be used again, as in the conversation.
	const deliver = async (send: () => Promise<void>): Promise<boolean> => {
		onProblem(undefined)
		try {
			await send()
			return true
		} catch (error) {
			onProblem(error instanceof Error ? error.message : String(error))
			return false
		}
	}
	const answer = (permission: PermissionView, response: QuestionResponse) =>
		deliver(() => api.answer(permission.sessionId, permission.id, response))
	if (request.planApproval)
		return (
			<ComposerPlanApproval
				key={request.id}
				requestId={request.id}
				card={request.planApproval}
				onAnswer={(response) => answer(request, response)}
			/>
		)
	if (request.scheduleReview)
		return (
			<ComposerScheduleReview
				key={request.id}
				permission={request}
				count={item.requests}
				onAnswer={answer}
			/>
		)
	if (request.skillSave)
		return (
			<ComposerSkillSave
				key={request.id}
				permission={request}
				count={item.requests}
				onAnswer={answer}
			/>
		)
	if (request.question)
		return (
			<ComposerQuestion
				key={request.id}
				permission={request}
				count={item.requests}
				// A thread is opened from its conversation, which is where its pane is.
				onOpenThread={() => api.open(item.sessionId)}
				onAnswer={answer}
			/>
		)
	return (
		<ComposerApproval
			key={request.id}
			permission={request}
			palNames={palNames}
			palRunning={palRunning}
			count={item.requests}
			folder={item.folder}
			projectName={item.projectName}
			noProject={item.noProject}
			conversationAllowance={item.conversationAllowance}
			threadsToo={item.threadsToo}
			// The window appears by itself: the keyboard is taken only by a click into it.
			takeFocus={false}
			onOpenThread={() => api.open(item.sessionId)}
			onRespond={(permission: PermissionView, response: PermissionResponse) =>
				deliver(() => api.respond(permission.sessionId, permission.id, response))
			}
		/>
	)
}

/** Words typed for a conversation and not sent, with the card they were typed on. */
interface Draft {
	item: MiniItem
	text: string
}

function Card({
	api,
	item,
	palNames,
	palRunning,
	text,
	onText,
}: {
	api: MiniApi
	item: MiniItem
	palNames: ReadonlyMap<string, string>
	palRunning: ReadonlySet<string>
	text: string
	onText: (text: string) => void
}) {
	const [replying, setReplying] = useState(text !== '')
	const [sending, setSending] = useState(false)
	const [problem, setProblem] = useState<string>()
	const field = useRef<HTMLTextAreaElement>(null)
	// Not while it works, and not while it asks: the card is what answers that.
	const canReply = item.status === 'ready' || item.status === 'failed'
	const open = replying && canReply
	useEffect(() => {
		if (open) field.current?.focus()
	}, [open])
	const send = async (event?: FormEvent) => {
		event?.preventDefault()
		if (sending || !text.trim()) return
		setSending(true)
		setProblem(undefined)
		try {
			await api.send(item.sessionId, text)
			onText('')
			setReplying(false)
		} catch (error) {
			setProblem(error instanceof Error ? error.message : String(error))
		} finally {
			setSending(false)
		}
	}
	return (
		<article className="mini-card" data-status={item.status} aria-label={item.title}>
			<div className="mini-head">
				<button type="button" className="mini-open" onClick={() => api.open(item.sessionId)}>
					<span className="mini-line">
						<span className="mini-mark-slot">
							<Mark item={item} />
						</span>
						<span className="mini-title" dir="auto">
							{item.title}
						</span>
					</span>
					{item.subtitle && (
						<span className="mini-subtitle" dir="auto">
							{item.subtitle}
						</span>
					)}
				</button>
				<span className="mini-tools">
					{canReply && (
						<button
							type="button"
							aria-label={`Reply to ${item.title}`}
							title="Reply"
							aria-pressed={open}
							onClick={() => setReplying((was) => !was)}
						>
							<ReplyIcon aria-hidden="true" />
						</button>
					)}
					<button
						type="button"
						aria-label={`Dismiss ${item.title}`}
						title="Dismiss"
						onClick={() => {
							// Words hidden under a running or waiting row are not thrown away with it.
							if (canReply) onText('')
							api.dismiss(item.sessionId, item.key)
						}}
					>
						<XIcon aria-hidden="true" />
					</button>
				</span>
			</div>
			{item.request && (
				<div className="mini-request">
					<RequestCard
						api={api}
						item={item}
						request={item.request}
						palNames={palNames}
						palRunning={palRunning}
						onProblem={setProblem}
					/>
				</div>
			)}
			{open && (
				<form className="mini-reply" onSubmit={send}>
					<textarea
						ref={field}
						rows={1}
						value={text}
						readOnly={sending}
						maxLength={50_000}
						aria-label={`Reply to ${item.title}`}
						placeholder="Add a follow-up"
						onChange={(event) => onText(event.target.value)}
						onKeyDown={(event) => {
							if (event.nativeEvent.isComposing) return
							if (event.key === 'Escape') {
								event.preventDefault()
								setReplying(false)
							} else if (event.key === 'Enter' && !event.shiftKey) {
								void send(event)
							}
						}}
					/>
				</form>
			)}
			{problem && (
				<p className="mini-problem" role="alert">
					{problem}
				</p>
			)}
		</article>
	)
}

export function MiniPage({ api }: { api: MiniApi }) {
	const [view, setView] = useState<MiniView>()
	const newest = useRef(0)
	const read = useCallback(() => {
		const mine = ++newest.current
		api.read().then(
			(next) => {
				if (mine === newest.current) setView(next)
			},
			() => undefined,
		)
	}, [api])
	useEffect(() => {
		read()
		return api.onChanged(read)
	}, [api, read])
	const brand = view?.brand ?? null
	const brandName = brand?.productName
	// biome-ignore lint/correctness/useExhaustiveDependencies: one pack for one name
	useEffect(() => (brandName ? startBrand(document, brand) : undefined), [brandName])
	const [drafts, setDrafts] = useState<ReadonlyMap<string, Draft>>(new Map())
	const write = (item: MiniItem, text: string) =>
		setDrafts((all) => {
			const next = new Map(all)
			if (text) next.set(item.sessionId, { item, text })
			else next.delete(item.sessionId)
			return next
		})
	// A card with words on it stays, also once its conversation is no longer listed.
	const items = view
		? [
				...view.items,
				...[...drafts.values()]
					.filter((draft) => view.known.includes(draft.item.sessionId))
					.filter((draft) => !view.items.some((item) => item.sessionId === draft.item.sessionId))
					// The words stay; what the row said when they were typed may no longer be so.
					.map(({ item }): MiniItem => {
						const { request: _request, subtitle: _subtitle, ...row } = item
						return { ...row, status: 'ready', requests: 0, glyph: { kind: 'idle', label: '' } }
					}),
			]
		: []
	// An answered card leaves and the next one slides under the pointer, its own guard long over.
	const moved = useRef(0)
	const order = items.map((item) => `${item.sessionId}:${item.request?.id ?? ''}`).join()
	// biome-ignore lint/correctness/useExhaustiveDependencies: a change of the order is what is timed
	useLayoutEffect(() => {
		moved.current = Date.now()
	}, [order])
	const holdMovedCard = (event: MouseEvent) => {
		if (Date.now() - moved.current >= CLICK_GUARD_MS) return
		if (!(event.target as Element).closest('.mini-request')) return
		event.preventDefault()
		event.stopPropagation()
	}
	const root = useRef<HTMLDivElement>(null)
	const listed = items.length
	// The window is exactly as big as what it shows: what is around it stays clickable.
	useLayoutEffect(() => {
		const element = root.current
		if (!element || !view) return
		const measure = () => api.resize(element.offsetWidth, element.offsetHeight)
		measure()
		const watch = new ResizeObserver(measure)
		watch.observe(element)
		return () => watch.disconnect()
	}, [api, view])
	const palNames = new Map(view?.palNames ?? [])
	const palRunning = new Set(view?.palRunning ?? [])
	return (
		<main ref={root} className="mini-window" data-empty={listed === 0 || undefined}>
			{view && listed > 0 && (
				<section className="mini-list" aria-label="Conversations" onClickCapture={holdMovedCard}>
					{items.map((item) => (
						<Card
							key={item.sessionId}
							api={api}
							item={item}
							palNames={palNames}
							palRunning={palRunning}
							text={drafts.get(item.sessionId)?.text ?? ''}
							onText={(text) => write(item, text)}
						/>
					))}
				</section>
			)}
			{view && (
				<div className="mini-puck">
					<WordmarkInitial brand={brand} />
				</div>
			)}
		</main>
	)
}

if (typeof document !== 'undefined') {
	const element = document.getElementById('root')
	const api = (window as Window & { mini?: MiniApi }).mini
	if (element && api) {
		startInterfaceFont()
		followAppearance()
		createRoot(element).render(
			<TooltipProvider delay={250}>
				<MiniPage api={api} />
				<TitleTooltips />
			</TooltipProvider>,
		)
	}
}
