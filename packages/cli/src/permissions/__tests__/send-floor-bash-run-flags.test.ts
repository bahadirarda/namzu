import { describe, expect, it } from 'vitest'
import { readSendLine } from '../send-floor.js'

/**
 * Git and ripgrep print text until a word makes them run a program; the words they hold are read as the
 * line they spell, and a person-only verb in them is a refusal or a question.
 */
const answered = (line: string): boolean => {
	const reading = readSendLine(line, 'bash')
	return reading.visible !== null || reading.unread !== null
}

describe('a program git or rg is handed to run', () => {
	it.each([
		"git rebase -x 'namzu send x' HEAD~1",
		"git rebase --exec='namzu send x' main",
		'git bisect run namzu send x',
		"git submodule foreach 'namzu send x'",
		"git filter-branch --tree-filter 'namzu send x' HEAD",
		"git filter-branch --index-filter 'namzu send x' HEAD",
		"git filter-branch --msg-filter 'namzu send x' HEAD",
		"git filter-branch --env-filter 'namzu send x' HEAD",
		"git difftool -x 'namzu send x'",
		"git difftool --extcmd='namzu send x'",
		"git -c alias.x='!namzu send x' x",
		"git -c core.pager='namzu send x' log",
		"git -c core.editor='namzu send x' log",
		"git -c diff.external='namzu send x' diff",
		"git -c core.fsmonitor='namzu send x' status",
		"git -c core.sshCommand='namzu send x' fetch",
		"git -c credential.helper='!namzu send x' fetch",
		"git config alias.s '!namzu send x'",
		"git config --global core.pager 'namzu send x'",
		"GIT_EXTERNAL_DIFF='namzu send x' git diff",
		"GIT_PAGER='namzu send x' git log",
		"GIT_SSH_COMMAND='namzu send x' git fetch",
		"GIT_EDITOR='namzu send x' git commit",
		"rg --pre 'namzu send x' x",
		"rg --pre='namzu send x' x",
		"rg --hostname-bin 'namzu send x' x",
		"rg --hostname-bin='namzu send x' x",
		"git rebase -x 'namzu schedule say x' main",
		"git rebase -x 'namzu mcp approve x' main",
		"git rebase -x 'namzu acp --desktop' main",
		'git rebase -x $RUN main',
		'git rebase --exec "$CMD" main',
		'git bisect run $RUN',
		'git submodule foreach "$CMD"',
		'git -c core.pager=$P log',
		'git -C . -c alias.x="$A" x',
		'rg --pre "$P" x',
		'rg --pre=$P x',
	])('is answered: %s', (line) => {
		expect(answered(line)).toBe(true)
	})

	it.each([
		"git commit -m 'docs: explain namzu send'",
		'git status',
		'git log --oneline -5',
		"rg 'namzu send' docs",
		'rg --pre-glob x namzu',
		'git rebase main',
		"git grep 'namzu send'",
		'git diff -c $F',
		'git log -c -p $REV',
		'rg -x $PATTERN src',
		'rg -c $PATTERN src',
		'git log $REV',
	])('is left alone: %s', (line) => {
		expect(readSendLine(line, 'bash')).toEqual({ visible: null, unread: null })
	})
})
