/**
 * The options of one command line, for starting the same session again in a holder: the words that
 * chose a conversation, a worktree or the background are left out, and so is the first message.
 */
import type { SessionChoice } from './protocol.js'

export interface KnownOption {
	readonly long?: string
	readonly short?: string
	readonly required: boolean
	readonly optional: boolean
	readonly variadic: boolean
}

export function optionsWithout(
	args: readonly string[],
	known: readonly KnownOption[],
	dropped: ReadonlySet<string>,
): string[] {
	const kept: string[] = []
	for (let i = 0; i < args.length; i++) {
		const arg = args[i] as string
		if (arg === '--') break
		if (!arg.startsWith('-') || arg.length === 1) continue
		const long = arg.startsWith('--')
		const flag = long ? (arg.split('=', 1)[0] as string) : arg.slice(0, 2)
		const option = known.find((o) => o.long === flag || o.short === flag)
		const words = [arg]
		const attached = long ? arg.includes('=') : arg.length > 2
		if (option && (option.required || option.optional) && !attached) {
			const next = args[i + 1]
			if (next !== undefined && (option.required || !next.startsWith('-'))) {
				words.push(next)
				i++
				while (option.variadic && args[i + 1] !== undefined && !args[i + 1]?.startsWith('-'))
					words.push(args[++i] as string)
			}
		}
		if (!dropped.has(option?.long ?? flag)) kept.push(...words)
	}
	return kept
}

/** The flags that say what runs, each with whether a word follows it. */
const PERMISSION_FLAGS: ReadonlyMap<string, boolean> = new Map([
	['--permission-mode', true],
	['--dangerously-skip-permissions', false],
	['--allow-dangerously-skip-permissions', false],
])
const MODEL_FLAGS: ReadonlyMap<string, boolean> = new Map([
	['--provider', true],
	['--model', true],
	['--account', true],
	['--effort', true],
	['--fast', false],
	['--ultrafast', false],
	['--no-effort', false],
	['--no-fast', false],
])

/** `options` less those flags and their words; everything else stays as it is. */
function without(options: readonly string[], flags: ReadonlyMap<string, boolean>): string[] {
	const kept: string[] = []
	for (let i = 0; i < options.length; i++) {
		const arg = options[i] as string
		const flag = arg.split('=', 1)[0] as string
		const takes = flags.get(flag)
		if (takes === undefined) kept.push(arg)
		else if (takes && flag === arg) i++
	}
	return kept
}

/**
 * `options` as they stand with what the session runs on now: the held one starts in the mode in
 * force and in no wider one the command line had asked for, on the model and effort in force.
 */
export function inForce(options: readonly string[], choice: SessionChoice): string[] {
	const { mode, route } = choice
	let rest = without(options, PERMISSION_FLAGS)
	if (route !== undefined) rest = without(rest, MODEL_FLAGS)
	const bypassAllowed =
		mode === 'bypass' || options.includes('--allow-dangerously-skip-permissions')
	return [
		...rest,
		'--permission-mode',
		mode,
		...(bypassAllowed && mode !== 'bypass' ? ['--allow-dangerously-skip-permissions'] : []),
		...(typeof route === 'object'
			? [
					'--provider',
					route.provider,
					'--model',
					route.model,
					...(route.account ? ['--account', route.account] : []),
					...(route.effort ? ['--effort', route.effort] : []),
					...(route.fast ? [route.ultrafast ? '--ultrafast' : '--fast'] : []),
					// Said, because leaving them out starts what the settings files say.
					...(route.defaultEffort && !route.effort ? ['--no-effort'] : []),
					...(route.standardSpeed && !route.fast ? ['--no-fast'] : []),
				]
			: []),
	]
}
