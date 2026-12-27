/**
 * The terminal's own title, so a tab or window says what the conversation is.
 *
 * Written as OSC 0, which sets both the window title and the icon name. The
 * text is the conversation's name when a person gave it one, else the title
 * the small model wrote, else the product name; a glyph before it shows
 * whether a turn is running. While a question waits for the person the title
 * says so instead, before the name, with a mark that blinks. The title is
 * reset when the interface closes, so the shell's own title comes back.
 *
 * `/title` may choose other words ({@link TerminalTitleInput.chosen}); what
 * waits for the person and what uses their computer is said all the same.
 *
 * `NAMZU_DISABLE_TERMINAL_TITLE` turns every write off. Nothing is written to
 * a stream that is not a terminal.
 */

/** What the title says before a conversation has a name. */
export const DEFAULT_TERMINAL_TITLE = 'Namzu'
/** Before the title while the interface waits for input. */
export const IDLE_TITLE_GLYPH = '✳'
/** Before the title while a turn runs. */
export const BUSY_TITLE_GLYPH = '◐'
/** The two glyphs a running turn alternates between. */
export const BUSY_TITLE_FRAMES: readonly string[] = [BUSY_TITLE_GLYPH, '◑']
/** How long each frame shows while the terminal has focus. */
export const TITLE_ANIMATION_MS = 960
/** Before the title while a question waits for the person. */
export const WAITING_TITLE_MARK = '●'
/** The mark's other blink phase. */
export const WAITING_TITLE_MARK_OFF = '○'
/** What the title says while a question waits, between the mark and the name. */
export const WAITING_TITLE_WORDS = 'Waiting for you'
/** Longest name put in a title. */
const TITLE_NAME_MAX = 100

const OSC_SET_TITLE_AND_ICON = '\u001b]0;'
const BEL = '\u0007'

/** Control characters would end the sequence early or move the cursor. */
function printable(text: string): string {
	return (
		text
			// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is removed
			.replace(/[\u0000-\u001f\u007f-\u009f]+/gu, ' ')
			.replace(/\s+/gu, ' ')
			.trim()
	)
}

export interface TerminalTitleInput {
	/** The name a person gave the conversation. */
	readonly named?: string | undefined
	/** The title the small model wrote. */
	readonly generated?: string | undefined
	/** A turn is running. */
	readonly busy: boolean
	/** A computer-use run is going on: the title says so (the person may be in another window). */
	readonly computer?: boolean | undefined
	/** Which busy frame to show; counted up by the animation, any whole number. */
	readonly frame?: number | undefined
	/** A question waits for the person: said before the name, whatever the turn is doing. */
	readonly waiting?: boolean | undefined
	/** The waiting mark is in its other blink phase. */
	readonly blinkOff?: boolean | undefined
	/**
	 * What the person ticked, in order, in place of the glyph and the name: texts, and the
	 * moving mark where `activity` stands.
	 */
	readonly chosen?: readonly (string | { readonly activity: true })[] | undefined
}

/** The ticked items joined; the moving mark needs no bar on either side. */
export function titleFromItems(
	chosen: NonNullable<TerminalTitleInput['chosen']>,
	glyph: string | undefined,
): string {
	let text = ''
	let afterMark = false
	for (const item of chosen) {
		const mark = typeof item !== 'string'
		const part = mark ? glyph : printable(item)
		if (!part) continue
		text = text ? `${text}${mark || afterMark ? ' ' : ' | '}${part}` : part
		afterMark = mark
	}
	return text
}

/**
 * Whether the busy glyph moves: only while a turn is working (not while it
 * waits on a permission), the terminal has not reported losing focus, and no
 * terminal multiplexer (`TMUX`, `STY`, `ZELLIJ`) would redraw its tab on every
 * change. A stopped animation keeps the frame it stopped on.
 */
export function titleAnimates(input: {
	readonly working: boolean
	readonly focused: boolean
	readonly env: Readonly<Record<string, string | undefined>>
}): boolean {
	return input.working && input.focused && !underMultiplexer(input.env)
}

/** A terminal multiplexer is hosting this terminal. */
export function underMultiplexer(env: Readonly<Record<string, string | undefined>>): boolean {
	return Boolean(env.TMUX || env.STY || env.ZELLIJ)
}

/** The title text for the current state: name, else generated title, else the product name. */
export function terminalTitleText(input: TerminalTitleInput): string {
	const name = [input.named, input.generated, DEFAULT_TERMINAL_TITLE]
		.map((candidate) => printable(candidate ?? ''))
		.find((candidate) => candidate.length > 0) as string
	const shown = name.length > TITLE_NAME_MAX ? `${name.slice(0, TITLE_NAME_MAX - 1)}…` : name
	const frames = BUSY_TITLE_FRAMES.length
	const glyph = input.busy
		? (BUSY_TITLE_FRAMES[(((input.frame ?? 0) % frames) + frames) % frames] ?? BUSY_TITLE_GLYPH)
		: IDLE_TITLE_GLYPH
	const waiting = input.waiting
		? `${input.blinkOff ? WAITING_TITLE_MARK_OFF : WAITING_TITLE_MARK} ${WAITING_TITLE_WORDS} ·`
		: undefined
	let words: string
	if (input.chosen) {
		// The waiting mark takes the moving mark's place.
		const items =
			titleFromItems(input.chosen, waiting ? undefined : glyph) || DEFAULT_TERMINAL_TITLE
		words = waiting ? `${waiting} ${items}` : items
	} else words = `${waiting ?? glyph} ${shown}`
	return input.computer ? `${words} · using your computer` : words
}

/** Whether a title one of our sessions wrote says it waits for the person. */
export function isWaitingTitle(title: string | undefined): boolean {
	return [WAITING_TITLE_MARK, WAITING_TITLE_MARK_OFF].some((mark) =>
		title?.startsWith(`${mark} ${WAITING_TITLE_WORDS} `),
	)
}

export function setTerminalTitleSequence(text: string): string {
	return `${OSC_SET_TITLE_AND_ICON}${printable(text)}${BEL}`
}

/** An empty title: the terminal goes back to its own. */
export const RESET_TERMINAL_TITLE_SEQUENCE = `${OSC_SET_TITLE_AND_ICON}${BEL}`

export function terminalTitleEnabled(
	env: Readonly<Record<string, string | undefined>>,
	isTTY: boolean | undefined,
): boolean {
	if (isTTY !== true) return false
	const off = env.NAMZU_DISABLE_TERMINAL_TITLE
	return off === undefined || off === '' || off === '0' || off.toLowerCase() === 'false'
}
