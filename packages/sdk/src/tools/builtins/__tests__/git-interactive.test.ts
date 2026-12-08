import { describe, expect, it } from 'vitest'

import {
	PROMPT_FORM_NOTE,
	REBASE_INTERACTIVE_NOTE,
	interactiveGitNote,
} from '../git-interactive.js'

describe('interactiveGitNote', () => {
	it.each([
		'git rebase -i HEAD~3',
		'git rebase --interactive main',
		'git -C /repo rebase -i main',
		'git -c core.pager=cat rebase -i main',
		'FOO=1 git rebase -i HEAD~2',
		'env FOO=1 git rebase -i HEAD~2',
		'cd /repo && git rebase -i HEAD~2 && git status',
		'git status; git rebase -i HEAD~2',
		'git log | cat; git rebase -i HEAD~2',
		"sh -c 'git rebase -i HEAD~2'",
		"bash -c 'git rebase -i HEAD~2'",
	])('says the rebase used the default list: %s', (line) => {
		expect(interactiveGitNote(line)).toBe(REBASE_INTERACTIVE_NOTE)
	})

	it.each([
		'GIT_SEQUENCE_EDITOR="sed -i s/pick/squash/2" git rebase -i HEAD~2',
		'env GIT_SEQUENCE_EDITOR=true git rebase -i HEAD~2',
		'git -c sequence.editor=true rebase -i HEAD~2',
		"sh -c 'GIT_SEQUENCE_EDITOR=true git rebase -i HEAD~2'",
		"bash -c 'git -c sequence.editor=true rebase -i HEAD~2'",
	])('stays quiet when a sequence editor is set: %s', (line) => {
		expect(interactiveGitNote(line)).toBeUndefined()
	})

	it.each([
		'git add -p',
		'git add --patch src/a.ts',
		'git add -i',
		'git add --interactive',
		'git add -A -p',
		'git commit -p',
		'git commit --interactive',
		'git checkout -p',
		'git checkout --patch HEAD -- a.ts',
		'git reset -p',
		'git reset --patch',
		'git stash -p',
		'git stash push --patch',
		'git restore -p',
		'git -C /repo add -p && git status',
		"sh -c 'git add -p'",
		"bash -c 'git add -p'",
	])('says a prompt got no answer: %s', (line) => {
		expect(interactiveGitNote(line)).toBe(PROMPT_FORM_NOTE)
	})

	it.each([
		'git rebase main',
		'git rebase --continue',
		'git add src/a.ts',
		'git add -A',
		'git commit -m "-p"',
		'git commit -m fix',
		'git checkout -b feature',
		'git checkout main -- a.ts',
		'git stash',
		'git reset --hard HEAD',
		'git log -p',
		'git diff -p',
		'git stash show -p',
		'git stash list -p',
		'echo "git rebase -i"',
		'ls',
	])('stays quiet for a plain command: %s', (line) => {
		expect(interactiveGitNote(line)).toBeUndefined()
	})
})
