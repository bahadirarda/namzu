/**
 * Why the kernel asks a person before a call runs, as one short sentence a
 * person can read on the approval prompt.
 *
 * The kernel already knows the cause when it decides to ask (a command built
 * from another command's output, a program it cannot read, `sudo`, a download
 * piped into a shell, a hook that asked, a `cd` joined to a `git` command, a
 * pipe whose parts it cannot check one by one). Without this the prompt says
 * only that the agent wants to run something. A call that is asked about for
 * no cause worth saying (a command that is simply not on the read-only list)
 * gets `undefined`, never a generic line.
 */

import type { ToolCallEscalation } from '../types/hitl/index.js'
import type { ToolDefinition } from '../types/tool/index.js'

import { cdCompoundReason, cdCompoundWrite } from './cd-compound.js'
import { findDangerousCommand } from './dangerous-commands.js'
import { executedText } from './rules.js'
import { type ShellDialect, lexShellCommandLine } from './shell-lexer.js'

const HOOK_REASON_MAX = 160

export interface AskReasonInput {
	readonly toolDef: ToolDefinition | undefined
	readonly toolInput: unknown
	readonly escalation?: ToolCallEscalation | undefined
	readonly hookPermission?: { readonly decision?: string; readonly reason?: string } | undefined
	readonly dialect?: ShellDialect
}

/** True when the line has `$(` or a backtick outside single quotes. */
function hasCommandSubstitution(line: string): boolean {
	let single = false
	for (let i = 0; i < line.length; i += 1) {
		const c = line[i] as string
		if (c === '\\' && !single) {
			i += 1
			continue
		}
		if (c === "'") {
			single = !single
			continue
		}
		if (single) continue
		if (c === '`') return true
		if (c === '$' && line[i + 1] === '(') return true
	}
	return false
}

function oneLine(text: string): string {
	const flat = text.replace(/\s+/g, ' ').trim()
	return flat.length > HOOK_REASON_MAX ? `${flat.slice(0, HOOK_REASON_MAX - 1).trimEnd()}…` : flat
}

function capitalise(clause: string): string {
	return clause.charAt(0).toUpperCase() + clause.slice(1)
}

/** The one-sentence cause for asking about this call, or `undefined` when none is known. */
export function askReasonFor(input: AskReasonInput): string | undefined {
	const dialect = input.dialect ?? 'sh'
	const escalation = input.escalation
	if (escalation?.unfinishedCheck !== undefined) {
		return "The safety checks on this call did not finish, so it can't be checked ahead."
	}
	if (escalation?.unknownProgram !== undefined) {
		return "It runs a program that is only decided as it runs, so it can't be checked ahead."
	}
	const executed = (() => {
		try {
			return executedText(input.toolDef, input.toolInput)
		} catch {
			return undefined
		}
	})()
	if (executed !== undefined) {
		try {
			const finding = findDangerousCommand(executed.text, {
				dialect,
				serialized: executed.serialized,
			})
			if (finding?.tier === 'ask') return `${capitalise(finding.reason)}.`
		} catch {
			// A check that throws names no cause; the other causes are still read.
		}
	}
	if (input.hookPermission?.decision === 'ask') {
		const why = input.hookPermission.reason ? oneLine(input.hookPermission.reason) : ''
		return why ? `A hook asked for your approval: ${why}` : 'A hook asked for your approval.'
	}
	if (
		executed !== undefined &&
		!executed.serialized &&
		input.toolDef?.commandArgument !== undefined
	) {
		return commandShapeReason(executed.text, dialect, namesWorkdir(input.toolInput))
	}
	return undefined
}

/** True when a shell call names a `workdir`, which the gate reads as a leading `cd` to that folder. */
function namesWorkdir(toolInput: unknown): boolean {
	if (typeof toolInput !== 'object' || toolInput === null) return false
	return typeof (toolInput as Record<string, unknown>).workdir === 'string'
}

function commandShapeReason(
	line: string,
	dialect: ShellDialect,
	foldedCd = false,
): string | undefined {
	if (dialect === 'cmd') return undefined
	if (hasCommandSubstitution(line)) {
		return "It runs a command built from another command's output, so it can't be checked ahead."
	}
	try {
		const lexed = lexShellCommandLine(line, { dialect })
		if ((!lexed.complete || lexed.opaque) && /\|/.test(line)) {
			return "The parts of this pipe can't be checked one by one."
		}
		const heads = lexed.commands.map((command) => command.words[command.assignments]?.value)
		const redirected = redirectedTextReason(lexed, heads)
		if (redirected !== undefined) return redirected
		if ((foldedCd || heads.includes('cd')) && (heads.includes('git') || heads.includes('gh'))) {
			return 'It changes folder and runs git in one line, so git is not read as read-only.'
		}
		if (!foldedCd) {
			const found = cdCompoundWrite(line, dialect)
			if (found !== undefined) return cdCompoundReason(found)
		}
	} catch {
		return undefined
	}
	return undefined
}

const WRITING_REDIRECTS: ReadonlySet<string> = new Set(['>', '>>', '>|', '&>', '&>>', '<>'])
const HERE_OPERATORS: ReadonlySet<string> = new Set(['<<', '<<-', '<<<'])

/**
 * A `sed` or a here-document whose text goes through a redirect the check
 * cannot read: the target is decided as the line runs, or the line is one the
 * lexer could not read to its end. Either way the check cannot say what gets
 * written, so a person is asked, and the prompt says why.
 */
function redirectedTextReason(
	lexed: ReturnType<typeof lexShellCommandLine>,
	heads: readonly (string | undefined)[],
): string | undefined {
	const usesSed = heads.some((head) => head === 'sed' || head === 'gsed')
	const usesHere = lexed.redirections.some((redirection) =>
		HERE_OPERATORS.has(redirection.operator),
	)
	if (!usesSed && !usesHere) return undefined
	const what = usesSed && usesHere ? 'sed and a here-document' : usesSed ? 'sed' : 'a here-document'
	if (
		lexed.redirections.some(
			(redirection) => WRITING_REDIRECTS.has(redirection.operator) && redirection.target.expands,
		)
	) {
		return `It writes ${what} output to a file named as it runs, so it can't be checked ahead.`
	}
	if ((!lexed.complete || lexed.opaque) && lexed.redirections.length > 0) {
		return `It feeds ${what} through a redirect that can't be read to the end, so it can't be checked ahead.`
	}
	return undefined
}
