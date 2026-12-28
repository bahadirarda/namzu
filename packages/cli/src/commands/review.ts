/**
 * `namzu review` — one review, headless. The targets and what is sent for them
 * are `/review`'s (`tui/review-request.ts`); the turn that answers is
 * `namzu exec`'s, so its options, its output and its exit codes are exec's.
 */

import { sep } from 'node:path'
import { EXIT_FAIL, EXIT_OK, EXIT_UNTRUSTED, EXIT_USAGE } from '../exit-codes.js'
import { isTrusted } from '../integrations/trust/store.js'
import { decideHeadlessTrust } from '../permissions/headless-trust.js'
import { NOTHING_TO_REVIEW, type ReviewTarget, reviewRequest } from '../tui/review-request.js'
import { reviewCommitSha } from '../tui/workspace-review.js'
import { renderHelpRows } from './action-help.js'
import {
	type ExecFlags,
	parseExecFlags,
	resolveWorkingDirectory,
	unknownOptionMessage,
} from './exec-flags.js'
import { writeJsonLine } from './exec-json.js'
import { EXEC_VALUE_OPTIONS } from './exec-value-options.js'
import { execHandler } from './exec.js'
import { readStdin } from './stdin.js'
import type { CommandDef } from './types.js'

const TARGETS = '--uncommitted, --base <branch>, --commit <sha>'

export interface ReviewArguments {
	/** The options that are not review's own, as they were written: exec reads them. */
	readonly execArgs: readonly string[]
	readonly uncommitted: boolean
	readonly base: string | null
	readonly commit: string | null
	/** The words that are not options: the instructions, when there is no target. */
	readonly words: readonly string[]
}

/** Separate the targets and the instructions from the options exec reads. */
export function parseReviewArgs(rawArgs: readonly string[]): ReviewArguments | { error: string } {
	const execArgs: string[] = []
	const words: string[] = []
	let uncommitted = false
	const values: { base: string | null; commit: string | null } = { base: null, commit: null }
	for (let i = 0; i < rawArgs.length; i++) {
		const arg = rawArgs[i] as string
		if (arg === '--') {
			words.push(...rawArgs.slice(i + 1))
			break
		}
		if (arg === '--uncommitted') {
			if (uncommitted) return { error: '--uncommitted is given once.' }
			uncommitted = true
			continue
		}
		const equals = arg.indexOf('=')
		const flag = equals === -1 ? arg : arg.slice(0, equals)
		if (flag === '--base' || flag === '--commit') {
			const key = flag === '--base' ? 'base' : 'commit'
			const value = equals === -1 ? rawArgs[++i] : arg.slice(equals + 1)
			if (!value || value.startsWith('-'))
				return { error: `${flag} takes ${key === 'base' ? 'a branch' : 'a commit'}.` }
			if (values[key] !== null) return { error: `${flag} is given once.` }
			values[key] = value
			continue
		}
		if (arg.length > 1 && arg.startsWith('-')) {
			execArgs.push(arg)
			if (EXEC_VALUE_OPTIONS.has(arg) && i + 1 < rawArgs.length)
				execArgs.push(rawArgs[++i] as string)
			continue
		}
		words.push(arg)
	}
	return { execArgs, uncommitted, ...values, words }
}

/** The options of exec that would add to the review, or continue another conversation. */
function refusedOption(flags: ExecFlags): string | null {
	const refused: readonly (readonly [string, boolean])[] = [
		['--continue', flags.continueLast],
		['--resume', flags.resume !== null],
		['--fork-session', flags.forkSession],
		['--session', flags.session !== null],
		['--input-format', flags.inputFormat !== null],
		['--output-schema', flags.outputSchema !== null],
	]
	const found = refused.find(([, given]) => given)
	return found ? `namzu review does not take ${found[0]}.` : null
}

const runTurn = execHandler({ promptIsComplete: true })

export const reviewCommand: CommandDef = {
	name: 'review',
	description: 'Review changes headlessly: uncommitted work, a branch or a commit',
	passThrough: true,
	get help() {
		return renderReviewHelp()
	},
	handler: async (args) => {
		const asksForJson = args.rawArgs.some(
			(arg, i) =>
				arg === '--json' ||
				arg === '--output-format=stream-json' ||
				(arg === '--output-format' && args.rawArgs[i + 1] === 'stream-json'),
		)
		const stop = (message: string, code: number): number => {
			if (asksForJson) {
				writeJsonLine({ kind: 'error', message })
				writeJsonLine({ kind: 'done' })
			} else args.ctx.formatter.error({ message })
			return code
		}

		const parsed = parseReviewArgs(args.rawArgs)
		if ('error' in parsed) return stop(parsed.error, EXIT_USAGE)
		let flags: ExecFlags
		try {
			flags = parseExecFlags(parsed.execArgs)
		} catch (error) {
			return stop(error instanceof Error ? error.message : String(error), EXIT_USAGE)
		}
		if (flags.unknown.length > 0) return stop(unknownOptionMessage(flags.unknown), EXIT_USAGE)
		const refused = refusedOption(flags)
		if (refused) return stop(refused, EXIT_USAGE)

		const given = [
			parsed.uncommitted,
			parsed.base !== null,
			parsed.commit !== null,
			parsed.words.length > 0,
		].filter(Boolean).length
		if (given === 0) return stop(`Give ${TARGETS} or review instructions.`, EXIT_USAGE)
		if (given > 1)
			return stop(`Give one of ${TARGETS} or review instructions, not more than one.`, EXIT_USAGE)

		let prompt: string
		if (parsed.words.length > 0) {
			const words = parsed.words.join(' ').trim()
			// `-` on its own means the instructions are on stdin, as for exec.
			prompt = words === '-' ? (await readStdin({ deadline: false })).trim() : words
			if (!prompt) return stop('The review instructions are empty.', EXIT_USAGE)
		} else {
			// Git reads the folder's own configuration, so the folder is trusted first.
			const folder = resolveWorkingDirectory(flags.cwd)
			if ('error' in folder) return stop(folder.error, EXIT_USAGE)
			const trust = decideHeadlessTrust({ cwd: folder.cwd, trustFlag: flags.trust })
			if (!trust.allowed) return stop(trust.message ?? 'folder not trusted', EXIT_UNTRUSTED)

			let target: ReviewTarget
			if (parsed.base !== null) target = { kind: 'branch', branch: parsed.base }
			else if (parsed.commit !== null) {
				const sha = await reviewCommitSha(trust.cwd, parsed.commit)
				if (!sha) return stop(`No commit is named ${parsed.commit} here.`, EXIT_USAGE)
				target = { kind: 'commit', sha }
			} else target = { kind: 'uncommitted' }

			const request = await reviewRequest(trust.cwd, target, {
				// `--trust` is for this folder and what is in it, for this run.
				trusted: (dir) =>
					isTrusted(dir) ||
					(flags.trust && (dir === trust.cwd || dir.startsWith(`${trust.cwd}${sep}`))),
			})
			if ('reason' in request) {
				if (request.reason !== NOTHING_TO_REVIEW)
					return stop(request.reason, parsed.base !== null ? EXIT_USAGE : EXIT_FAIL)
				// A clean tree is not a failure: there is nothing to say on stdout.
				if (asksForJson) {
					writeJsonLine({ kind: 'notice', message: request.reason })
					writeJsonLine({ kind: 'done' })
				} else args.ctx.formatter.info(request.reason)
				return EXIT_OK
			}
			prompt = request.prompt
		}
		return runTurn({ ...args, rawArgs: [...parsed.execArgs, '--', prompt] })
	},
}

function renderReviewHelp(): string {
	return [
		'Usage: namzu review [options] --uncommitted',
		'       namzu review [options] --base <branch>',
		'       namzu review [options] --commit <sha>',
		'       namzu review [options] <instructions...>',
		'',
		'Review changes headlessly and print the findings on stdout. A target sends',
		'what /review sends for it; instructions are sent as they are written. Give',
		'one target or instructions, not both. A lone - reads the instructions from',
		'stdin; nothing else is read from it.',
		'',
		'Options:',
		...renderHelpRows([
			['--uncommitted', 'Staged, unstaged and untracked changes'],
			['--base <branch>', 'What differs from the merge base with a branch'],
			['--commit <sha>', 'What one commit changed'],
			['--json', 'Stream one JSON event per line instead of the reply'],
			['--output-format <f>', 'text | json (final result) | stream-json (same as --json)'],
			['--model <id>', 'Model to answer with'],
			['--provider <id>', 'Provider to answer with'],
			['--effort <level>', 'How hard the model thinks'],
			['--permission-mode <m>', 'prompt | accept-edits | auto | strict | plan'],
			['--cwd <path>', 'Folder of the repository (default: this one)'],
			['--trust', 'Accept this folder for THIS run'],
		]),
		'',
		'The other options of `namzu exec` work too, except --continue, --resume,',
		'--fork-session, --session, --input-format, --output-schema and --worktree.',
		'The exit codes are those of `namzu exec`. With nothing to review the command',
		'says so on stderr and exits 0.',
	].join('\n')
}
