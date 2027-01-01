/**
 * What a reply's code box adds for a line that can be run: its button, and the output under the box.
 * Nothing here runs anything by itself; the person presses.
 */
import { createContext, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type { CommandShell } from '../shared/command-marks.js'
import { commandRuns } from './command-runs.js'
import { LoaderCircleIcon, PlayIcon, SquareIcon, TerminalIcon } from './icons.js'
import type { ReplyCommand } from './run-command.js'
import { Button } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'

export interface CommandRunner {
	/** The conversation on screen; what is run from it belongs to it. */
	conversation: string
	/** The shell a line would run in. */
	shell: CommandShell
	run(key: string, command: string): void
	/** Interrupt the program the run's terminal has in front. */
	stop(tabId: string): void
	/** Bring the run's terminal into view. */
	show(tabId: string): void
}

export const RunCommandContext = createContext<CommandRunner | null>(null)

function useCommandRun(key: string) {
	const read = () => commandRuns.get(key)
	return useSyncExternalStore(commandRuns.subscribe, read, read)
}

export function RunButton({
	runner,
	runKey,
	command,
}: {
	runner: CommandRunner
	runKey: string
	command: ReplyCommand
}) {
	const run = useCommandRun(runKey)
	const read = () => commandRuns.busy(runner.conversation)
	const busy = useSyncExternalStore(commandRuns.subscribe, read, read)
	const running = run?.running === true
	const refused = running
		? undefined
		: command.blocked
			? 'This line is not written for PowerShell'
			: busy
				? 'Another command is still running'
				: undefined
	const label = running ? 'Stop command' : 'Run in a new terminal'
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<Button
						size="icon-xs"
						variant="ghost-muted"
						className="command-run size-6"
						aria-label={label}
						data-running={running || undefined}
						disabled={refused !== undefined}
						onClick={() => (running ? runner.stop(run.tabId) : runner.run(runKey, command.command))}
						// A held key presses once: each repeat would open another shell.
						onKeyDown={(event) => {
							if (event.repeat && (event.key === 'Enter' || event.key === ' '))
								event.preventDefault()
						}}
					/>
				}
			>
				{running ? (
					<>
						<LoaderCircleIcon className="command-run-busy animate-spin" aria-hidden="true" />
						<SquareIcon className="command-run-stop" aria-hidden="true" />
					</>
				) : (
					<PlayIcon aria-hidden="true" />
				)}
			</TooltipTrigger>
			<TooltipPopup>{refused ?? label}</TooltipPopup>
		</Tooltip>
	)
}

/** The output under a box whose line was run: there once it has printed or ended. */
export function CommandOutput({ runner, runKey }: { runner: CommandRunner; runKey: string }) {
	const run = useCommandRun(runKey)
	const box = useRef<HTMLPreElement>(null)
	// It follows new lines until the person scrolls back up.
	const following = useRef(true)
	const output = run?.output
	useLayoutEffect(() => {
		const element = box.current
		if (element && output !== undefined && following.current)
			element.scrollTop = element.scrollHeight
	}, [output])
	if (!run || (run.running && !run.output)) return null
	return (
		<div className="command-output">
			{run.output ? (
				<pre
					ref={box}
					className="command-output-text"
					// biome-ignore lint/a11y/noNoninteractiveTabindex: long output is scrolled by keyboard.
					tabIndex={0}
					aria-label="Command output"
					onScroll={(event) => {
						const element = event.currentTarget
						following.current = element.scrollHeight - element.scrollTop - element.clientHeight < 4
					}}
				>
					{run.output}
				</pre>
			) : (
				!run.lost && <p className="command-output-empty">No output</p>
			)}
			{run.lost && (
				<p className="command-output-lost">The terminal went away before the command finished.</p>
			)}
			{!run.closed && (
				<Tooltip>
					<TooltipTrigger
						render={
							<Button
								size="icon-xs"
								variant="ghost-muted"
								className="command-output-show size-6"
								aria-label="Show in terminal"
								onClick={() => runner.show(run.tabId)}
							/>
						}
					>
						<TerminalIcon aria-hidden="true" />
					</TooltipTrigger>
					<TooltipPopup>Show in terminal</TooltipPopup>
				</Tooltip>
			)}
		</div>
	)
}
