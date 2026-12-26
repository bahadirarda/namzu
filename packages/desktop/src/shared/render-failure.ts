/**
 * The one line the window logs for a part it could not draw. It carries the error's type and
 * nothing of its message, which can hold what was in the conversation.
 */
const LINE = /^render_failed (TypeError|ReferenceError|SyntaxError|Error)$/

export function renderFailureLine(error: unknown): string {
	const type =
		error instanceof TypeError
			? 'TypeError'
			: error instanceof ReferenceError
				? 'ReferenceError'
				: error instanceof SyntaxError
					? 'SyntaxError'
					: 'Error'
	return `render_failed ${type}`
}

/** An empty error of the type such a line names; nothing for any other line. */
export function renderFailureOf(line: string): Error | undefined {
	const type = LINE.exec(line)?.[1]
	if (!type) return undefined
	if (type === 'TypeError') return new TypeError()
	if (type === 'ReferenceError') return new ReferenceError()
	if (type === 'SyntaxError') return new SyntaxError()
	return new Error()
}
