import { afterEach, describe, expect, it } from 'vitest'

import { BashTool } from '../builtins/bash.js'
import {
	type CommandShell,
	type CommandShellProbe,
	findCommandShell,
	isWindowsPosixShell,
	isWindowsShell,
	setHostCommandShellForTesting,
	windowsShellFact,
	windowsShellGuidance,
	windowsShellNotice,
} from '../command-shell.js'

const GIT_BASH = 'C:\\Program Files\\Git\\bin\\bash.exe'
const GIT_SH = 'C:\\Users\\Ada\\AppData\\Local\\Namzu\\git\\usr\\bin\\sh.exe'

const POSIX_BASH: CommandShell = { path: '/bin/bash', dialect: 'bash', source: 'bash' }
const WIN_BASH: CommandShell = { path: GIT_BASH, dialect: 'bash', source: 'bash', windows: true }
const WIN_SH: CommandShell = { path: GIT_SH, dialect: 'sh', source: 'sh', windows: true }
const WIN_CMD: CommandShell = { path: undefined, dialect: 'cmd', source: 'platform' }
const WIN_POWERSHELL: CommandShell = {
	path: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
	dialect: 'cmd',
	source: 'override',
	windows: true,
	powershell: true,
}

function windows(files: readonly string[], env: NodeJS.ProcessEnv = {}): CommandShellProbe {
	const present = new Set(files.map((f) => f.toLowerCase()))
	return {
		platform: 'win32',
		env: { ProgramFiles: 'C:\\Program Files', ...env },
		cwd: 'C:\\work',
		isExecutable: (path) => present.has(path.toLowerCase()),
		whereGit: () => [],
	}
}

afterEach(() => setHostCommandShellForTesting(undefined))

describe('which shells count as Windows shells', () => {
	it('names Git Bash, Git sh and cmd, and neither POSIX nor a scheduled PowerShell', () => {
		expect(isWindowsShell(WIN_BASH)).toBe(true)
		expect(isWindowsShell(WIN_SH)).toBe(true)
		expect(isWindowsShell(WIN_CMD)).toBe(true)
		expect(isWindowsShell(POSIX_BASH)).toBe(false)
		expect(isWindowsShell(WIN_POWERSHELL)).toBe(false)
		expect(isWindowsPosixShell(WIN_BASH)).toBe(true)
		expect(isWindowsPosixShell(WIN_SH)).toBe(true)
		expect(isWindowsPosixShell(WIN_CMD)).toBe(false)
	})
})

describe('the tool description by host', () => {
	const description = (shell: CommandShell): string => {
		setHostCommandShellForTesting(shell)
		return BashTool.description
	}

	it('promises a carried folder only where the folder is carried', () => {
		expect(description(POSIX_BASH)).toContain('The working directory persists between calls')
		for (const shell of [WIN_BASH, WIN_SH, WIN_CMD]) {
			const text = description(shell)
			expect(text).not.toContain('persists between calls')
			expect(text).not.toContain('where the last `cd` left the shell')
			expect(text).toContain("Each call starts in the session's working directory")
		}
	})

	it('adds nothing Windows to a POSIX host', () => {
		const text = description(POSIX_BASH)
		for (const word of ['taskkill', 'tasklist', 'recursive delete', 'Git Bash', 'cmd.exe'])
			expect(text).not.toContain(word)
	})

	it('gives Git Bash the bash rules, the process rules and the delete rules', () => {
		const text = description(WIN_BASH)
		expect(text).toContain('This tool runs Git Bash (POSIX sh)')
		expect(text).toContain('`/dev/null` not `NUL`')
		expect(text).toContain('`taskkill -PID 1234 -T -F`')
		expect(text).toContain('`$!`, `ps`) are not Windows process IDs')
		expect(text).toContain('end only a program this session started')
		expect(text).toContain('Do not list paths in one shell and delete them through another')
		expect(text).toContain('Before a recursive delete')
	})

	it('gives Git sh the same rules under its own name', () => {
		const text = description(WIN_SH)
		expect(text).toContain('This tool runs sh from Git for Windows (POSIX sh, no bash)')
		expect(text).not.toContain('This tool runs Git Bash')
		expect(text).toContain('sh reads the line first: in double quotes sh replaces')
		expect(text).not.toContain('bash reads')
		expect(text).not.toContain('bash replaces')
		expect(text).toContain('`/dev/null` not `NUL`')
		expect(text).toContain('`taskkill -PID 1234 -T -F`')
		expect(text).toContain('are not Windows process IDs')
		expect(text).toContain('Before a recursive delete')
	})

	it('gives cmd a short text of its own, with no POSIX or Git Bash rules', () => {
		const text = description(WIN_CMD)
		expect(text).toContain('This tool runs cmd.exe')
		expect(text).toContain('`%VAR%`')
		expect(text).toContain('`taskkill -PID 1234 -T -F`')
		expect(text).toContain('Before a recursive delete')
		expect(text).not.toContain('Git Bash')
		expect(text).not.toContain('/dev/null')
		expect(text).not.toContain('`$!`')
		expect(text).not.toContain('until <check>')
		expect(windowsShellGuidance(WIN_CMD)?.length).toBeLessThan(
			(windowsShellGuidance(WIN_BASH) ?? '').length,
		)
	})

	it('has no Windows text for a scheduled PowerShell shell or a POSIX one', () => {
		expect(windowsShellGuidance(POSIX_BASH)).toBeUndefined()
		expect(windowsShellGuidance(WIN_POWERSHELL)).toBeUndefined()
	})
})

describe('the environment fact by host', () => {
	it('is one line per Windows shell and none elsewhere', () => {
		expect(windowsShellFact(POSIX_BASH)).toBeUndefined()
		expect(windowsShellFact(WIN_POWERSHELL)).toBeUndefined()
		expect(windowsShellFact(WIN_BASH)).toContain('This is Git Bash on Windows.')
		expect(windowsShellFact(WIN_SH)).toContain("This is Git's sh on Windows.")
		expect(windowsShellFact(WIN_SH)).toContain('keep sh from reading its script')
		expect(windowsShellFact(WIN_CMD)).toContain('This is cmd.exe on Windows')
		for (const shell of [WIN_BASH, WIN_SH, WIN_CMD])
			expect(windowsShellFact(shell)).not.toContain('\n')
	})
})

describe('NAMZU_BASH_SHELL on Windows', () => {
	const ENV = (value: string): NodeJS.ProcessEnv => ({ NAMZU_BASH_SHELL: value })

	it('uses an existing absolute bash or sh path, with no warning', () => {
		const custom = 'D:\\tools\\bash.exe'
		const shell = findCommandShell(windows([custom, GIT_BASH], ENV(custom)))
		expect(shell).toEqual({ path: custom, dialect: 'bash', source: 'override', windows: true })
		expect(windowsShellNotice(shell)).toBeUndefined()
		const sh = findCommandShell(windows(['D:\\tools\\sh.exe'], ENV('D:\\tools\\sh.exe')))
		expect(sh.dialect).toBe('sh')
	})

	it('falls back to discovery, with a plain warning, when the file does not exist', () => {
		const shell = findCommandShell(windows([GIT_BASH], ENV('D:\\gone\\bash.exe')))
		expect(shell).toMatchObject({ path: GIT_BASH, dialect: 'bash', source: 'bash', windows: true })
		expect(shell.overrideIgnored).toBe(
			'NAMZU_BASH_SHELL is "D:\\gone\\bash.exe", which does not exist, so it was ignored and the shell was looked for instead.',
		)
		expect(windowsShellNotice(shell)).toBe(shell.overrideIgnored)
	})

	it('falls back when the path is relative or names another program', () => {
		const relative = findCommandShell(windows([GIT_BASH, 'bash.exe'], ENV('bash.exe')))
		expect(relative.path).toBe(GIT_BASH)
		expect(relative.overrideIgnored).toContain('not a full path')
		const other = findCommandShell(windows([GIT_BASH, 'D:\\x\\zsh.exe'], ENV('D:\\x\\zsh.exe')))
		expect(other.path).toBe(GIT_BASH)
		expect(other.overrideIgnored).toContain('not a bash or sh program')
	})

	it('says both things when nothing is found after a refused override', () => {
		const shell = findCommandShell(windows([], ENV('D:\\gone\\bash.exe')))
		expect(shell).toMatchObject({ path: undefined, dialect: 'cmd', source: 'platform' })
		const notice = windowsShellNotice(shell) as string
		expect(notice).toContain('does not exist')
		expect(notice).toContain('Git for Windows not found')
	})

	it('keeps naming cmd on purpose', () => {
		const shell = findCommandShell(windows([GIT_BASH], ENV('C:\\Windows\\System32\\cmd.exe')))
		expect(shell).toEqual({ path: undefined, dialect: 'cmd', source: 'override' })
	})
})
