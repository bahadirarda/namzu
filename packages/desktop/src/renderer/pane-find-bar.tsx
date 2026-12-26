import { ChevronDownIcon, ChevronRightIcon, ChevronUpIcon, XIcon } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Button } from './ui/button.js'
import './conversation-find.css'
import './pane-find.css'

/** Where the bar of a pane stands: over its top corner, whatever the pane has scrolled to. */
export function PaneFindAnchor({ children }: { children: ReactNode }) {
	return <div className="pane-find-anchor">{children}</div>
}

export interface Replacing {
	/** Puts the words in place of the match the person is on. */
	one(replacement: string): void
	all(replacement: string): void
}

/** Find in one pane, in the shape of the conversation's own. */
export function PaneFindBar({
	label,
	query,
	onQuery,
	status,
	count,
	ask,
	onStep,
	onClose,
	replace,
}: {
	/** "Find in changes", "Find in file". */
	label: string
	query: string
	onQuery: (query: string) => void
	/** "2 of 5", "No results", or nothing yet. */
	status: string
	count: number
	/** Raised each time Find is asked for, which puts the keyboard back in the box. */
	ask: number
	onStep: (direction: 1 | -1) => void
	onClose: () => void
	/** Offered where the words can be written: a file being edited. */
	replace?: Replacing
}) {
	const input = useRef<HTMLInputElement>(null)
	const [replacing, setReplacing] = useState(false)
	const [replacement, setReplacement] = useState('')
	// biome-ignore lint/correctness/useExhaustiveDependencies: asked again is what selects the words.
	useEffect(() => {
		input.current?.focus()
		input.current?.select()
	}, [ask])
	return (
		<form
			className="conversation-find pane-find"
			aria-label={label}
			data-find-skip
			onSubmit={(event) => {
				event.preventDefault()
				onStep(1)
			}}
			onKeyDown={(event) => {
				if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
					event.preventDefault()
					event.stopPropagation()
					onClose()
				}
			}}
		>
			<div className="pane-find-row">
				{replace && (
					<Button
						type="button"
						variant="ghost-muted"
						size="icon-xs"
						aria-label="Replace"
						aria-expanded={replacing}
						onClick={() => setReplacing(!replacing)}
					>
						{replacing ? (
							<ChevronDownIcon aria-hidden="true" />
						) : (
							<ChevronRightIcon aria-hidden="true" />
						)}
					</Button>
				)}
				<input
					ref={input}
					type="search"
					aria-label={label}
					placeholder={`${label}…`}
					spellCheck={false}
					autoComplete="off"
					value={query}
					onChange={(event) => onQuery(event.target.value)}
					onKeyDown={(event) => {
						if (event.nativeEvent.isComposing) {
							if (event.key === 'Enter') event.preventDefault()
							return
						}
						if (event.key === 'Enter' && event.shiftKey) {
							event.preventDefault()
							onStep(-1)
						}
					}}
				/>
				<output className="conversation-find-count" aria-live="polite">
					{status}
				</output>
				<Button
					type="button"
					variant="ghost-muted"
					size="icon-xs"
					aria-label="Previous match"
					disabled={!count}
					onClick={() => onStep(-1)}
				>
					<ChevronUpIcon aria-hidden="true" />
				</Button>
				<Button
					type="submit"
					variant="ghost-muted"
					size="icon-xs"
					aria-label="Next match"
					disabled={!count}
				>
					<ChevronDownIcon aria-hidden="true" />
				</Button>
				<Button
					type="button"
					variant="ghost-muted"
					size="icon-xs"
					aria-label="Close find"
					onClick={onClose}
				>
					<XIcon aria-hidden="true" />
				</Button>
			</div>
			{replace && replacing && (
				<div className="pane-find-row">
					<input
						type="text"
						aria-label="Replace with"
						placeholder="Replace with"
						spellCheck={false}
						autoComplete="off"
						value={replacement}
						onChange={(event) => setReplacement(event.target.value)}
						onKeyDown={(event) => {
							if (event.key !== 'Enter') return
							event.preventDefault()
							if (!event.nativeEvent.isComposing) replace.one(replacement)
						}}
					/>
					<Button
						type="button"
						variant="outline"
						size="xs"
						disabled={!count}
						onClick={() => replace.one(replacement)}
					>
						Replace
					</Button>
					<Button
						type="button"
						variant="outline"
						size="xs"
						disabled={!count}
						onClick={() => replace.all(replacement)}
					>
						Replace all
					</Button>
				</div>
			)}
		</form>
	)
}

/** "12" or "12:4": the line and, when given, the column. */
export function readLineAsk(value: string): { line: number; column?: number } | null {
	const match = /^(\d+)\s*(?::\s*(\d*))?$/.exec(value.trim())
	if (!match) return null
	const [, line, column] = match
	return { line: Number(line), column: column ? Number(column) : undefined }
}

export function GoToLineBar({
	line,
	lines,
	ask,
	onGo,
	onClose,
}: {
	/** The line the keyboard is on now. */
	line: number
	lines: number
	ask: number
	onGo: (line: number, column?: number) => void
	/** `returning` when the keyboard should go back where it was. */
	onClose: (returning: boolean) => void
}) {
	const [value, setValue] = useState('')
	const input = useRef<HTMLInputElement>(null)
	// biome-ignore lint/correctness/useExhaustiveDependencies: asked again is what selects the words.
	useEffect(() => {
		input.current?.focus()
		input.current?.select()
	}, [ask])
	const read = readLineAsk(value)
	const valid = read && read.line >= 1 && read.line <= lines ? read : null
	const invalid = value.trim().length > 0 && !valid
	return (
		<form
			className="conversation-find pane-find"
			aria-label="Go to line controls"
			data-find-skip
			onSubmit={(event) => {
				event.preventDefault()
				if (valid) onGo(valid.line, valid.column)
			}}
			onKeyDown={(event) => {
				if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
					event.preventDefault()
					event.stopPropagation()
					onClose(true)
				}
			}}
			onBlur={(event) => {
				// Gone elsewhere: the bar goes too.
				if (
					document.hasFocus() &&
					!(event.relatedTarget && event.currentTarget.contains(event.relatedTarget))
				)
					onClose(false)
			}}
		>
			<div className="pane-find-row">
				<input
					ref={input}
					type="text"
					inputMode="numeric"
					aria-label="Go to line"
					aria-invalid={invalid || undefined}
					placeholder="Line, or line:column"
					spellCheck={false}
					autoComplete="off"
					value={value}
					onChange={(event) => setValue(event.target.value)}
				/>
				<span className="conversation-find-count" aria-live="polite">
					{invalid ? `Type a line number from 1 to ${lines}` : `${line} of ${lines}`}
				</span>
				<Button
					type="button"
					variant="ghost-muted"
					size="icon-xs"
					aria-label="Close go to line bar"
					onMouseDown={(event) => event.preventDefault()}
					onClick={() => onClose(true)}
				>
					<XIcon aria-hidden="true" />
				</Button>
			</div>
		</form>
	)
}
