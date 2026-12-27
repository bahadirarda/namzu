import { useContext, useId, useState } from 'react'
import { withScratchLabel } from '../shared/conversation-files.js'
import {
	ActivityActionsContext,
	BackgroundJobsContext,
	BackgroundWorkContext,
} from './activity-actions.js'
import { useHighlightedCode } from './chat-code.js'
import { CopyButton } from './copy-button.js'
import { SavedToolOutputPane } from './saved-tool-output.js'
import { useScrollEdges } from './scroll-edges.js'
import {
	type ShellCellData,
	type ShellOutputWindow,
	liveShellRows,
	shellCellRows,
	shellOutputClipped,
} from './shell-cell.js'
import { useOutputFollow } from './task-output.js'
import { OutputText } from './tool-output-view.js'
import { plainTerminalText } from './tool-output.js'
import { useTranscriptDetail } from './transcript-detail.js'
import { Button } from './ui/button.js'
import './shell-cell.css'

const HIGHLIGHT_LIMIT = 4000

/**
 * The input of a command step: the command line on a dark box behind a prompt, coloured when the
 * highlighter is ready, with its own scroll past about ten lines. The prompt is not part of the text.
 */
export function CommandInput({ command, shell }: { command: string; shell?: 'powershell' }) {
	// A pasted script of many kilobytes stays plain text: colouring it would hold the renderer for nothing.
	// The conversation's own folder reads as `scratch`; the whole command is the tooltip and what Copy copies.
	const shown = withScratchLabel(command)
	const coloured = useHighlightedCode(
		shown,
		shell === 'powershell' ? 'powershell' : 'bash',
		shown.length <= HIGHLIGHT_LIMIT,
	)
	const label = shell === 'powershell' ? 'PowerShell command' : 'Command'
	return (
		<div className="command-input" data-command-input>
			<pre
				className="command-input-text"
				// biome-ignore lint/a11y/noNoninteractiveTabindex: a long command is scrolled by keyboard
				tabIndex={0}
				aria-label={label}
				title={shown === command ? undefined : command}
			>
				<span className="command-input-prompt" aria-hidden="true">
					{shell === 'powershell' ? 'PS> ' : '$ '}
				</span>
				<code>{coloured ?? shown}</code>
			</pre>
			<CopyButton className="command-input-copy" label="Copy command" text={command} />
		</div>
	)
}

/** A finished command's output under its row: first lines, errors in the error colour, how it ended once. */
export function ShellCell({
	cell,
	output,
	initiallyExpanded = false,
	turnId,
	callId,
	structured = false,
	running = false,
}: {
	cell: ShellCellData
	output?: ShellOutputWindow
	initiallyExpanded?: boolean
	turnId?: string
	callId?: string
	/** A step opened as input and output: the command box, the exit code line, then everything it printed. */
	structured?: boolean
	/** The command has not ended: the box says so above what it has printed. */
	running?: boolean
}) {
	// The person's own Show more or Show less; untouched, the most detailed view level shows it all.
	const [chosen, setExpanded] = useState<boolean>()
	const everything = useTranscriptDetail() === 'everything'
	const expanded = chosen ?? (initiallyExpanded || everything)
	const [saved, setSaved] = useState(false)
	const read = useContext(ActivityActionsContext)?.readSavedOutput
	// A failed command opens at its end, where the reason is; a live one follows what it prints.
	const scroll = useOutputFollow(
		output?.sequence,
		output !== undefined || (structured && cell.failed),
	)

	const id = useId()
	const openBackground = useContext(BackgroundWorkContext)
	const jobs = useContext(BackgroundJobsContext)
	const job = cell.jobId && jobs?.known ? jobs.jobs.find((row) => row.id === cell.jobId) : undefined
	const shown = structured || expanded
	// What history did not keep in the row may still be read from the saved output.
	const readable = !output && (shellOutputClipped(cell) || cell.unsaved) && read && turnId && callId
	const elsewhere = Boolean(cell.unsaved && readable)
	const shownRows = output
		? liveShellRows(output)
		: shellCellRows(elsewhere ? { ...cell, unsaved: undefined } : cell, shown, job)
	// A stream ends with a newline; its empty last line is not a line of output.
	const trimmed = [...shownRows.lines]
	while (structured && trimmed.length > 0 && trimmed[trimmed.length - 1]?.text.trim() === '')
		trimmed.pop()
	const rows = { ...shownRows, lines: trimmed }
	// Only a preview that leaves lines out has something to open and close.
	const canFold = !output && !structured && shellCellRows(cell, false, job).hidden > 0
	// With a code of its own the output stays one colour: the code says it failed, a traceback is just text.
	const exitLine = structured && cell.exitCode !== undefined
	// A command still running has not ended with no output.
	const note =
		running || (exitLine && rows.note === cell.status) || (elsewhere && rows.note === '(No output)')
			? undefined
			: rows.note
	const clipped = shellOutputClipped(cell)
	const visible = rows.lines
		.filter((line) => line.tone !== 'gap')
		.map((line) => plainTerminalText(line.text))
		.join('\n')
	const error =
		rows.lines
			.filter((line) => line.tone === 'err')
			.map((line) => plainTerminalText(line.text))
			.join('\n') || cell.status
	const copies = (
		<>
			{visible && (
				<CopyButton
					className={structured ? 'command-output-copy' : 'tool-copy-action'}
					label="Copy output"
					description={clipped || rows.hidden > 0 || output ? 'Copy visible output' : undefined}
					text={visible}
				/>
			)}
			{cell.failed && error && !structured && (
				<CopyButton className="tool-copy-action" label="Copy error" text={error} />
			)}
		</>
	)
	const canRead = readable
	const edges = useScrollEdges(scroll.ref, visible)
	return (
		<div
			className="shell-cell"
			data-shell-cell
			data-structured={structured || undefined}
			data-failed={cell.failed || undefined}
		>
			{structured && cell.command && <CommandInput command={cell.command} shell={cell.shell} />}
			{structured && (exitLine || visible) && (
				<div className="command-output-head" data-command-output-head>
					{exitLine ? (
						<p
							className="command-exit"
							data-exit-code={cell.exitCode}
							data-failed={cell.exitCode !== 0 ? true : undefined}
						>
							Exit code {cell.exitCode}
						</p>
					) : (
						<p className="command-exit">Output</p>
					)}
					{copies}
				</div>
			)}
			{rows.lines.length > 0 && (
				<div className={structured ? 'command-output' : 'shell-cell-plain'}>
					<pre
						className="shell-cell-output"
						id={id}
						{...scroll}
						data-more-above={edges.above || undefined}
						data-more-below={edges.below || undefined}
						aria-label="Command output"
						// biome-ignore lint/a11y/noNoninteractiveTabindex: the output can be scrolled by keyboard
						tabIndex={0}
					>
						{rows.lines.map((line, index) => (
							<span
								// biome-ignore lint/suspicious/noArrayIndexKey: lines are positional and never reordered
								key={index}
								className={`shell-cell-line shell-cell-${exitLine && line.tone === 'err' ? 'out' : line.tone}`}
							>
								{line.tone === 'gap' ? line.text : <OutputText text={line.text} />}
								{'\n'}
							</span>
						))}
					</pre>
				</div>
			)}
			<p
				className="shell-cell-foot"
				data-empty={
					structured && !note && !rows.extraNote && !canRead && !cell.background ? true : undefined
				}
			>
				{note && (
					<span className={`shell-cell-note shell-cell-${rows.noteTone ?? 'dim'}`}>{note}</span>
				)}
				{rows.extraNote && <span className="shell-cell-note shell-cell-dim">{rows.extraNote}</span>}
				{canFold && (
					<button
						type="button"
						className="shell-cell-more"
						aria-expanded={expanded}
						aria-controls={id}
						onClick={() => setExpanded(!expanded)}
					>
						{expanded
							? 'Show less'
							: `+${rows.hidden.toLocaleString('en')} ${rows.hidden === 1 ? 'line' : 'lines'}`}
					</button>
				)}
				{canRead && (
					<Button variant="ghost-muted" size="xs" onClick={() => setSaved(true)}>
						Open saved output
					</Button>
				)}
				{cell.command && !structured && (
					<CopyButton className="tool-copy-action" label="Copy command" text={cell.command} />
				)}
				{!structured && copies}
				{cell.background && openBackground && (
					<Button
						variant="ghost-muted"
						size="xs"
						onClick={() => openBackground(cell.jobId ? { id: cell.jobId } : undefined)}
					>
						See it
					</Button>
				)}
			</p>
			{canRead && saved && (
				<SavedToolOutputPane
					read={(offset) => read(turnId, callId, offset)}
					close={() => setSaved(false)}
				/>
			)}
		</div>
	)
}
