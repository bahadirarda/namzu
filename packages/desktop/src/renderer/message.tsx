import { WrapText } from 'lucide-react'
import {
	type ComponentProps,
	type ComponentPropsWithoutRef,
	Fragment,
	type HTMLAttributes,
	type ReactNode,
	type Ref,
	createContext,
	isValidElement,
	memo,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react'
import Markdown, { type Components, defaultUrlTransform } from 'react-markdown'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import type { ChatMessage } from '../shared/protocol.js'
import type { LinkClick } from './browser-link-routing.js'
import { useHighlightedCode } from './chat-code.js'
import { blockIsSettled, hasFence } from './code-highlight.js'
import { CopyButton } from './copy-button.js'
import {
	ProjectFileLink,
	ResolvedRefsContext,
	useResolvedRefs,
} from './file-panel/project-files.js'
import { codeRef, keepsLocalLinkTarget, linkRef } from './file-panel/project-refs.js'
import { cn } from './lib/utils.js'
import { LinkPreviewCard } from './link-preview-card.js'
import { LinkRouteContext } from './link-route.js'
import { markdownBlocks } from './markdown-blocks.js'
import { COPY_CODE_PROPERTY, markdownCodeCopy, remarkCodeCopy } from './markdown-code-copy.js'
import { MarkdownTable } from './markdown-table.js'
import { blockFade, rehypeRunFade } from './reply-fade.js'
import { isDataImage } from './reply-image.js'
import type { Run } from './reply-pace.js'
import { ReplyImage } from './reply-picture.js'
import { useReplyText } from './throttled-text.js'
import { clockLabel, fullTimeLabel, messageDateLabel, relativeTimeLabel } from './time-format.js'
import { Button } from './ui/button.js'
import './message-footer.css'
import { TurnHeadingContext } from './turn-heading.js'
import {
	PreviewCard,
	PreviewCardCreateHandle,
	PreviewCardPopup,
	PreviewCardTrigger,
} from './ui/preview-card.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import { useStateKey } from './view-state.js'

function externalWebUrl(value: string | undefined): string | undefined {
	if (!value || value.length > 8192) return undefined
	for (let index = 0; index < value.length; index++) {
		const code = value.charCodeAt(index)
		if (code < 32 || code === 127) return undefined
	}
	try {
		const url = new URL(value)
		if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
			return undefined
		return url.href
	} catch {
		return undefined
	}
}

interface LinkPreviewPayload {
	url: string
	text: string
}
type LinkPreviewHandle = ReturnType<typeof PreviewCardCreateHandle<LinkPreviewPayload>>

// One card per rendered message: its links share this handle, so opening a
// card re-renders the card alone and never the parsed Markdown.
const LinkPreviewContext = createContext<LinkPreviewHandle | null>(null)

function plainText(children: ReactNode): string {
	if (typeof children === 'string' || typeof children === 'number') return String(children)
	if (Array.isArray(children)) return children.map(plainText).join('')
	// The words of a link may stand in the spans of a run that is still fading.
	if (isValidElement<{ children?: ReactNode }>(children)) return plainText(children.props.children)
	return ''
}

export function MessageLink({ children, href }: { children?: ReactNode; href?: string }) {
	const [failed, setFailed] = useState(false)
	const handle = useContext(LinkPreviewContext)
	const refs = useContext(ResolvedRefsContext)
	const route = useContext(LinkRouteContext)
	const url = externalWebUrl(href)
	const payload = useMemo(
		() => (url ? { url, text: plainText(children) } : undefined),
		[url, children],
	)
	// A reply's local link renders as a file link only once the host has said it names a real file.
	const local = url ? undefined : refs.get(linkRef(href) ?? '')
	if (local) return <ProjectFileLink hit={local}>{children}</ProjectFileLink>
	if (!url || typeof window === 'undefined' || !window.namzu?.openExternal)
		return (
			<span className="message-link" title={href}>
				{children}
			</span>
		)
	const open = (event: LinkClick & { preventDefault(): void }) => {
		event.preventDefault()
		if (route?.(url, event)) return
		void window.namzu.openExternal?.(url).catch(() => setFailed(true))
	}
	const anchorProps = {
		className: 'message-link',
		href: url,
		target: '_blank',
		rel: 'noopener noreferrer',
		onClick: open,
		onAuxClick: (event: LinkClick & { preventDefault(): void }) => {
			if (event.button === 1) open(event)
		},
	}
	return (
		<>
			{handle && payload ? (
				<PreviewCardTrigger
					{...anchorProps}
					closeDelay={150}
					delay={500}
					handle={handle}
					payload={payload}
				>
					{children}
				</PreviewCardTrigger>
			) : (
				<a {...anchorProps}>{children}</a>
			)}
			{failed && (
				<span className="notice" role="alert">
					Could not open link.
				</span>
			)}
		</>
	)
}

const CodeBlockContext = createContext(false)
/** Whether the code blocks of this part of a reply are settled, so they may be coloured. */
const SettledBlockContext = createContext(false)

/** One choice for every code block, kept across restarts: long lines wrap unless the person turned that
    off, and then they scroll sideways. */
const CODE_WRAP_KEY = 'namzu.code-wrap'

function MarkdownPre({
	node,
	children,
	...props
}: ComponentPropsWithoutRef<'pre'> & { node?: unknown }) {
	const code = markdownCodeCopy(node)
	const settled = useContext(SettledBlockContext)
	// Coloured spans spell the same text as the plain code, so copying and selecting are unchanged.
	const coloured = useHighlightedCode(code?.text, code?.language ?? '', settled && !!code)
	const [saved, setSaved] = useStateKey(CODE_WRAP_KEY)
	const wrap = saved !== 'false'
	const actions = code && (
		<span className="chat-markdown-codeblock-actions">
			<Tooltip>
				<TooltipTrigger
					render={
						<Button
							size="icon-xs"
							variant="ghost-muted"
							className="size-6"
							aria-label="Wrap long lines"
							aria-pressed={wrap}
							onClick={() => setSaved(wrap ? 'false' : null)}
						/>
					}
				>
					<WrapText aria-hidden="true" />
				</TooltipTrigger>
				<TooltipPopup>{wrap ? 'Stop wrapping lines' : 'Wrap long lines'}</TooltipPopup>
			</Tooltip>
			<CopyButton text={code.text} label="Copy code" />
		</span>
	)
	return (
		<div
			className="chat-markdown-codeblock"
			data-highlighted={coloured ? 'true' : undefined}
			data-wrap={wrap || undefined}
		>
			{/* A block that names its language has a row for the name; one that does not has its buttons over
			    the top end of the code. */}
			{code?.language ? (
				<div className="chat-markdown-codeblock-header">
					<span className="chat-markdown-codeblock-language">{code.language}</span>
					{actions}
				</div>
			) : (
				actions
			)}
			<CodeBlockContext.Provider value={true}>
				<pre {...props}>
					{coloured ? <code className={`language-${code?.language}`}>{coloured}</code> : children}
				</pre>
			</CodeBlockContext.Provider>
		</div>
	)
}

function MarkdownCode({
	node: _node,
	children,
	[COPY_CODE_PROPERTY]: _copyText,
	...props
}: ComponentPropsWithoutRef<'code'> & {
	node?: unknown
	[COPY_CODE_PROPERTY]?: string
}) {
	const block = useContext(CodeBlockContext)
	const refs = useContext(ResolvedRefsContext)
	const text = typeof children === 'string' ? children : undefined
	const local = !block && text ? refs.get(codeRef(text) ?? '') : undefined
	if (local)
		return (
			<code {...props}>
				<ProjectFileLink hit={local}>{children}</ProjectFileLink>
			</code>
		)
	const url = !block && text && /^https?:\/\/\S+$/.test(text) ? externalWebUrl(text) : undefined
	return <code {...props}>{url ? <MessageLink href={url}>{text}</MessageLink> : children}</code>
}

/** One run of new characters. Its place in the fade is fixed when it is first drawn. */
function FadingRun({ at, children }: { at: number; children?: ReactNode }) {
	// A run drawn again (its block re-made) goes on from where it was instead of starting over.
	const [delay] = useState(() => Math.min(0, at - Date.now()))
	return (
		<span className="reply-run" data-run-at={at} style={{ animationDelay: `${delay}ms` }}>
			{children}
		</span>
	)
}

function MarkdownSpan({
	node: _node,
	children,
	'data-run-at': at,
	...props
}: ComponentPropsWithoutRef<'span'> & { node?: unknown; 'data-run-at'?: number }) {
	if (at === undefined) return <span {...props}>{children}</span>
	return (
		<FadingRun key={at} at={Number(at)}>
			{children}
		</FadingRun>
	)
}

/** A known clock only; source stays explicit in its full-date tooltip. */

function knownMessageTime(time: ChatMessage['time']): boolean {
	return !!time && Number.isFinite(time.at) && time.at >= 0 && time.at <= 8_640_000_000_000_000
}

/** The full time as the clock's tooltip and accessible name say it; undefined when it is unknown. */
export function timeDescription(
	time: ChatMessage['time'],
	role: MessageTimeRole = 'received',
): string | undefined {
	if (!time || !knownMessageTime(time)) return undefined
	return `${role === 'sent' ? 'Sent at' : 'Received at'} ${fullTimeLabel(time.at)}`
}

/** The person's own messages say "Sent at"; every reply and the work behind it says "Received at". */
export type MessageTimeRole = 'sent' | 'received'

/** The wording of a message's time for the sender of that message. */
export function timeRoleOf(from: 'user' | 'assistant'): MessageTimeRole {
	return from === 'user' ? 'sent' : 'received'
}

/** Re-reads the clock each half minute while a time is young enough for its words to change. */
function useRelativeNow(at: number | undefined, on: boolean): number {
	const [now, setNow] = useState(() => Date.now())
	const young = on && at !== undefined && Date.now() - at < 90 * 60_000
	useEffect(() => {
		if (!young) return
		setNow(Date.now())
		const timer = window.setInterval(() => setNow(Date.now()), 30_000)
		return () => window.clearInterval(timer)
	}, [young])
	return now
}

export function MessageTime({
	time,
	focusable = false,
	direction = 'received',
	relative = false,
}: {
	time?: ChatMessage['time']
	focusable?: boolean
	direction?: MessageTimeRole
	/** Reads "Just now" or "Today" and shows the date and clock in a tooltip, as a message footer does. */
	relative?: boolean
}) {
	const [expanded, setExpanded] = useState(false)
	const now = useRelativeNow(time?.at, relative)
	if (!time || !knownMessageTime(time)) return null
	const date = new Date(time.at)
	const label = relative ? relativeTimeLabel(date.getTime(), now) : clockLabel(date.getTime())
	const full = fullTimeLabel(date.getTime())
	const description = timeDescription(time, direction) ?? full
	const hover = messageDateLabel(date.getTime())
	if (relative)
		return (
			<Tooltip>
				<TooltipTrigger
					render={
						focusable ? (
							<button
								type="button"
								className="message-time"
								aria-label={description}
								aria-pressed={expanded}
								onClick={() => setExpanded((value) => !value)}
							/>
						) : (
							<time
								className="message-time"
								dateTime={date.toISOString()}
								aria-label={description}
							/>
						)
					}
				>
					{focusable ? <time dateTime={date.toISOString()}>{expanded ? full : label}</time> : label}
				</TooltipTrigger>
				<TooltipPopup>{hover}</TooltipPopup>
			</Tooltip>
		)
	if (focusable)
		return (
			<button
				type="button"
				className="message-time"
				aria-label={description}
				aria-pressed={expanded}
				title={description}
				onClick={() => setExpanded((value) => !value)}
			>
				<time dateTime={date.toISOString()}>{expanded ? full : label}</time>
			</button>
		)
	return (
		<time
			className="message-time"
			dateTime={date.toISOString()}
			aria-label={description}
			title={description}
		>
			{label}
		</time>
	)
}

/** Clock and reply controls occupy one stable row before being revealed. */
export function MessageFooter({
	time,
	children,
	focusable = false,
	direction = 'received',
}: {
	time?: ChatMessage['time']
	children?: ReactNode
	focusable?: boolean
	direction?: MessageTimeRole
}) {
	const heading = useContext(TurnHeadingContext)
	if (!knownMessageTime(time) && !children) return null
	// A reply's time closes its row, after the buttons; the person's own time leads, before them.
	const clock = <MessageTime time={time} focusable={focusable} direction={direction} relative />
	return (
		<div
			className="message-footer"
			data-footer-side={direction === 'sent' ? 'end' : 'start'}
			role={heading ? 'group' : undefined}
			aria-labelledby={heading}
		>
			{direction === 'sent' && clock}
			{children}
			{direction !== 'sent' && clock}
		</div>
	)
}

export function Message({
	className,
	from,
	...props
}: HTMLAttributes<HTMLDivElement> & { from: 'user' | 'assistant' }) {
	return (
		<div
			data-message-role={from}
			className={cn(
				'pb-4',
				from === 'user'
					? 'group is-user flex flex-col items-end gap-1'
					: 'group group/assistant is-assistant',
				className,
			)}
			{...props}
		/>
	)
}

/** How a document view in the side panel treats links and images that name project files. */
export interface DocumentOptions {
	link(href: string | undefined, children: ReactNode): ReactNode | undefined
	image(src: string | undefined, alt: string | undefined): ReactNode
}

// Streaming updates change the live body, while settled bodies retain their
// parsed tree. Wrapper attributes and inherited theme styling remain live.
// Only a settled reply asks the host which of its links name project files.
export const MarkdownContent = memo(function MarkdownContent({
	text,
	settled = false,
	writing = false,
	done = false,
	document,
	literalHtml,
}: {
	text: string
	settled?: boolean
	/** The reply is being written here: it is drawn in paced runs that fade in. */
	writing?: boolean
	/** The model has finished the message being written. */
	done?: boolean
	document?: DocumentOptions
	/** Show markup written in the text instead of leaving it out. */
	literalHtml?: boolean
}) {
	const [handle] = useState(() => PreviewCardCreateHandle<LinkPreviewPayload>())
	const body = useRef<HTMLDivElement>(null)
	const { text: shown, runs } = useReplyText(text, {
		live: !settled && !document,
		writing: writing && !settled && !document,
		done,
		node: body,
	})
	const refs = useResolvedRefs(shown, settled && !document)
	return (
		<LinkPreviewContext.Provider value={handle}>
			<ResolvedRefsContext.Provider value={refs}>
				<MarkdownBody
					ref={body}
					runs={runs}
					text={shown}
					document={document}
					settled={settled}
					literalHtml={literalHtml}
				/>
			</ResolvedRefsContext.Provider>
			<LinkPreviews handle={handle} />
		</LinkPreviewContext.Provider>
	)
})

/** Opening a card changes only this subtree. */
function LinkPreviews({ handle }: { handle: LinkPreviewHandle }) {
	const route = useContext(LinkRouteContext)
	return (
		<PreviewCard handle={handle}>
			{({ payload }) =>
				payload && (
					<PreviewCardPopup>
						<LinkPreviewCard
							text={payload.text}
							url={payload.url}
							onOpen={(url, click) => {
								handle.close()
								if (route?.(url, click)) return
								void window.namzu?.openExternal?.(url).catch(() => {})
							}}
						/>
					</PreviewCardPopup>
				)
			}
		</PreviewCard>
	)
}

// One component map for every block of a reply (T3 Code's ChatMarkdown keeps its map stable the
// same way), so a settled block's memo is never broken by a fresh object.
const markdownComponents: Components = {
	// Remote media stays inert; web links require the owned main bridge.
	a: ({ node: _node, href, children }) => <MessageLink href={href}>{children}</MessageLink>,
	span: MarkdownSpan,
	pre: MarkdownPre,
	code: MarkdownCode,
	img: ({ alt, src }) => <ReplyImage src={typeof src === 'string' ? src : undefined} alt={alt} />,
	table: ({ node, children }) => <MarkdownTable node={node}>{children}</MarkdownTable>,
}

function documentComponents(document: DocumentOptions): Components {
	return {
		...markdownComponents,
		a: ({ node: _node, href, children }) =>
			document.link(href, children) ?? <MessageLink href={href}>{children}</MessageLink>,
		// Only a document view may show an image, and only one the project itself holds.
		img: ({ alt, src }) => document.image(typeof src === 'string' ? src : undefined, alt),
	}
}

/** The default clean-up of link targets, except that a file URL and a drive path are kept. */
function localLinkTransform(url: string, key?: string, node?: { tagName?: string }): string {
	// A reply's own picture may be a data address of a raster image; nothing else keeps that scheme.
	if (key === 'src' && node?.tagName === 'img' && isDataImage(url)) return url
	return keepsLocalLinkTarget(url) ? url : defaultUrlTransform(url)
}

type RemarkPlugins = NonNullable<ComponentProps<typeof Markdown>['remarkPlugins']>

interface MarkupNode {
	type: string
	value?: string
	children?: MarkupNode[]
}

/** Markup written in a text stays as its characters, where a reply would leave it out. */
function remarkLiteralHtml() {
	return (tree: unknown): void => {
		const remaining = [tree as MarkupNode]
		for (let node = remaining.pop(); node; node = remaining.pop()) {
			// Markup that is a block of its own keeps its lines as code; in a sentence it stays words.
			const flow = ['root', 'blockquote', 'listItem'].includes(node.type)
			for (const child of node.children ?? []) {
				if (child.type === 'html') child.type = flow ? 'code' : 'text'
				else remaining.push(child)
			}
		}
	}
}

interface ElementNode {
	type: string
	tagName?: string
	value?: string
	properties?: Record<string, unknown>
	children?: ElementNode[]
}

/** The blocks of the scripts written right to left, Hebrew to Arabic's presentation forms. */
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/

function holdsRightToLeft(node: ElementNode): boolean {
	if (node.type === 'text') return RIGHT_TO_LEFT.test(node.value ?? '')
	return !!node.children?.some(holdsRightToLeft)
}

/**
 * A list, a quote or a later item of a list takes the direction of its own first letter, so its
 * markers and its bar stand on the side it is read from. What begins a list or a quote is what
 * gives that one its direction, so it takes none of its own. Code inside one stays left to right
 * and does not decide a direction. Paragraphs, headings and cells are handled by the style sheet.
 */
function rehypeDirection() {
	return (tree: unknown): void => {
		const remaining = [{ node: tree as ElementNode, directed: false }]
		for (let next = remaining.pop(); next; next = remaining.pop()) {
			// Whether something stands before the child in what holds it.
			let begun = false
			for (const child of next.node.children ?? []) {
				if (child.type !== 'element') {
					begun ||= child.type === 'text' && child.value?.trim() !== ''
					continue
				}
				const name = child.tagName ?? ''
				const takes = ['ul', 'ol', 'blockquote'].includes(name)
					? !next.directed || begun
					: name === 'li' && next.directed && begun
				begun = true
				// A top-level paragraph or heading written with right-to-left letters takes its direction too, so
				// the space a reply leaves before and after its prose stands on the sides it is read from.
				const prose =
					next.node.type === 'root' && /^(p|h[1-6])$/.test(name) && holdsRightToLeft(child)
				if (takes || prose) child.properties = { ...child.properties, dir: 'auto' }
				else if (next.directed && (name === 'pre' || name === 'code'))
					child.properties = { ...child.properties, dir: 'ltr' }
				// A table takes its direction where it is drawn.
				remaining.push({ node: child, directed: next.directed || takes || name === 'table' })
			}
		}
	}
}

type RehypePlugins = NonNullable<ComponentProps<typeof Markdown>['rehypePlugins']>

const directionPlugins: RehypePlugins = [rehypeDirection]

const MarkdownBlock = memo(function MarkdownBlock({
	text,
	document,
	settled,
	literalHtml,
	fade,
}: {
	text: string
	document?: DocumentOptions
	settled: boolean
	literalHtml?: boolean
	/** The runs of this block still fading (`blockFade`). */
	fade?: string
}) {
	const plugins = useMemo(
		(): RemarkPlugins => [
			remarkGfm,
			...(document ? [remarkFrontmatter] : []),
			...(literalHtml ? [remarkLiteralHtml] : []),
			[remarkCodeCopy, { source: text }],
		],
		[text, document, literalHtml],
	)
	const components = useMemo(
		() => (document ? documentComponents(document) : markdownComponents),
		[document],
	)
	const rehype = useMemo(
		(): RehypePlugins =>
			fade ? [...directionPlugins, [rehypeRunFade, { fade }]] : directionPlugins,
		[fade],
	)
	return (
		<SettledBlockContext.Provider value={settled}>
			<Markdown
				remarkPlugins={plugins}
				rehypePlugins={rehype}
				skipHtml
				components={components}
				urlTransform={localLinkTransform}
			>
				{text}
			</Markdown>
		</SettledBlockContext.Provider>
	)
})

/**
 * A streaming reply is cut at blank lines outside code: a settled block keeps its parsed tree and
 * only the tail is parsed again. A document is parsed whole, because front matter and its
 * relative links belong to the file, not to a block.
 */
export const MarkdownBody = memo(function MarkdownBody({
	ref,
	runs,
	text,
	document,
	split = true,
	settled = false,
	literalHtml,
}: {
	ref?: Ref<HTMLDivElement>
	/** The runs of `text` still fading in. */
	runs?: readonly Run[]
	text: string
	literalHtml?: boolean
	document?: DocumentOptions
	split?: boolean
	settled?: boolean
}) {
	const blocks = useMemo(
		() => (document || !split ? [{ source: text, start: 0 }] : markdownBlocks(text)),
		[text, document, split],
	)
	return (
		<div
			ref={ref}
			className={cn(
				'message-text chat-markdown w-full min-w-0 type-reading text-foreground [overflow-wrap:anywhere] [word-break:break-word]',
				document && 'document-markdown',
			)}
		>
			{blocks.map(({ source: block, start }, index) => (
				<Fragment
					// biome-ignore lint/suspicious/noArrayIndexKey: A block's identity is its position; only the tail grows.
					key={index}
				>
					<MarkdownBlock
						text={block}
						fade={runs && blockFade(runs, start, block.length)}
						document={document}
						literalHtml={literalHtml}
						// Only the tail of a streaming reply can still change; a finished reply, a document and every
						// block before the tail are settled, so their code is coloured once.
						// A block without a fence has nothing to colour, so its prop never changes and its parsed
						// tree is kept when it stops being the tail.
						settled={hasFence(block) && blockIsSettled(index, blocks.length, settled, !!document)}
					/>
				</Fragment>
			))}
		</div>
	)
})

export function MessageContent({
	children,
	className,
	text,
	markdown,
	settled,
	writing,
	done,
	literalHtml,
	...props
}: HTMLAttributes<HTMLDivElement> & {
	/** The reply is being written here. */
	writing?: boolean
	/** The model has finished the message being written. */
	done?: boolean
	/** Show markup written in markdown text instead of leaving it out. */
	literalHtml?: boolean
	text?: string
	markdown?: boolean
	/** The reply has finished streaming, so its file references may be looked up. */
	settled?: boolean
}) {
	return (
		<div
			className={cn(
				'relative min-w-0 group-[.is-user]:max-w-[85%] group-[.is-user]:rounded-xl group-[.is-user]:bg-message group-[.is-user]:p-3 group-[.is-user]:text-message-foreground',
				'group-[.is-assistant]:px-1 group-[.is-assistant]:py-0.5',
				className,
			)}
			{...props}
		>
			{markdown && text !== undefined ? (
				<MarkdownContent
					text={text}
					settled={settled}
					writing={writing}
					done={done}
					literalHtml={literalHtml}
				/>
			) : text !== undefined ? (
				<div className="message-text whitespace-pre-wrap type-reading [overflow-wrap:anywhere]">
					{text}
				</div>
			) : (
				children
			)}
		</div>
	)
}
