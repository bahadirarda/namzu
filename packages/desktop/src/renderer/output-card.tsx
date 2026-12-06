import {
	AppWindow,
	ChevronRight,
	Copy,
	Download,
	ExternalLink,
	FileText,
	FolderOpen,
	Image as PictureIcon,
	TriangleAlert,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ThreadState } from '../shared/projection.js'
import type { DesktopApi, SessionOutputDetail } from '../shared/protocol.js'
import { copyPlainText } from './copy-button.js'
import { pathCandidates } from './file-panel/project-refs.js'
import { ActionTip } from './message-actions.js'
import {
	type OutputCard,
	type OutputGroupView,
	cardAccessibleName,
	outputGroupView,
	sharedFilesOf,
	turnOutputCards,
} from './output-card-model.js'
import type { OutputFile } from './outputs-model.js'
import { plainErrorText } from './plain-error.js'
import type { TurnChanges } from './turn-changes.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import './output-card.css'

/** What the cards need from the app: the host calls, the conversation, and where a card leads. */
export interface OutputCardsContextValue {
	api: Pick<
		DesktopApi,
		'readSessionOutput' | 'openSessionOutput' | 'describeSessionOutputs' | 'saveSessionOutput'
	>
	sessionId: string
	/** The conversation's folder: a handed-over file outside it opens in its own program, not beside the conversation. */
	projectPath?: string
	/** Result files found by the host that no receipt names. */
	made: readonly OutputFile[]
	/** Shows the output beside the conversation. */
	onOpen: (path: string) => void
	onNotice: (text: string) => void
}
export const OutputCardsContext = createContext<OutputCardsContextValue | undefined>(undefined)

/** The size of the finished cards, for the tooltip; asked again when the turn settles. */
function useDetails(
	ctx: OutputCardsContextValue | undefined,
	paths: readonly string[],
	settled: boolean,
): ReadonlyMap<string, SessionOutputDetail> {
	const [details, setDetails] = useState<ReadonlyMap<string, SessionOutputDetail>>(new Map())
	const key = paths.join('\n')
	// biome-ignore lint/correctness/useExhaustiveDependencies: the key stands for the path list.
	useEffect(() => {
		const ask = ctx?.api.describeSessionOutputs
		if (!ask || !settled || paths.length === 0) return
		let current = true
		ask(ctx.sessionId, [...paths]).then(
			(rows) => current && setDetails(new Map(rows.map((row) => [row.path, row]))),
			() => undefined,
		)
		return () => {
			current = false
		}
	}, [ctx?.api, ctx?.sessionId, key, settled])
	return details
}

function CardActions({ card, ctx }: { card: OutputCard; ctx: OutputCardsContextValue }) {
	const [copied, setCopied] = useState(false)
	const timer = useRef<number | undefined>(undefined)
	useEffect(() => () => window.clearTimeout(timer.current), [])
	if (card.state !== 'done') return null
	const fail = (what: string) => (failure: unknown) => ctx.onNotice(plainErrorText(failure, what))
	const open = (target: 'browser' | 'system' | 'file-manager') =>
		void (
			ctx.api.openSessionOutput
				? ctx.api.openSessionOutput(ctx.sessionId, card.path, target)
				: Promise.reject(new Error('Opening is not available.'))
		).catch(
			fail(
				target === 'browser'
					? 'open the page'
					: target === 'file-manager'
						? 'show the file in its folder'
						: 'open the file',
			),
		)
	const copy = () =>
		void (async () => {
			const read = ctx.api.readSessionOutput
			if (!read) throw new Error('Copying is not available.')
			const content = await read(ctx.sessionId, card.path)
			if (card.generated) {
				if (content.image === undefined) throw new Error('This picture is too large to copy.')
				await copyImageDataUrl(content.image)
			} else {
				if (content.text === undefined) throw new Error('This file is not text.')
				await copyPlainText(content.text)
			}
			setCopied(true)
			window.clearTimeout(timer.current)
			timer.current = window.setTimeout(() => setCopied(false), 1500)
		})().catch(fail('copy the file'))
	const save = () =>
		void (
			ctx.api.saveSessionOutput
				? ctx.api.saveSessionOutput(ctx.sessionId, card.path)
				: Promise.reject(new Error('Saving is not available.'))
		).catch(fail('save a copy'))
	return (
		<span className="output-card-actions">
			{card.canOpenInBrowser && (
				<CardActionButton
					extra
					label="Open in browser"
					description="Shows the page in the Browser pane."
					aria={`Open ${card.name} in the browser`}
					onClick={() => open('browser')}
				>
					<AppWindow aria-hidden />
				</CardActionButton>
			)}
			{card.canShowInFolder && (
				<CardActionButton
					extra
					label="Show in folder"
					description="Shows the file in your file manager."
					aria={`Show ${card.name} in its folder`}
					onClick={() => open('file-manager')}
				>
					<FolderOpen aria-hidden />
				</CardActionButton>
			)}
			{card.canCopy && (
				<CardActionButton
					extra
					label={copied ? 'Copied' : card.generated ? 'Copy the picture' : 'Copy the text'}
					description="Puts it on the clipboard."
					aria={
						copied
							? 'Copied'
							: card.generated
								? `Copy the picture ${card.name}`
								: `Copy the text of ${card.name}`
					}
					onClick={copy}
				>
					<Copy aria-hidden />
				</CardActionButton>
			)}
			{card.canOpenWithSystem && (
				<CardActionButton
					label="Open"
					description="Opens the file with the app for this kind of file."
					aria={`Open ${card.name} with the app for this kind of file`}
					onClick={() => open('system')}
				>
					<ExternalLink aria-hidden />
				</CardActionButton>
			)}
			{card.canSave && (
				<CardActionButton
					label="Save a copy"
					description="Saves a copy of the file where you choose."
					aria={`Save a copy of ${card.name}`}
					onClick={save}
				>
					<Download aria-hidden />
				</CardActionButton>
			)}
		</span>
	)
}

/** One quiet icon button of a card, with the two-line tooltip the message action rows use. */
function CardActionButton({
	label,
	description,
	aria,
	extra,
	onClick,
	children,
}: {
	label: string
	description: string
	aria: string
	/** Shown only while the card is hovered or focused; the others stay in view at rest. */
	extra?: boolean
	onClick: () => void
	children: ReactNode
}) {
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<button
						type="button"
						className="output-card-action"
						data-extra={extra ? '' : undefined}
						aria-label={aria}
						onClick={onClick}
					/>
				}
			>
				{children}
			</TooltipTrigger>
			<TooltipPopup>
				<ActionTip title={label} description={description} />
			</TooltipPopup>
		</Tooltip>
	)
}

/** Puts a picture on the clipboard from the `data:` URL the host read it as. */
export async function copyImageDataUrl(dataUrl: string): Promise<void> {
	const source = dataUrlBlob(dataUrl)
	const png = source.type === 'image/png' ? source : await imageAsPng(source)
	await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}

/** Decoded in place: the page's connect policy does not allow fetching a `data:` address. */
function dataUrlBlob(dataUrl: string): Blob {
	const match = /^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl)
	if (!match) throw new Error('Could not copy image')
	const bytes = Uint8Array.from(atob(match[2] ?? ''), (char) => char.charCodeAt(0))
	return new Blob([bytes], { type: match[1] ?? '' })
}

async function imageAsPng(source: Blob): Promise<Blob> {
	const bitmap = await createImageBitmap(source)
	try {
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
		const context = canvas.getContext('2d')
		if (!context) throw new Error('Could not copy image')
		context.drawImage(bitmap, 0, 0)
		return await canvas.convertToBlob({ type: 'image/png' })
	} finally {
		bitmap.close()
	}
}

/** The picture of a generated image card, read through the host like a copy; nothing while it loads or when it is too large to show. */
function useCardPicture(card: OutputCard, ctx: OutputCardsContextValue): string | undefined {
	const [picture, setPicture] = useState<string | undefined>(undefined)
	const read = ctx.api.readSessionOutput
	const wanted = card.generated !== undefined && card.state === 'done'
	useEffect(() => {
		if (!wanted || !read) return
		let current = true
		read(ctx.sessionId, card.path).then(
			(content) => current && setPicture(content.image),
			() => undefined,
		)
		return () => {
			current = false
		}
	}, [wanted, read, ctx.sessionId, card.path])
	return picture
}

const slashes = (path: string): string => path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

/** A handed-over file that sits outside the conversation's folder, which the Files pane cannot show. */
function outsideFolder(card: OutputCard, projectPath: string | undefined): boolean {
	if (!card.shared || !projectPath) return false
	const root = slashes(projectPath)
	return !slashes(card.path).startsWith(`${root}/`)
}

/** One compact row: a document icon (a picture icon for a generated image), the title, one state word, a chevron. */
export function OutputCardView({ card, ctx }: { card: OutputCard; ctx: OutputCardsContextValue }) {
	const [opened, setOpened] = useState(false)
	const outside = outsideFolder(card, ctx.projectPath)
	const picture = useCardPicture(card, ctx)
	const beside = card.canOpen && !outside
	const press = () => {
		setOpened(true)
		if (!outside) return ctx.onOpen(card.path)
		const target = card.canOpenWithSystem ? 'system' : 'file-manager'
		void (
			ctx.api.openSessionOutput
				? ctx.api.openSessionOutput(ctx.sessionId, card.path, target)
				: Promise.reject(new Error('Opening is not available.'))
		).catch((failure: unknown) => ctx.onNotice(plainErrorText(failure, 'open the file')))
	}
	const word = opened && card.state === 'done' ? 'Opened' : card.stateWord
	const failed = card.state === 'failed'
	const body = (
		<>
			<span className="output-card-icon" aria-hidden="true">
				{failed ? <TriangleAlert /> : card.generated ? <PictureIcon /> : <FileText />}
			</span>
			<span className="output-card-name">{card.name}</span>
			<span className="output-card-state">{word}</span>
			{beside && <ChevronRight className="output-card-chevron" aria-hidden />}
		</>
	)
	const title = card.reason ? `${card.kindLine}. ${card.reason}` : card.kindLine
	return (
		<div
			className="output-card"
			data-actions={card.state === 'done' ? '' : undefined}
			data-output-card={card.path}
			data-state={card.state}
			data-generated={card.generated ? '' : undefined}
			title={title}
		>
			{card.canOpen ? (
				<button
					type="button"
					className="output-card-main"
					aria-label={
						outside
							? `${card.name}, ${card.kindLine}. ${card.canOpenWithSystem ? 'Open with the app for this kind of file.' : 'Show in its folder.'}`
							: cardAccessibleName(card)
					}
					onClick={press}
				>
					{body}
				</button>
			) : (
				<div className="output-card-main" role="note" aria-label={cardAccessibleName(card)}>
					{body}
				</div>
			)}
			{picture && card.generated && (
				<img
					className="output-card-picture"
					src={picture}
					alt={card.generated.prompt}
					data-generated-image={card.path}
				/>
			)}
			{card.generated && <span className="output-card-caption">{card.generated.prompt}</span>}
			{failed && card.reason && <span className="output-card-reason">{card.reason}</span>}
			{card.caption && <span className="output-card-caption">{card.caption}</span>}
			<CardActions card={card} ctx={ctx} />
			{card.state === 'writing' && <span className="output-card-progress" aria-hidden="true" />}
		</div>
	)
}

export function OutputGroup({
	view,
	ctx,
	onExpand,
}: { view: OutputGroupView; ctx: OutputCardsContextValue; onExpand: () => void }) {
	return (
		<section className="output-group" aria-label={view.label} data-output-group>
			{view.rows.map((card) => (
				<OutputCardView key={card.key} card={card} ctx={ctx} />
			))}
			{view.hidden > 0 && (
				<button type="button" className="output-group-more" onClick={onExpand}>
					Show {view.hidden} more
				</button>
			)}
		</section>
	)
}

/**
 * True when the reply's text carries a link (or a code span) that the Files pane opens for this file.
 * A name written in plain words is no way in, so it does not count.
 */
export function textNamesFile(text: string, card: Pick<OutputCard, 'name' | 'path'>): boolean {
	if (!text) return false
	const base = (value: string) =>
		value
			.replace(/\\/g, '/')
			.replace(/(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?)$/, '')
			.split('/')
			.pop()
			?.toLowerCase()
	const want = base(card.path) ?? card.name.toLowerCase()
	return pathCandidates(text).some((ref) => base(ref) === want)
}

/**
 * The cards that stay under a reply whose text is `answerText`. A file the agent handed over always
 * keeps its card: a name in the reply is no promise that a link there opens it, and a card that comes
 * and goes while the reply streams makes the page jump.
 */
export function visibleCards(cards: readonly OutputCard[], answerText: string): OutputCard[] {
	return cards.filter(
		(card) =>
			card.generated || card.shared || card.state !== 'done' || !textNamesFile(answerText, card),
	)
}

/**
 * The cards one reply shows under its text. A file the reply's text already links or names has no
 * card of its own: the link opens it. Generated pictures and files still being written, failed or
 * declined always keep one.
 */
export function useTurnOutputCards(
	thread: ThreadState,
	turn: number,
	changes: TurnChanges | undefined,
	answerText: string,
): { ctx: OutputCardsContextValue | undefined; cards: OutputCard[] } {
	const ctx = useContext(OutputCardsContext)
	const settled = !(thread.running && thread.turn === turn)
	const paths = useMemo(
		() => [
			...(changes?.files.map((file) => file.path) ?? []),
			...(ctx?.made.filter((file) => file.turn === turn).map((file) => file.path) ?? []),
			...sharedFilesOf({ timeline: thread.timeline, tools: thread.tools }, turn).map(
				(file) => file.path,
			),
		],
		[changes, ctx?.made, turn, thread.timeline, thread.tools],
	)
	const details = useDetails(ctx, paths, settled)
	const { timeline, tools, turns, undo, running, activeToolIds } = thread
	const all = useMemo(
		() =>
			turnOutputCards(
				{ timeline, tools, turns, undo, running, turn: thread.turn, activeToolIds },
				turn,
				changes,
				ctx?.made ?? [],
				details,
			),
		[
			timeline,
			tools,
			turns,
			undo,
			running,
			activeToolIds,
			thread.turn,
			turn,
			changes,
			ctx?.made,
			details,
		],
	)
	const cards = useMemo(() => visibleCards(all, answerText), [all, answerText])
	return { ctx, cards }
}

/** The group of cards under one reply; nothing when the reply made nothing the text leaves unnamed. */
export function TurnOutputs({
	ctx,
	cards,
}: {
	ctx: OutputCardsContextValue | undefined
	cards: readonly OutputCard[]
}) {
	const [expanded, setExpanded] = useState(false)
	if (!ctx || cards.length === 0) return null
	return (
		<OutputGroup
			view={outputGroupView(cards, expanded)}
			ctx={ctx}
			onExpand={() => setExpanded(true)}
		/>
	)
}
