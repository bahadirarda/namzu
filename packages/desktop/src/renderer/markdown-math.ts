// Formulas of a reply, read before Markdown can take their backslashes, underscores and stars for
// its own marks: `$…$` and `\(…\)` inside a line, `$$…$$` and `\[…\]` as blocks of their own. It
// is a syntax of the Markdown parser, so code, links and lists stay what they are.
import {
	DISPLAY_LIMIT,
	PIPE_STAND_IN,
	asCells,
	bracketSpan,
	breaksDisplay,
	dollarSpan,
	mayBeDisplay,
	mayOpenDisplay,
	oneLineDisplay,
} from './markdown-math-rules.js'

// As much of the parser's own shapes as this syntax uses.
type Code = number | null
type State = (code: Code) => State | undefined
interface Token {
	type: string
}
interface Effects {
	enter(type: string): Token
	exit(type: string): Token
	consume(code: Code): void
	attempt(construct: Construct, ok: State, nok: State): State
}
interface TokenizeContext {
	now(): { line: number; offset: number }
	interrupt?: boolean
	parser: { lazy: Record<number, boolean | undefined> }
}
interface Construct {
	name?: string
	partial?: boolean
	concrete?: boolean
	tokenize(this: TokenizeContext, effects: Effects, ok: State, nok: State): State
}

const DOLLAR = 36
const OPEN_PAREN = 40
const BACKSLASH = 92
const OPEN_SQUARE = 91
const CLOSE_SQUARE = 93
const SPACE = 32
const TAB = -2
const VIRTUAL_SPACE = -1

const lineEnding = (code: Code): boolean => code !== null && code < VIRTUAL_SPACE
const blank = (code: Code): boolean => code === SPACE || code === TAB || code === VIRTUAL_SPACE

/** A line ending after which the block still goes on: not a line a quote or a list let slip in. */
const stillInside: Construct = {
	partial: true,
	tokenize(effects, ok, nok) {
		const lineStart: State = (code) => (this.parser.lazy[this.now().line] ? nok(code) : ok(code))
		return (code) => {
			effects.enter('lineEnding')
			effects.consume(code)
			effects.exit('lineEnding')
			return lineStart
		}
	},
}

/** `$$` or `\]` with nothing but space after it on its line. */
function closingFence(dollars: boolean): Construct {
	return {
		partial: true,
		tokenize(effects, ok, nok) {
			const rest: State = (code) => {
				if (blank(code)) {
					effects.consume(code)
					return rest
				}
				if (code !== null && !lineEnding(code)) return nok(code)
				effects.exit('namzuMathFence')
				return ok(code)
			}
			const second: State = (code) => {
				if (code !== (dollars ? DOLLAR : CLOSE_SQUARE)) return nok(code)
				effects.consume(code)
				return rest
			}
			return (code) => {
				effects.enter('namzuMathFence')
				effects.consume(code)
				return second
			}
		},
	}
}

/** `$$…$$` or `\[…\]` that starts a line. `streaming` also takes one that has not closed yet. */
function displayMath(judged: string, streaming: boolean): Construct {
	return {
		name: 'namzuDisplayMath',
		concrete: true,
		tokenize(effects, ok, nok) {
			let dollars = true
			/** Everything between the fences, and the line of it being read. */
			let content = ''
			let line = ''
			let lines = 0
			let emptyLineBefore = false

			const finish: State = (code) => {
				effects.exit('namzuDisplayMath')
				return ok(code)
			}
			const closed: State = (code) => {
				// One line: it must look like a formula. More lines: the fences have said so already.
				if (lines === 0 ? !oneLineDisplay(content) : !content.trim()) return nok(code)
				return finish(code)
			}
			/** No closing fence: shown as its source while it may still arrive, else it was never math. */
			const unclosed: State = (code) => {
				// A `$$` line still being written is held back whatever it says so far.
				const held = dollars && lines === 0
				if (!streaming || !(held || mayBeDisplay(content))) return nok(code)
				return finish(code)
			}
			const lineDone = (): boolean => {
				if (breaksDisplay(line, emptyLineBefore)) return false
				emptyLineBefore = lines > 0 && !line.trim()
				line = ''
				return true
			}
			const take = (char: string): void => {
				content += char
				line += char
			}
			const between: State = (code) => {
				if (code === null) return unclosed(code)
				if (content.length > DISPLAY_LIMIT) return nok(code)
				if (lineEnding(code)) {
					if (lines > 0 && !lineDone()) return nok(code)
					if (lines === 0) line = ''
					lines++
					return effects.attempt(stillInside, afterEnding, unclosed)(code)
				}
				effects.enter('namzuMathData')
				return data(code)
			}
			const afterEnding: State = (code) => {
				content += '\n'
				return between(code)
			}
			const data: State = (code) => {
				if (code === null || lineEnding(code)) {
					effects.exit('namzuMathData')
					return between(code)
				}
				// `\$` is a dollar sign of the formula itself.
				const closing = code === (dollars ? DOLLAR : BACKSLASH)
				if (closing && !(dollars && /(?<!\\)(?:\\\\)*\\$/.test(line))) {
					effects.exit('namzuMathData')
					return effects.attempt(closingFence(dollars), closed, notClosing)(code)
				}
				return plain(code)
			}
			const plain: State = (code) => {
				effects.consume(code)
				if (code === null) return undefined
				if (code >= 0) take(String.fromCharCode(code))
				else if (code === TAB) take('\t')
				return data
			}
			const notClosing: State = (code) => {
				if (code === DOLLAR) {
					// Half of the closing mark, still on its way. A dollar display holds no other bare one.
					if (!streaming || this.now().offset !== judged.length - 1) return nok(code)
					effects.enter('namzuMathData')
					effects.consume(code)
					take('$')
					return data
				}
				effects.enter('namzuMathData')
				effects.consume(code)
				take('\\')
				return escaped
			}
			const escaped: State = (code) => {
				if (code === null || lineEnding(code)) return data(code)
				return plain(code)
			}
			const second: State = (code) => {
				if (code !== (dollars ? DOLLAR : OPEN_SQUARE)) return nok(code)
				effects.consume(code)
				effects.exit('namzuMathFence')
				return between
			}
			return (code) => {
				if (code !== DOLLAR && code !== BACKSLASH) return nok(code)
				dollars = code === DOLLAR
				const at = this.now().offset
				if (judged.charCodeAt(at + 1) !== (dollars ? DOLLAR : OPEN_SQUARE)) return nok(code)
				if (!mayOpenDisplay(judged, at, dollars, streaming)) return nok(code)
				effects.enter('namzuDisplayMath')
				effects.enter('namzuMathFence')
				effects.consume(code)
				return second
			}
		},
	}
}

/** `$…$` or `\(…\)` inside a line, judged against the source around it. */
function inlineMath(judged: string, streaming: boolean): Construct {
	return {
		name: 'namzuInlineMath',
		tokenize(effects, ok, nok) {
			let end = 0
			const take: State = (code) => {
				if (this.now().offset >= end) {
					effects.exit('namzuInlineMath')
					return ok(code)
				}
				if (code === null || lineEnding(code)) return nok(code)
				effects.consume(code)
				return take
			}
			return (code) => {
				const at = this.now().offset
				const span = code === DOLLAR ? dollarSpan(judged, at) : bracketSpan(judged, at, streaming)
				// While the reply is written, a dollar sign that closes on its very last character may be
				// the first of two, or a price with more of it to come.
				if (!span || (streaming && code === DOLLAR && span.end === judged.length)) return nok(code)
				if (code === BACKSLASH && judged.charCodeAt(at + 1) !== OPEN_PAREN) return nok(code)
				end = span.end
				effects.enter('namzuInlineMath')
				return take
			}
		},
	}
}

interface MathNode {
	type: string
	value: string
	data?: Record<string, unknown>
}

interface Compiler {
	enter(node: MathNode, token: Token): void
	exit(token: Token): void
	buffer(): void
	resume(): string
	sliceSerialize(token: Token): string
	stack: MathNode[]
	data: Record<string, unknown>
	config: {
		enter: { data: (this: Compiler, token: Token) => void }
		exit: { data: (this: Compiler, token: Token) => void }
	}
}

/**
 * A table cell writes a pipe as `\|`, which in TeX is also the bar of a norm. A norm's two stand in
 * the same pair of brackets; one without a partner there is a pipe.
 */
function cellPipes(tex: string): string {
	const alone = (part: string) =>
		(part.split('\\|').length - 1) % 2 === 1 ? part.replaceAll('\\|', '|') : part
	return alone(tex.replace(/\([^()]*\)/g, alone))
}

/** A formula as the tree carries it: a `code` element that says it is one and keeps its source. */
function describe(
	node: MathNode,
	written: string,
	display: boolean,
	open: boolean,
	guarded: boolean,
): void {
	const stoodIn = guarded && node.value.includes(PIPE_STAND_IN)
	let value = stoodIn ? node.value.replaceAll(PIPE_STAND_IN, '|') : node.value
	const source = guarded ? written.replaceAll(PIPE_STAND_IN, '|') : written
	if (stoodIn && node.value.includes(`\\${PIPE_STAND_IN}`)) value = cellPipes(value)
	node.value = value
	node.data = {
		hName: 'code',
		hProperties: {
			dataMath: display ? 'display' : 'inline',
			dataMathSource: source,
			...(open ? { dataMathOpen: 'true' } : {}),
		},
		hChildren: [{ type: 'text', value }],
	}
}

const mathFromMarkdown = (guarded: boolean) => ({
	enter: {
		namzuDisplayMath(this: Compiler, token: Token) {
			this.enter({ type: 'namzuMath', value: '' }, token)
			this.data.namzuFences = 0
			this.buffer()
		},
		namzuInlineMath(this: Compiler, token: Token) {
			this.enter({ type: 'namzuMath', value: '' }, token)
		},
		namzuMathData(this: Compiler, token: Token) {
			this.config.enter.data.call(this, token)
		},
	},
	exit: {
		namzuMathData(this: Compiler, token: Token) {
			this.config.exit.data.call(this, token)
		},
		namzuMathFence(this: Compiler) {
			this.data.namzuFences = Number(this.data.namzuFences) + 1
		},
		namzuDisplayMath(this: Compiler, token: Token) {
			const value = this.resume().replace(/^(?:\r?\n)+|(?:\r?\n)+$/g, '')
			const node = this.stack[this.stack.length - 1] as MathNode
			node.value = value.trim()
			const source = this.sliceSerialize(token).replace(/[ \t\r\n]+$/, '')
			describe(node, source, true, this.data.namzuFences !== 2, guarded)
			this.exit(token)
		},
		namzuInlineMath(this: Compiler, token: Token) {
			const source = this.sliceSerialize(token)
			const node = this.stack[this.stack.length - 1] as MathNode
			const bracket = source.startsWith('\\(')
			const open = bracket && !source.endsWith('\\)')
			node.value = bracket ? source.slice(2, open ? undefined : -2) : source.slice(1, -1)
			describe(node, source, false, open, guarded)
			this.exit(token)
		},
	},
})

interface TreeNode {
	value?: unknown
	url?: unknown
	alt?: unknown
	title?: unknown
	children?: TreeNode[]
}

/** Puts back every pipe `guardTablePipes` stood in for, wherever it did not end up in a formula. */
function restorePipes(tree: unknown): void {
	const remaining = [tree as TreeNode]
	for (let node = remaining.pop(); node; node = remaining.pop()) {
		for (const key of ['value', 'url', 'alt', 'title'] as const) {
			const text = node[key]
			if (typeof text === 'string' && text.includes(PIPE_STAND_IN))
				node[key] = text.replaceAll(PIPE_STAND_IN, '|')
		}
		for (const child of node.children ?? []) remaining.push(child)
	}
}

export interface MathOptions {
	/** The text handed to the parser, as `guardTablePipes` left it. */
	source: string
	/** `guardTablePipes` changed it, so its stand-ins are to be put back. */
	guarded?: boolean
	/** More of this text is still to come, so a formula that has not closed is shown as source. */
	streaming?: boolean
}

/** The remark plugin. It adds formulas to the syntax and marks them for the reply's components. */
export function remarkMathSpans(
	this: { data(): object },
	{ source, guarded = false, streaming = false }: MathOptions,
) {
	const text = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source
	const judged = asCells(text, guarded)
	const inline = inlineMath(judged, streaming)
	const display = displayMath(judged, streaming)
	const data = this.data() as {
		micromarkExtensions?: unknown[]
		fromMarkdownExtensions?: unknown[]
	}
	data.micromarkExtensions = [
		...(data.micromarkExtensions ?? []),
		{
			flow: { [DOLLAR]: display, [BACKSLASH]: display },
			text: { [DOLLAR]: inline, [BACKSLASH]: inline },
		},
	]
	data.fromMarkdownExtensions = [...(data.fromMarkdownExtensions ?? []), mathFromMarkdown(guarded)]
	return guarded ? (tree: unknown) => restorePipes(tree) : undefined
}

/** Whether a text can hold a formula at all, so that one without stays on the plain path. */
export function mayHoldMath(text: string): boolean {
	return text.includes('$') || text.includes('\\(') || text.includes('\\[')
}
