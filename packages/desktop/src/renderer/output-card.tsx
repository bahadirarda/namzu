import { ContextMenu } from '@base-ui/react/context-menu'
import { Menu } from '@base-ui/react/menu'
import {
	AppWindow,
	ChevronRight,
	Copy,
	Download,
	Ellipsis,
	ExternalLink,
	FolderOpen,
} from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { formatDecimalSize } from '../shared/format-size.js'
import type { ThreadState } from '../shared/projection.js'
import type { DesktopApi, SessionOutputDetail } from '../shared/protocol.js'
import { copyPlainText } from './copy-button.js'
import { FileTypeIcon } from './file-panel/file-icons.js'
import { ActionTip } from './message-actions.js'
import {
	type ChipPlacement,
	type OutputCard,
	type OutputGroupView,
	cardAccessibleName,
	outputGroupView,
	placeChips,
	sharedFilesOf,
	turnOutputCards,
} from './output-card-model.js'
import type { OutputFile } from './outputs-model.js'
import { plainErrorText } from './plain-error.js'
import type { TurnChanges } from './turn-changes.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import './conversation-actions-menu.css'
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

/** One thing a card or chip can do with its file, with the two lines its tooltip says. */
interface CardAction {
	id: 'open-browser' | 'show-folder' | 'copy' | 'open-system' | 'save'
	label: string
	description: string
	aria: string
	/** Shown only while the card is hovered or focused; the others stay in view at rest. */
	extra: boolean
	icon: ReactNode
	run: () => void
}

/** The actions the host supports for a finished file, shared by a generated picture's card and a file's chip. */
function useCardActions(
	card: OutputCard,
	ctx: OutputCardsContextValue,
): { actions: CardAction[]; open: (target: 'browser' | 'system' | 'file-manager') => void } {
	const [copied, setCopied] = useState(false)
	const timer = useRef<number | undefined>(undefined)
	useEffect(() => () => window.clearTimeout(timer.current), [])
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
	if (card.state !== 'done') return { actions: [], open }
	const actions: CardAction[] = []
	if (card.canOpenWithSystem)
		actions.push({
			id: 'open-system',
			label: 'Open',
			description: 'Opens the file with the app for this kind of file.',
			aria: `Open ${card.name} with the app for this kind of file`,
			extra: false,
			icon: <ExternalLink aria-hidden />,
			run: () => open('system'),
		})
	if (card.canOpenInBrowser)
		actions.push({
			id: 'open-browser',
			label: 'Open in browser',
			description: 'Shows the page in the Browser pane.',
			aria: `Open ${card.name} in the browser`,
			extra: true,
			icon: <AppWindow aria-hidden />,
			run: () => open('browser'),
		})
	if (card.canShowInFolder)
		actions.push({
			id: 'show-folder',
			label: 'Show in folder',
			description: 'Shows the file in your file manager.',
			aria: `Show ${card.name} in its folder`,
			extra: true,
			icon: <FolderOpen aria-hidden />,
			run: () => open('file-manager'),
		})
	if (card.canSave)
		actions.push({
			id: 'save',
			label: 'Save a copy',
			description: 'Saves a copy of the file where you choose.',
			aria: `Save a copy of ${card.name}`,
			extra: false,
			icon: <Download aria-hidden />,
			run: save,
		})
	if (card.canCopy)
		actions.push({
			id: 'copy',
			label: copied ? 'Copied' : card.generated ? 'Copy the picture' : 'Copy the text',
			description: 'Puts it on the clipboard.',
			aria: copied
				? 'Copied'
				: card.generated
					? `Copy the picture ${card.name}`
					: `Copy the text of ${card.name}`,
			extra: true,
			icon: <Copy aria-hidden />,
			run: copy,
		})
	return { actions, open }
}

/** The icon buttons under a generated picture's card. */
function CardActions({ card, ctx }: { card: OutputCard; ctx: OutputCardsContextValue }) {
	const { actions } = useCardActions(card, ctx)
	if (actions.length === 0) return null
	return (
		<span className="output-card-actions">
			{actions.map((action) => (
				<CardActionButton
					key={action.id}
					extra={action.extra}
					label={action.label}
					description={action.description}
					aria={action.aria}
					onClick={action.run}
				>
					{action.icon}
				</CardActionButton>
			))}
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

/** The card of a picture the agent made: its icon, name, the picture itself and its prompt. Every other file shows as a chip. */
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
	const body = (
		<>
			<span className="output-card-icon" aria-hidden="true">
				<FileTypeIcon path={card.name} />
			</span>
			<span className="output-card-name">{card.name}</span>
			<span className="output-card-state">{word}</span>
			{beside && <ChevronRight className="output-card-chevron" aria-hidden />}
		</>
	)
	return (
		<div
			className="output-card"
			data-actions={card.state === 'done' ? '' : undefined}
			data-output-card={card.path}
			data-state={card.state}
			data-generated=""
			title={card.kindLine}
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
			<CardActions card={card} ctx={ctx} />
		</div>
	)
}

/** The badge text of a chip: the file's extension in capitals. */
export function chipBadge(name: string): string {
	const dot = name.lastIndexOf('.')
	const ext = dot > 0 && dot < name.length - 1 ? name.slice(dot + 1) : ''
	return (ext || 'file').toUpperCase().slice(0, 6)
}

/** What a chip's tooltip says: the kind and size, the caption the agent gave, or why the file is not there. */
function chipTitle(card: OutputCard): string {
	const lines = [card.kindLine]
	if (card.reason) lines.push(card.reason)
	if (card.caption) lines.push(card.caption)
	return lines.join('. ')
}

/**
 * One file as a compact chip: a grey type badge, the name and the size. Pressing it opens the
 * preview beside the conversation; Ctrl or Cmd with the press opens the file with the system app.
 * The "…" button and a right-click open the same actions the old card carried. A file that is not
 * there, is still being written or failed shows muted, with the reason in its tooltip.
 */
export function OutputChip({ card, ctx }: { card: OutputCard; ctx: OutputCardsContextValue }) {
	const { actions, open } = useCardActions(card, ctx)
	const outside = outsideFolder(card, ctx.projectPath)
	const live = card.state === 'done' && card.canOpen
	const toSystem = () => open(card.canOpenWithSystem ? 'system' : 'file-manager')
	const press = (event: MouseEvent) => {
		if (event.ctrlKey || event.metaKey || outside) return toSystem()
		ctx.onOpen(card.path)
	}
	const meta =
		card.state === 'writing'
			? 'Writing…'
			: card.state === 'done' && card.size !== undefined
				? formatDecimalSize(card.size)
				: card.state === 'done'
					? ''
					: card.stateWord
	const inner = (
		<>
			<span className="output-chip-badge" aria-hidden="true">
				{chipBadge(card.name)}
			</span>
			<span className="output-chip-name">{card.name}</span>
			{meta && <span className="output-chip-size">{meta}</span>}
		</>
	)
	const label = live
		? `${card.name}, ${card.kindLine}. ${outside ? 'Open with the app for this kind of file.' : 'Open the preview.'}`
		: `${card.name}, ${chipTitle(card)}`
	const row = (
		<span
			className="output-chip"
			data-output-chip={card.path}
			data-state={card.state}
			title={chipTitle(card)}
		>
			{live ? (
				<button type="button" className="output-chip-main" aria-label={label} onClick={press}>
					{inner}
				</button>
			) : (
				<span className="output-chip-main" role="note" aria-label={label}>
					{inner}
				</span>
			)}
			{actions.length > 0 && (
				<Menu.Root>
					<Tooltip>
						<TooltipTrigger
							render={
								<Menu.Trigger
									className="output-chip-more"
									aria-label={`More actions for ${card.name}`}
								/>
							}
						>
							<Ellipsis aria-hidden />
						</TooltipTrigger>
						<TooltipPopup>
							<ActionTip title="More" description="Open, save or copy this file." />
						</TooltipPopup>
					</Tooltip>
					<Menu.Portal>
						<Menu.Positioner className="conversation-actions-positioner" align="end" sideOffset={4}>
							<Menu.Popup
								className="conversation-actions-popup"
								aria-label={`${card.name} actions`}
							>
								{actions.map((action) => (
									<Menu.Item
										key={action.id}
										className="conversation-actions-item"
										title={action.description}
										onClick={action.run}
									>
										{action.icon}
										<span className="conversation-actions-label">{action.label}</span>
									</Menu.Item>
								))}
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
			)}
		</span>
	)
	if (actions.length === 0) return row
	return (
		<ContextMenu.Root>
			<ContextMenu.Trigger render={<span className="output-chip-wrap" />}>
				{row}
			</ContextMenu.Trigger>
			<ContextMenu.Portal>
				<ContextMenu.Positioner className="conversation-actions-positioner">
					<ContextMenu.Popup
						className="conversation-actions-popup"
						aria-label={`${card.name} actions`}
					>
						{actions.map((action) => (
							<ContextMenu.Item
								key={action.id}
								className="conversation-actions-item"
								title={action.description}
								onClick={action.run}
							>
								{action.icon}
								<span className="conversation-actions-label">{action.label}</span>
							</ContextMenu.Item>
						))}
					</ContextMenu.Popup>
				</ContextMenu.Positioner>
			</ContextMenu.Portal>
		</ContextMenu.Root>
	)
}

/** The chips that follow one paragraph of a reply, one per line. */
export function OutputChips({ cards }: { cards: readonly OutputCard[] }) {
	const ctx = useContext(OutputCardsContext)
	if (!ctx || cards.length === 0) return null
	return (
		<div className="output-chips" data-output-chips>
			{cards.map((card) => (
				<OutputChip key={card.key} card={card} ctx={ctx} />
			))}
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
 * The outputs of one reply, placed. A file the agent made or handed over always has its chip, whether
 * or not the reply names it: the chip sits after the paragraph that names the file (after the last
 * paragraph when none does), and the name in the prose is a link besides. A chip appears once the
 * file is finished and the reply has settled, so it never moves while the text streams; a file still
 * being written or one that failed shows at once, after the reply so far. Generated pictures keep
 * their picture card under the reply.
 */
export function useTurnOutputCards(
	thread: ThreadState,
	turn: number,
	changes: TurnChanges | undefined,
	answerMessages: readonly { index: number; text: string }[],
): {
	ctx: OutputCardsContextValue | undefined
	/** Picture cards, under the reply. */
	cards: OutputCard[]
	chips: ChipPlacement
} {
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
	const cards = useMemo(() => all.filter((card) => card.generated), [all])
	const key = answerMessages.map((message) => `${message.index}:${message.text}`).join('\u0000')
	// biome-ignore lint/correctness/useExhaustiveDependencies: the key stands for the messages' text.
	const chips = useMemo(
		() =>
			placeChips(
				all.filter(
					(card) =>
						!card.generated && (settled || (card.state !== 'done' && card.state !== 'gone')),
				),
				answerMessages,
			),
		[all, settled, key],
	)
	return { ctx, cards, chips }
}

/** The group under one reply: picture cards, and the chips of a reply that has no text to hold them. */
export function TurnOutputs({
	ctx,
	cards,
	loose = [],
}: {
	ctx: OutputCardsContextValue | undefined
	cards: readonly OutputCard[]
	loose?: readonly OutputCard[]
}) {
	const [expanded, setExpanded] = useState(false)
	if (!ctx || (cards.length === 0 && loose.length === 0)) return null
	return (
		<>
			{loose.length > 0 && <OutputChips cards={loose} />}
			{cards.length > 0 && (
				<OutputGroup
					view={outputGroupView(cards, expanded)}
					ctx={ctx}
					onExpand={() => setExpanded(true)}
				/>
			)}
		</>
	)
}
