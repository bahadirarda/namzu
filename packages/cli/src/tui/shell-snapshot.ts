/**
 * The person's own shell for their own `!` lines, so their aliases, functions
 * and shell options work there as they do in their terminal.
 *
 * Once per process, on the first `!` line, their `$SHELL` (bash or zsh) is
 * started the way a terminal starts it, reads their rc files, and writes what
 * it then holds to files of its own. A `!` line runs in that shell after
 * reading those files back. It has a time limit, and every failure falls back
 * to the shell the model's `bash` uses, with no word about it.
 *
 * Only the person's lines: the model's commands keep their clean shell, so the
 * permission rules go on reading exactly what runs.
 */

import { spawn } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'

import { createTempDir } from '@namzu/sdk'
import type { CommandShell } from '@namzu/sdk'

/** How long the person's rc files may take before the plain shell is used instead. */
const SNAPSHOT_TIME_LIMIT_MS = 5_000

/** A `!` line and the shell to run it in. */
export interface PersonShellLine {
	readonly shell: CommandShell
	readonly line: string
}

export type PersonShell = (
	command: string,
	signal?: AbortSignal,
) => Promise<PersonShellLine | undefined>

/*
 * Run by the person's shell, interactive, after their rc files. `\builtin` and
 * the backslash keep their aliases and functions out of the script itself. Each
 * function is its own `eval`, so one that cannot be read back loses only itself.
 * `done` is written last: without it the snapshot is not used. In the zsh one
 * `%{` stands for the shell's own dollar-brace, which a template cannot hold.
 */
const ZSH_SNAPSHOT = String.raw`
namzu_options=$(\builtin setopt)
\builtin emulate zsh
namzu_dir=$NAMZU_SHELL_SNAPSHOT
for namzu_name in %{(f)namzu_options}; do
	case $namzu_name in
		(interactive|login|monitor|zle|shinstdin|singlecommand|privileged|restricted) ;;
		(errexit|errreturn|nounset|xtrace|verbose) ;;
		(*) \builtin print -r -- "\\builtin setopt $namzu_name" ;;
	esac
done >| $namzu_dir/options
{
	\builtin print -r -- "fpath=(%{(j: :)%{(qq)fpath}})"
	\builtin zmodload zsh/parameter
	for namzu_name in %{(k)functions}; do
		\builtin print -r -- "\\builtin eval %{(qq)$(\builtin typeset -f -- $namzu_name)}"
	done
} >| $namzu_dir/functions
{ \builtin alias -L; \builtin alias -sL } >| $namzu_dir/aliases
\builtin print ok >| $namzu_dir/done
`.replaceAll('%{', '\u0024{')

const BASH_SNAPSHOT = String.raw`
namzu_shopt=$(\builtin shopt -p)
namzu_set=$(\builtin set -o)
\builtin set +e +u +x +v
namzu_dir=$NAMZU_SHELL_SNAPSHOT
{
	\builtin printf '%s\n' "$namzu_shopt"
	while \builtin read -r namzu_name namzu_state; do
		[[ $namzu_state == on ]] || continue
		case $namzu_name in
			monitor|emacs|vi|history|histexpand|onecmd|privileged) ;;
			errexit|errtrace|nounset|xtrace|verbose) ;;
			*) \builtin printf 'set -o %s\n' "$namzu_name" ;;
		esac
	done <<< "$namzu_set"
	\builtin printf 'shopt -s expand_aliases\n'
} >| "$namzu_dir/options"
for namzu_name in $(\builtin compgen -A function); do
	\builtin printf 'eval %q\n' "$(\builtin declare -f "$namzu_name")"
done >| "$namzu_dir/functions"
\builtin alias -p >| "$namzu_dir/aliases"
\builtin printf 'ok\n' >| "$namzu_dir/done"
`

const quote = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`

/** The snapshot's files and the shell still writing them, to be gone when Namzu leaves. */
const directories = new Set<string>()
const readers = new Set<number>()

function stopReader(pid: number): void {
	try {
		process.kill(-pid, 'SIGKILL')
	} catch {
		// It ended on its own just now.
	}
}

function removeDirectory(directory: string): void {
	try {
		rmSync(directory, { recursive: true, force: true })
	} catch {
		// A private temporary folder that could not be removed stays private.
	}
	directories.delete(directory)
}

/** Forget the snapshot: its files hold what the person's rc files define. */
export function removePersonShellSnapshot(): void {
	for (const pid of readers) stopReader(pid)
	for (const directory of directories) removeDirectory(directory)
}

/** Whether the shell ran the whole script in time. */
async function takeSnapshot(
	path: string,
	script: string,
	env: NodeJS.ProcessEnv,
	platform: NodeJS.Platform,
	timeLimitMs: number,
): Promise<string | undefined> {
	const directory = await createTempDir('shell-')
	directories.add(directory)
	await new Promise<void>((done) => {
		// Its own session, so it has no terminal to take from the screen; macOS
		// terminals start login shells, others an interactive one.
		const child = spawn(path, [...(platform === 'darwin' ? ['-l'] : []), '-i', '-c', script], {
			cwd: homedir(),
			env: { ...env, NAMZU_SHELL_SNAPSHOT: directory },
			stdio: 'ignore',
			detached: true,
		})
		const { pid } = child
		if (pid !== undefined) readers.add(pid)
		const limit = setTimeout(() => {
			if (pid !== undefined) stopReader(pid)
		}, timeLimitMs)
		const finish = (): void => {
			clearTimeout(limit)
			if (pid !== undefined) readers.delete(pid)
			done()
		}
		child.once('error', finish)
		child.once('exit', finish)
	})
	if (existsSync(join(directory, 'done'))) return directory
	removeDirectory(directory)
	return undefined
}

/**
 * The resolver for one process. Undefined from it means "run the line as
 * before": Windows, another shell than bash or zsh, a shell the person chose
 * with `NAMZU_BASH_SHELL`, or a snapshot that could not be taken.
 */
export function createPersonShell(
	env: NodeJS.ProcessEnv = process.env,
	platform: NodeJS.Platform = process.platform,
	timeLimitMs: number = SNAPSHOT_TIME_LIMIT_MS,
): PersonShell {
	const path = env.SHELL ?? ''
	const name = basename(path)
	const usable =
		platform !== 'win32' &&
		!env.NAMZU_BASH_SHELL &&
		(name === 'zsh' || name === 'bash') &&
		isAbsolute(path) &&
		existsSync(path)
	let taken: Promise<string | undefined> | undefined
	return async (command, signal) => {
		if (!usable) return undefined
		taken ??= takeSnapshot(
			path,
			name === 'zsh' ? ZSH_SNAPSHOT : BASH_SNAPSHOT,
			env,
			platform,
			timeLimitMs,
		).catch(() => undefined)
		// A stop does not wait for the rc files; the snapshot goes on for the next line.
		let stop: (() => void) | undefined
		const stopped = new Promise<undefined>((done) => {
			stop = () => done(undefined)
			if (signal?.aborted) stop()
			signal?.addEventListener('abort', stop, { once: true })
		})
		const directory = await Promise.race([taken, stopped])
		if (stop) signal?.removeEventListener('abort', stop)
		if (directory === undefined) return undefined
		const read = ['options', 'functions', 'aliases']
			.map((part) => `. ${quote(join(directory, part))} >/dev/null 2>&1; `)
			.join('')
		return {
			// `-c` is all it needs: the dialect only says how to start it.
			shell: { path, dialect: 'sh', source: 'override' },
			// `eval` reads the line after the aliases exist.
			line: `${read}eval ${quote(command)}`,
		}
	}
}
