import { describe, expect, it } from 'vitest'

import { isReadOnlyCommandLine } from '../readonly-commands.js'

/**
 * Programs that run a command out of an option or a configuration word: git and ripgrep print text
 * until one of these is given, and then they start whatever it names. None of these may run without asking.
 */
describe('git and rg that run a program', () => {
	it.each([
		"git rebase -x 'make' HEAD~2",
		"git rebase --exec 'make' main",
		'git rebase --exec=make main',
		'git bisect run make',
		"git submodule foreach 'make'",
		"git filter-branch --tree-filter 'make' HEAD",
		"git filter-branch --index-filter 'make' HEAD",
		"git filter-branch --msg-filter 'make' HEAD",
		'git difftool -x make',
		'git difftool --extcmd=make',
		'git difftool --extcmd make',
		'git mergetool',
		"git -c alias.x='!make' x",
		"git -c core.pager='make' log",
		"git -c core.editor='make' log",
		"git -c diff.external='make' diff",
		"git -c core.fsmonitor='make' status",
		"git -c core.sshCommand='make' fetch",
		"git -c credential.helper='!make' log",
		"git config alias.x '!make'",
		"git config --global alias.x '!make'",
		"git config core.pager 'make'",
		'git config --add core.fsmonitor make',
		'git diff --ext-diff',
		'git log --ext-diff -p',
		'git show --ext-diff',
		'git log --textconv -p',
		'git --config-env=core.pager=PAGER_VAR log',
		'git --exec-path=/tmp/x log',
		'GIT_EXTERNAL_DIFF=make git diff',
		'GIT_PAGER=make git log',
		'GIT_SSH_COMMAND=make git fetch',
		'GIT_EDITOR=make git log',
		'PAGER=make git log',
		'rg --pre make x',
		'rg --pre=make x',
		'rg --hostname-bin make x',
		'rg --hostname-bin=make x',
		'rg --pre-glob "*.x" --pre make x',
	])('asks: %s', (line) => {
		expect(isReadOnlyCommandLine(line)).toBe(false)
	})

	it.each([
		'git status',
		'git log --oneline -5',
		'git diff',
		'git diff --stat HEAD~1',
		'git show HEAD',
		'git log -p',
		'rg pattern',
		'rg -n pattern src',
		'git --no-pager log',
		'git config --get user.name',
	])('runs: %s', (line) => {
		expect(isReadOnlyCommandLine(line)).toBe(true)
	})
})

/** Options that make a reader walk through links: a link inside the roots then lists what it leads to. */
describe('readers that follow links', () => {
	it.each([
		'find -L . -name x',
		'find . -follow',
		'grep -R x .',
		'grep --dereference-recursive x .',
		'rg -L x .',
		'rg --follow x .',
		'tree -l .',
		'ls -LR .',
		'ls -L -R',
		'ls --dereference --recursive',
	])('asks: %s', (line) => {
		expect(isReadOnlyCommandLine(line)).toBe(false)
	})

	it.each(['find . -name x', 'grep -r x .', 'rg x .', 'tree .', 'ls -R', 'ls -L', 'ls -la'])(
		'runs: %s',
		(line) => {
			expect(isReadOnlyCommandLine(line)).toBe(true)
		},
	)
})
