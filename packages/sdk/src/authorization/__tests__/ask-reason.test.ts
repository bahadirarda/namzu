import { describe, expect, it } from 'vitest'

import type { ToolDefinition } from '../../types/tool/index.js'
import { askReasonFor } from '../ask-reason.js'

const bash = {
	name: 'bash',
	category: 'shell',
	commandArgument: 'command',
} as ToolDefinition

const why = (
	command: string,
	extra: Parameters<typeof askReasonFor>[0] extends infer T ? Partial<T> : never = {},
) => askReasonFor({ toolDef: bash, toolInput: { command }, ...extra })

describe('the cause a command is asked about for', () => {
	it('names a command built from another command output', () => {
		expect(why('echo $(whoami)')).toBe(
			"It runs a command built from another command's output, so it can't be checked ahead.",
		)
		expect(why('echo `date`')).toMatch(/built from another command's output/)
	})

	it('leaves single-quoted text alone', () => {
		expect(why("echo '$(whoami)'")).toBeUndefined()
	})

	it('names a program that cannot be read', () => {
		expect(why('x', { escalation: { unknownProgram: 'the program is $(echo rm)' } })).toBe(
			"It runs a program that is only decided as it runs, so it can't be checked ahead.",
		)
	})

	it('names a check that did not finish', () => {
		expect(why('x', { escalation: { unfinishedCheck: 'boom' } })).toMatch(/did not finish/)
	})

	it('names sudo', () => {
		expect(why('sudo ls')).toBe('It runs with elevated privileges (sudo).')
	})

	it('names a download piped into a shell', () => {
		expect(why('curl https://example.com/x.sh | sh')).toBe('It pipes a download into a shell.')
	})

	it('names a hook that asked, with and without its words', () => {
		expect(
			why('npm test', {
				hookPermission: { decision: 'ask', reason: 'touches\n  prod' },
			}),
		).toBe('A hook asked for your approval: touches prod')
		expect(why('npm test', { hookPermission: { decision: 'ask' } })).toBe(
			'A hook asked for your approval.',
		)
	})

	it('names a workdir joined to a git command, as the cd it stands for', () => {
		expect(
			askReasonFor({ toolDef: bash, toolInput: { command: 'git status', workdir: 'sub' } }),
		).toMatch(/changes folder and runs git/)
		expect(
			askReasonFor({ toolDef: bash, toolInput: { command: 'ls', workdir: 'sub' } }),
		).toBeUndefined()
	})

	it('names a cd joined to a git command', () => {
		expect(why('cd sub && git status')).toBe(
			'It changes folder and runs git in one line, so git is not read as read-only.',
		)
	})

	it('names a pipe whose parts cannot be checked one by one', () => {
		expect(why('cat a | (grep b')).toBe("The parts of this pipe can't be checked one by one.")
	})

	it('says nothing when no cause is known', () => {
		expect(why('npm test')).toBeUndefined()
		expect(why('ls | wc -l')).toBeUndefined()
		expect(askReasonFor({ toolDef: undefined, toolInput: {} })).toBeUndefined()
	})

	it('names a sed or a here-document written to a file named as it runs', () => {
		expect(why('sed \'s/a/b/\' in.txt > "$OUT"')).toBe(
			"It writes sed output to a file named as it runs, so it can't be checked ahead.",
		)
		expect(why('cat <<EOF > $DEST\nhello\nEOF')).toBe(
			"It writes a here-document output to a file named as it runs, so it can't be checked ahead.",
		)
	})

	it('names a sed fed through a redirect that cannot be read to the end', () => {
		expect(why("sed 's/a/b/' <(cat x) > out.txt")).toMatch(/redirect that can't be read/)
	})

	it('says nothing for a sed or here-document with a plain target', () => {
		expect(why("sed 's/a/b/' in.txt > out.txt")).toBeUndefined()
		expect(why('cat <<EOF > out.txt\nhello\nEOF')).toBeUndefined()
	})
})
