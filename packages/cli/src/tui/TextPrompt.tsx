/**
 * A small text prompt for host-owned decisions: one line, or several for a value
 * that is a whole message (`multiline`).
 *
 * This is intentionally not the main composer wearing a different label. A
 * value entered here is never a model prompt, never enters prompt history, and
 * never participates in the follow-up queue. The caller owns the durable side
 * effect; this component owns only an editable buffer and explicit accept or
 * cancel.
 */

import { Box, Text, useWindowSize } from 'ink'
import { useCallback, useRef, useState } from 'react'
import { useInput } from './held-keys.js'

import { fitHints } from './key-hints.js'
import { isAction } from './keymap.js'
import {
	choiceDisplayText,
	choiceDisplayWidth,
	truncateChoiceText,
} from './terminal-choice-text.js'
import { theme } from './theme.js'

export interface TextPromptProps {
	readonly title: string
	readonly placeholder: string
	readonly initialValue?: string
	readonly emptyNotice?: string
	/** Draw the value as dots. For a secret that must not be read off the screen. */
	readonly mask?: boolean
	/** An empty answer is accepted. For an optional step. */
	readonly allowEmpty?: boolean
	/** The value may run over several lines and is handed back exactly as written. */
	readonly multiline?: boolean
	/** What Enter does, in place of "enter save". */
	readonly submitHint?: string
	/** Why an answer cannot be accepted; the text stays for the person to change. */
	readonly validate?: (value: string) => string | undefined
	/** Stay mounted while a higher-priority permission prompt owns the screen. */
	readonly hidden?: boolean
	/** Width available after the parent's padding. */
	readonly columns?: number
	readonly onSubmit: (value: string) => void
	/** `interrupted`: ctrl+c, which leaves the whole flow where Esc goes back one step. */
	readonly onCancel: (interrupted?: boolean) => void
}

const graphemeSegmenter = new Intl.Segmenter(undefined, {
	granularity: 'grapheme',
})

export function previousBoundary(source: string, cursor: number): number {
	let previous = 0
	for (const segment of graphemeSegmenter.segment(source)) {
		if (segment.index >= cursor) break
		previous = segment.index
	}
	return previous
}

export function nextBoundary(source: string, cursor: number): number {
	for (const segment of graphemeSegmenter.segment(source)) {
		const end = segment.index + segment.segment.length
		if (end > cursor) return end
	}
	return source.length
}

export function previousWordBoundary(source: string, cursor: number): number {
	let start = cursor
	while (start > 0) {
		const previous = previousBoundary(source, start)
		if (!/\s/u.test(source.slice(previous, start))) break
		start = previous
	}
	while (start > 0) {
		const previous = previousBoundary(source, start)
		if (/\s/u.test(source.slice(previous, start))) break
		start = previous
	}
	return start
}

/** Rows of a several-line value shown at once. */
const MULTILINE_ROWS = 8

/** The lines of a value with where each starts, and the one the cursor is on. */
function linesOf(value: string, cursor: number) {
	let start = 0
	const lines = value.split('\n').map((text) => {
		const line = { text, start }
		start += text.length + 1
		return line
	})
	let at = 0
	while (at + 1 < lines.length && (lines[at + 1]?.start ?? 0) <= cursor) at += 1
	return { lines, at }
}

/** A viewport around the cursor; source text and its grapheme boundaries stay intact. */
export function visibleInput(source: string, cursor: number, columns: number) {
	const segments = [...graphemeSegmenter.segment(source)].map(({ segment, index }) => ({
		index,
		text: choiceDisplayText(segment),
		width: choiceDisplayWidth(segment),
	}))
	segments.push({ index: source.length, text: ' ', width: 1 })
	const current = Math.max(
		0,
		segments.findIndex(({ index }) => index >= cursor),
	)
	const under = segments[current]!
	if (columns < under.width + 2) {
		return { before: '', under: truncateChoiceText(under.text, columns), after: '' }
	}
	let start = 0
	let end = segments.length
	if (segments.reduce((sum, segment) => sum + segment.width, 0) > columns) {
		// Leave room for both omission markers; share the remaining cells around
		// the cursor, then use spare room on either side at the start or end.
		const available = columns - 2
		let used = under.width
		start = current
		end = current + 1
		while (start > 0 && used + segments[start - 1]!.width <= Math.floor(available / 2)) {
			used += segments[--start]!.width
		}
		while (end < segments.length && used + segments[end]!.width <= available) {
			used += segments[end++]!.width
		}
		while (start > 0 && used + segments[start - 1]!.width <= available) {
			used += segments[--start]!.width
		}
	}
	return {
		before: `${start > 0 ? '…' : ''}${segments
			.slice(start, current)
			.map(({ text }) => text)
			.join('')}`,
		under: under.text,
		after: `${segments
			.slice(current + 1, end)
			.map(({ text }) => text)
			.join('')}${end < segments.length ? '…' : ''}`,
	}
}

export function TextPrompt({
	title,
	placeholder,
	initialValue = '',
	emptyNotice = 'A value is required. Press Esc to cancel.',
	mask = false,
	allowEmpty = false,
	multiline = false,
	validate,
	submitHint,
	hidden = false,
	columns,
	onSubmit,
	onCancel,
}: TextPromptProps) {
	const terminal = useWindowSize()
	const contentWidth = Math.max(1, (columns ?? terminal.columns ?? 80) - 4)
	const inputWidth = Math.max(1, contentWidth - 2)
	const [value, setValueState] = useState(initialValue)
	const valueRef = useRef(initialValue)
	const [cursor, setCursorState] = useState(initialValue.length)
	const cursorRef = useRef(initialValue.length)
	const [notice, setNotice] = useState<string | null>(null)

	const setBuffer = useCallback((next: string, nextCursor = next.length) => {
		valueRef.current = next
		cursorRef.current = nextCursor
		setValueState(next)
		setCursorState(nextCursor)
		setNotice(null)
	}, [])

	const setCursor = useCallback((next: number) => {
		cursorRef.current = next
		setCursorState(next)
	}, [])

	useInput(
		(input, key) => {
			if (key.escape || (key.ctrl && input === 'c')) {
				onCancel(!key.escape)
				return
			}
			const insert = (text: string) => {
				const position = cursorRef.current
				setBuffer(
					valueRef.current.slice(0, position) + text + valueRef.current.slice(position),
					position + text.length,
				)
			}
			if (multiline && isAction('chat:newline', input, key)) {
				insert('\n')
				return
			}
			if (multiline && (key.upArrow || key.downArrow)) {
				const { lines, at } = linesOf(valueRef.current, cursorRef.current)
				const next = lines[at + (key.upArrow ? -1 : 1)]
				if (next) {
					const to =
						next.start + Math.min(cursorRef.current - (lines[at]?.start ?? 0), next.text.length)
					const value = valueRef.current
					// Never between the two halves of one character.
					setCursor(to >= value.length ? value.length : previousBoundary(value, to + 1))
				}
				return
			}
			if (key.return) {
				const submitted = multiline ? valueRef.current : valueRef.current.trim()
				if (submitted.trim().length === 0 && !allowEmpty) {
					setNotice(emptyNotice)
					return
				}
				const refusal = validate?.(submitted)
				if (refusal !== undefined) {
					setNotice(refusal)
					return
				}
				onSubmit(submitted)
				return
			}
			if (key.backspace) {
				const position = cursorRef.current
				const previous = previousBoundary(valueRef.current, position)
				setBuffer(valueRef.current.slice(0, previous) + valueRef.current.slice(position), previous)
				return
			}
			if (key.delete || (key.ctrl && input === 'd')) {
				const position = cursorRef.current
				const next = nextBoundary(valueRef.current, position)
				setBuffer(valueRef.current.slice(0, position) + valueRef.current.slice(next), position)
				return
			}
			if (key.ctrl && input === 'w') {
				const position = cursorRef.current
				const previous = previousWordBoundary(valueRef.current, position)
				setBuffer(valueRef.current.slice(0, previous) + valueRef.current.slice(position), previous)
				return
			}
			if (key.ctrl && input === 'u') {
				const position = cursorRef.current
				setBuffer(valueRef.current.slice(position), 0)
				return
			}
			if (key.leftArrow || (key.ctrl && input === 'b')) {
				setCursor(previousBoundary(valueRef.current, cursorRef.current))
				return
			}
			if (key.rightArrow || (key.ctrl && input === 'f')) {
				setCursor(nextBoundary(valueRef.current, cursorRef.current))
				return
			}
			if (key.home || (key.ctrl && input === 'a')) {
				setCursor(0)
				return
			}
			if (key.end || (key.ctrl && input === 'e')) {
				setCursor(valueRef.current.length)
				return
			}
			if (key.ctrl || key.meta || input.length === 0) return
			// A terminal paste can contain CR or CRLF. A one-line value takes them as the
			// spaces `/rename <name>` would receive; a several-line one keeps its lines.
			insert(multiline ? input.replace(/\r\n?/g, '\n') : input.replace(/[\r\n]+/g, ' '))
		},
		{ isActive: !hidden },
	)

	// Keeping the component mounted is what preserves an in-progress name if a
	// higher-priority permission request briefly takes over the screen.
	if (hidden) return null

	const several = multiline ? linesOf(value, cursor) : undefined
	const first = several
		? Math.max(0, Math.min(several.at - MULTILINE_ROWS + 1, several.lines.length - MULTILINE_ROWS))
		: 0
	const current = several?.lines[several.at]
	const visible = visibleInput(
		mask ? '•'.repeat([...value].length) : (current?.text ?? value),
		mask ? [...value.slice(0, cursor)].length : cursor - (current?.start ?? 0),
		inputWidth,
	)

	return (
		<Box flexDirection="column" borderStyle="round" borderColor={theme.border.focus} paddingX={1}>
			<Text color={theme.accent.user} bold>
				{truncateChoiceText(title, contentWidth)}
			</Text>
			<Box paddingTop={1}>
				<Box width={2} flexShrink={0}>
					<Text color={theme.accent.user}>› </Text>
				</Box>
				{value.length === 0 ? (
					<Text>
						<Text inverse> </Text>
						<Text color={theme.text.muted}>{truncateChoiceText(placeholder, inputWidth - 1)}</Text>
					</Text>
				) : several ? (
					<Box flexDirection="column">
						{several.lines.slice(first, first + MULTILINE_ROWS).map((line, index) =>
							first + index === several.at ? (
								<Text key={line.start}>
									{visible.before}
									<Text inverse>{visible.under}</Text>
									{visible.after}
								</Text>
							) : (
								<Text key={line.start}>{truncateChoiceText(line.text, inputWidth) || ' '}</Text>
							),
						)}
					</Box>
				) : (
					<Text>
						{visible.before}
						<Text inverse>{visible.under}</Text>
						{visible.after}
					</Text>
				)}
			</Box>
			{notice ? (
				<Box paddingTop={1}>
					<Text color={theme.status.warn}>{truncateChoiceText(notice, contentWidth)}</Text>
				</Box>
			) : null}
			<Box paddingTop={1}>
				<Text color={theme.text.muted}>
					{truncateChoiceText(
						fitHints(
							[
								{
									text:
										submitHint ??
										(allowEmpty
											? 'enter skip or continue'
											: mask
												? 'enter continue'
												: 'enter save'),
									rank: 5,
								},
								{ text: 'esc cancel', rank: 5 },
								{ text: 'Ctrl+W delete word', rank: 1 },
							],
							contentWidth,
						),
						contentWidth,
					)}
				</Text>
			</Box>
		</Box>
	)
}
