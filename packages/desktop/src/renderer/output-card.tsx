import { Menu } from '@base-ui/react/menu'
import {
	AppWindow,
	ChevronDown,
	ChevronRight,
	Copy,
	Download,
	ExternalLink,
	FolderOpen,
} from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { MAX_DETAIL_PATHS } from '../shared/output-files.js'
import type { ThreadState } from '../shared/projection.js'
import type { DesktopApi, SessionOutputDetail } from '../shared/protocol.js'
import { copyPlainText } from './copy-button.js'
import { FileTypeIcon } from './file-panel/file-icons.js'
import { fileKind } from './file-panel/file-kind.js'
import { linkedRefs } from './file-panel/project-refs.js'
import { MENU_OFFSET } from './menu-metrics.js'
import { ActionTip } from './message-actions.js'
import {
	type OutputCard,
	type OutputGroupView,
	cardAccessibleName,
	outputCards,
	outputGroupView,
	replyFiles,
} from './output-card-model.js'
import type { OutputFile } from './outputs-model.js'
import { plainErrorText } from './plain-error.js'
import { Button } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import './conversation-actions-menu.css'
import './output-card.css'
import { FLOATING_PADDING } from './ui/floating.js'

/** What the cards need from the app: the host calls, the conversation, and where a card leads. */
export interface OutputCardsContextValue {
	api: Pick<
		DesktopApi,
		'readSessionOutput' | 'openSessionOutput' | 'describeSessionOutputs' | 'saveSessionOutput'
	>
	sessionId: string
	/** The conversation's folder. */
	projectPath?: string
	/**
	 * Every output of the conversation, the loaded earlier pages' among them; a card is made only for
	 * a result file among them.
	 */
	outputs: readonly OutputFile[]
	/** One name for one file, however a path to it was written. */
	keyOf: (path: string) => string
	/** Where a journal turn stands among the outputs' turns, when it is one they number. */
	turnAt: (turnId: string) => number | undefined
	/** Shows the output beside the conversation. */
	onOpen: (path: string) => void
	onNotice: (text: string) => void
}
export const OutputCardsContext = createContext<OutputCardsContextValue | undefined>(undefined)

/** What the host says about every path, asked in as many calls as it takes. */
export async function describeAll(
	ask: (paths: string[]) => Promise<SessionOutputDetail[]>,
	paths: readonly string[],
): Promise<SessionOutputDetail[]> {
	const calls: Promise<SessionOutputDetail[]>[] = []
	for (let at = 0; at < paths.length; at += MAX_DETAIL_PATHS)
		calls.push(ask(paths.slice(at, at + MAX_DETAIL_PATHS)))
	return (await Promise.all(calls)).flat()
}

/** Whether each card's file is still there; asked again when the turn settles. */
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
		describeAll((batch) => ask(ctx.sessionId, batch), paths).then(
			(rows) => current && setDetails(new Map(rows.map((row) => [row.path, row]))),
			() => undefined,
		)
		return () => {
			current = false
		}
	}, [ctx?.api, ctx?.sessionId, key, settled])
	return details
}

/** One thing a generated picture's card can do with its file, with the two lines its tooltip says. */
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

/** The actions the host supports for a finished file. */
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
			label: 'Open in default app',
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

/**
 * The picture of a card, read through the host like a copy: `undefined` while it loads, `null`
 * when there is none to show.
 */
function useCardPicture(card: OutputCard, ctx: OutputCardsContextValue): string | null | undefined {
	const [picture, setPicture] = useState<string | null | undefined>(undefined)
	const read = ctx.api.readSessionOutput
	const wanted = card.kind === 'image' && card.state === 'done'
	useEffect(() => {
		if (!wanted || !read) return
		let current = true
		read(ctx.sessionId, card.path).then(
			(content) => current && setPicture(content.image ?? null),
			() => current && setPicture(null),
		)
		return () => {
			current = false
		}
	}, [wanted, read, ctx.sessionId, card.path])
	return wanted && read ? picture : null
}

/** The card of a picture the agent made: its icon, name, the picture itself and its prompt. */
export function OutputCardView({ card, ctx }: { card: OutputCard; ctx: OutputCardsContextValue }) {
	const [opened, setOpened] = useState(false)
	const picture = useCardPicture(card, ctx)
	const beside = card.canOpen
	// A press opens Namzu's own preview beside the conversation, whether the file is in the folder
	// or was handed over from a temporary one; the app for the file's kind is the menu's "Open".
	const press = () => {
		setOpened(true)
		ctx.onOpen(card.path)
	}
	const word = card.state === 'gone' ? 'Missing' : opened ? 'Opened' : 'Generated'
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
					aria-label={cardAccessibleName(card)}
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

/**
 * Where a press on a file goes: Namzu's own preview beside the conversation, for a file in the
 * folder and for one handed over from a temporary folder alike. Only Ctrl or Cmd with the press
 * starts the app for the file's kind.
 */
export function chipPressTarget(event: { ctrlKey: boolean; metaKey: boolean }):
	| 'beside'
	| 'system' {
	return event.ctrlKey || event.metaKey ? 'system' : 'beside'
}

/** The colour of a file's mark, by what it is; the mark's shape says it too. */
export function fileTone(path: string): string {
	const kind = fileKind(path)
	if (kind === 'document') return /\.pdf$/i.test(path) ? 'red' : 'blue'
	if (kind === 'text') return 'blue'
	if (kind === 'table') return 'green'
	if (kind === 'slides') return 'orange'
	if (kind === 'image') return 'red'
	if (kind === 'web') return 'yellow'
	if (kind === 'audio') return 'aqua'
	if (kind === 'video') return 'magenta'
	return 'gray'
}

function usePress(card: OutputCard, ctx: OutputCardsContextValue) {
	const { open } = useCardActions(card, ctx)
	const press = (event: MouseEvent) => {
		if (chipPressTarget(event) === 'system')
			return open(card.canOpenWithSystem ? 'system' : 'file-manager')
		ctx.onOpen(card.path)
	}
	return press
}

/**
 * One file as a card: its mark, its name as a title and what it is. Pressing it opens the preview
 * beside the conversation. Hovered or focused, it offers to open the file in its own app, and in a
 * menu beside that to show it in its folder or save a copy. A file that is gone keeps a quiet card.
 */
export function OutputFileCard({ card, ctx }: { card: OutputCard; ctx: OutputCardsContextValue }) {
	const press = usePress(card, ctx)
	const { actions } = useCardActions(card, ctx)
	const action = (id: CardAction['id']) => actions.find((item) => item.id === id)
	// A file the system may not start is shown in its folder instead.
	const first = action('open-system') ?? action('show-folder')
	const rest = [action('show-folder'), action('save')].filter(
		(item): item is CardAction => item !== undefined && item !== first,
	)
	const inner = (
		<>
			<span className="output-file-icon" data-tone={fileTone(card.path)} aria-hidden="true">
				<FileTypeIcon path={card.name} />
			</span>
			<span className="output-file-text">
				<span className="output-file-title">{card.title}</span>
				<span className="output-file-kind">{card.kindLine}</span>
			</span>
		</>
	)
	return (
		<div className="output-file" data-output-chip={card.path} data-state={card.state}>
			{card.canOpen ? (
				<button
					type="button"
					className="output-chip-main output-file-main"
					aria-label={cardAccessibleName(card)}
					onClick={press}
				>
					{inner}
				</button>
			) : (
				<div
					className="output-chip-main output-file-main"
					role="note"
					aria-label={cardAccessibleName(card)}
				>
					{inner}
				</div>
			)}
			{first && (
				<span className="output-file-actions">
					<button
						type="button"
						className="output-file-open"
						aria-label={first.aria}
						onClick={first.run}
					>
						{first.id === 'open-system' ? 'Open' : first.label}
					</button>
					{rest.length > 0 && (
						<Menu.Root>
							<Menu.Trigger
								className="output-file-more"
								aria-label={`More actions for ${card.name}`}
							>
								<ChevronDown aria-hidden />
							</Menu.Trigger>
							<Menu.Portal>
								<Menu.Positioner
									collisionPadding={FLOATING_PADDING}
									className="conversation-actions-positioner"
									align="end"
									sideOffset={MENU_OFFSET}
								>
									<Menu.Popup
										className="conversation-actions-popup"
										aria-label={`${card.name} actions`}
									>
										{rest.map((item) => (
											<Menu.Item
												key={item.id}
												className="conversation-actions-item"
												onClick={item.run}
											>
												{item.icon}
												<span className="conversation-actions-label">{item.label}</span>
											</Menu.Item>
										))}
									</Menu.Popup>
								</Menu.Positioner>
							</Menu.Portal>
						</Menu.Root>
					)}
				</span>
			)}
		</div>
	)
}

/** A picture file as the picture itself; its card stands in where there is no picture to show. */
function OutputTile({
	card,
	ctx,
	lone,
}: { card: OutputCard; ctx: OutputCardsContextValue; lone: boolean }) {
	const picture = useCardPicture(card, ctx)
	const press = usePress(card, ctx)
	if (picture === null) return <OutputFileCard card={card} ctx={ctx} />
	return (
		<button
			type="button"
			className="output-chip-main output-tile"
			data-output-chip={card.path}
			data-lone={lone ? '' : undefined}
			aria-label={cardAccessibleName(card)}
			onClick={press}
		>
			{picture && <img src={picture} alt="" />}
		</button>
	)
}

/**
 * Saves each file in turn, as its own "Save a copy" does; a save dialog the person dismisses ends
 * the run.
 */
export async function saveEach(
	save: (path: string) => Promise<{ saved: boolean }>,
	paths: readonly string[],
): Promise<void> {
	for (const path of paths) if (!(await save(path)).saved) return
}

/** Under two or more files: one press that saves them all. */
function SaveAll({ cards, ctx }: { cards: readonly OutputCard[]; ctx: OutputCardsContextValue }) {
	const [saving, setSaving] = useState(false)
	const save = ctx.api.saveSessionOutput
	const paths = cards.filter((card) => card.canSave).map((card) => card.path)
	if (!save || paths.length < 2) return null
	const run = () => {
		setSaving(true)
		saveEach((path) => save(ctx.sessionId, path), paths)
			.catch((failure: unknown) => ctx.onNotice(plainErrorText(failure, 'save a copy')))
			.finally(() => setSaving(false))
	}
	return (
		<Button
			type="button"
			size="sm"
			variant="secondary"
			className="output-files-save"
			disabled={saving}
			onClick={run}
		>
			<Download aria-hidden />
			{saving ? 'Saving…' : 'Save all'}
		</Button>
	)
}

/** The files of one reply: pictures first, as pictures, then a card for each other file. */
export function OutputFiles({
	cards,
	ctx,
}: { cards: readonly OutputCard[]; ctx: OutputCardsContextValue }) {
	if (cards.length === 0) return null
	const pictures = cards.filter((card) => card.kind === 'image' && card.state === 'done')
	const others = cards.filter((card) => !pictures.includes(card))
	return (
		<section
			className="output-files"
			aria-label={cards.length === 1 ? '1 file' : `${cards.length} files`}
			data-output-chips
		>
			{pictures.length > 0 && (
				<div className="output-tiles">
					{pictures.map((card) => (
						<OutputTile key={card.key} card={card} ctx={ctx} lone={cards.length === 1} />
					))}
				</div>
			)}
			{others.map((card) => (
				<OutputFileCard key={card.key} card={card} ctx={ctx} />
			))}
			<SaveAll cards={cards} ctx={ctx} />
		</section>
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
 * The cards of one reply. A file handed over has its card as soon as it is handed over; a file the
 * reply links has one once the reply has settled, when its links are whole. `turns` are the turns
 * the reply is drawn from, the first first.
 */
export function useTurnOutputCards(
	thread: ThreadState,
	turns: readonly number[],
	answerMessages: readonly { index: number; text: string }[],
): {
	ctx: OutputCardsContextValue | undefined
	/** Picture cards of what the agent generated. */
	cards: OutputCard[]
	/** The other files. */
	files: OutputCard[]
} {
	const ctx = useContext(OutputCardsContext)
	const settled = !(thread.running && turns.includes(thread.turn))
	const text = settled ? answerMessages.map((message) => message.text).join('\n\n') : ''
	const links = useMemo(() => linkedRefs(text), [text])
	const turnKey = turns.join()
	const outputs = ctx?.outputs
	const keyOf = ctx?.keyOf
	const turnAt = ctx?.turnAt
	const { timeline, tools, turns: states, undo } = thread
	// biome-ignore lint/correctness/useExhaustiveDependencies: the key stands for the turn list.
	const listed = useMemo(() => {
		if (!keyOf) return []
		const last = turns[turns.length - 1] ?? 0
		const turnId = states[last]?.turnId
		// An earlier page numbers its turns its own way; the journal's id finds the same turn.
		const upTo = (turnId ? turnAt?.(turnId) : undefined) ?? last
		return replyFiles({ timeline, tools, turns: states, undo }, turns, outputs ?? [], links, {
			keyOf,
			upTo,
		})
	}, [timeline, tools, states, undo, turnKey, outputs, links, keyOf, turnAt])
	const paths = useMemo(() => listed.map((file) => file.path), [listed])
	const details = useDetails(ctx, paths, settled)
	const turn = turns[0] ?? 0
	const all = useMemo(() => outputCards(turn, listed, details), [turn, listed, details])
	const cards = useMemo(() => all.filter((card) => card.generated), [all])
	const files = useMemo(() => all.filter((card) => !card.generated), [all])
	return { ctx, cards, files }
}

/** What a reply made, at its end. */
export function TurnOutputs({
	ctx,
	cards,
	files,
}: {
	ctx: OutputCardsContextValue | undefined
	cards: readonly OutputCard[]
	files: readonly OutputCard[]
}) {
	const [expanded, setExpanded] = useState(false)
	if (!ctx || (cards.length === 0 && files.length === 0)) return null
	return (
		<>
			{cards.length > 0 && (
				<OutputGroup
					view={outputGroupView(cards, expanded)}
					ctx={ctx}
					onExpand={() => setExpanded(true)}
				/>
			)}
			<OutputFiles cards={files} ctx={ctx} />
		</>
	)
}
