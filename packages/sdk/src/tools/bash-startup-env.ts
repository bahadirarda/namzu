/** The shell's startup variables, in a module of their own so the process killer can use them too. */

/**
 * Environment variables that change what a bash command line means: startup files, option
 * sets, a strict POSIX mode, a directory search path for `cd`, glob and command-lookup
 * filters, a trace file descriptor, loadable builtins, an idle-logout timer and a counter
 * the shell would otherwise keep from the parent. `LD_PRELOAD` is left alone: it belongs to
 * the loader, not to the shell's reading of a line.
 */
export const BASH_STARTUP_VARIABLES = new Set([
	'BASH_ENV',
	'ENV',
	'SHELLOPTS',
	'BASHOPTS',
	'POSIXLY_CORRECT',
	'CDPATH',
	'GLOBIGNORE',
	'EXECIGNORE',
	'BASH_XTRACEFD',
	'BASH_COMPAT',
	'PS4',
	'PROMPT_COMMAND',
	'FUNCNEST',
	'BASH_LOADABLES_PATH',
	'TMOUT',
	'SECONDS',
])

export function withoutBashStartup<T extends Readonly<Record<string, string | undefined>>>(
	env: T,
): T {
	const out: Record<string, string | undefined> = {}
	for (const [name, value] of Object.entries(env)) {
		if (BASH_STARTUP_VARIABLES.has(name) || name.startsWith('BASH_FUNC_')) continue
		out[name] = value
	}
	return out as T
}
