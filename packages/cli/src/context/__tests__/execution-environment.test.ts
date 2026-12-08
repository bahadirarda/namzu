import { type CommandShell, createRuntimeContextMessage } from '@namzu/sdk'
import { describe, expect, it, vi } from 'vitest'

import { environmentReminders } from '../../reminders/environment.js'
import {
	type EnvironmentProbe,
	composeEnvironmentPrompt,
	environmentFactLines,
	readEnvironmentFacts,
} from '../environment.js'

const shell: CommandShell = { path: '/tools/bash', dialect: 'bash', source: 'bash' }
const now = new Date(2026, 9, 28, 12)

function probe(outputs: readonly (string | null)[]): EnvironmentProbe {
	return {
		git: vi.fn(async (_cwd, args) => {
			if (args.includes('--is-inside-work-tree')) return outputs[0] ?? null
			if (args.includes('--short')) return outputs[1] ?? null
			if (args.includes('--absolute-git-dir')) return outputs[2] ?? null
			if (args.includes('--git-common-dir')) return outputs[3] ?? null
			throw new Error(`Unexpected git probe: ${args.join(' ')}`)
		}),
		osVersion: () => 'Linux 6.12-test',
		executionShell: () => shell,
	}
}

describe('observed execution environment', () => {
	it('uses the command execution resolver and OS observation, not a login shell or guessed distro', async () => {
		const facts = await readEnvironmentFacts('/repo', now, probe(['true', 'main', '.git', '.git']))
		expect(facts.executionShell).toEqual(shell)
		expect(facts.osVersion).toBe('Linux 6.12-test')
		const prompt = composeEnvironmentPrompt(facts, { stable: true })
		expect(prompt).toContain('Host execution shell: `/tools/bash` (bash dialect).')
		expect(prompt).toContain('Host OS version: Linux 6.12-test.')
		expect(prompt).not.toContain("Today's date")
		expect(prompt).not.toMatch(/Ubuntu|macOS|zsh/)
	})

	it('names the PowerShell the tool runs in one line, only where it is offered', async () => {
		const facts = await readEnvironmentFacts('/repo', now, {
			...probe([null, null, null, null]),
			powershell: () => '7',
		})
		expect(facts.powershell).toBe('7')
		const prompt = composeEnvironmentPrompt(facts, { stable: true })
		expect(prompt.split('\n').filter((line) => line.startsWith('Shells here:'))).toHaveLength(1)
		expect(prompt).toContain('PowerShell 7')
		// Not offered to a sandbox, nor when --tools leaves it out.
		expect(
			composeEnvironmentPrompt(
				{ ...facts, boundary: { sandbox: { environment: 'test', enforced: [] } } as never },
				{ stable: true },
			),
		).not.toContain('Shells here')
		expect(composeEnvironmentPrompt({ ...facts, tools: ['bash'] }, { stable: true })).not.toContain(
			'Shells here',
		)
		// Nothing where the tool is not offered (the POSIX default).
		const none = await readEnvironmentFacts('/repo', now, {
			...probe([null, null, null, null]),
			powershell: () => undefined,
		})
		expect(composeEnvironmentPrompt(none, { stable: true })).not.toContain('Shells here')
	})

	it('names what the macOS system bash lacks, and says nothing on other hosts', async () => {
		const mac = await readEnvironmentFacts('/repo', now, {
			...probe(['true', 'main', '.git', '.git']),
			osVersion: () => 'Darwin 25.1.0',
			executionShell: () => ({ path: '/bin/bash', dialect: 'bash', source: 'bash' }),
		})
		const text = composeEnvironmentPrompt(mac, { stable: true })
		expect(text).toContain('macOS system bash 3.2')
		expect(text).toContain('no heredoc inside a command substitution')
		expect(text).toContain('no associative arrays')
		expect(text).toContain('no case-changing expansions')
		const brew = await readEnvironmentFacts('/repo', now, {
			...probe(['true', 'main', '.git', '.git']),
			osVersion: () => 'Darwin 25.1.0',
			executionShell: () => ({ path: '/opt/homebrew/bin/bash', dialect: 'bash', source: 'bash' }),
		})
		expect(composeEnvironmentPrompt(brew, { stable: true })).not.toContain('bash 3.2')
		const linux = await readEnvironmentFacts('/repo', now, {
			...probe(['true', 'main', '.git', '.git']),
			executionShell: () => ({ path: '/bin/bash', dialect: 'bash', source: 'bash' }),
		})
		expect(composeEnvironmentPrompt(linux, { stable: true })).not.toContain('bash 3.2')
	})

	it('says where node comes from only when the user PATH has none', async () => {
		const none = await readEnvironmentFacts('/repo', now, {
			...probe([null, null, null, null]),
			nodeDirectory: () => '/opt/runtime/bin',
		})
		const prompt = composeEnvironmentPrompt(none, { stable: true })
		expect(prompt).toContain("No `node` is on the user's PATH.")
		expect(prompt).toContain('`/opt/runtime/bin`')
		const has = await readEnvironmentFacts('/repo', now, {
			...probe([null, null, null, null]),
			nodeDirectory: () => undefined,
		})
		expect(has.nodeDirectory).toBeUndefined()
		expect(composeEnvironmentPrompt(has, { stable: true })).not.toContain('No `node`')
	})

	it('does not present the host shell as the sandbox guest shell', async () => {
		const facts = await readEnvironmentFacts('/repo', now, probe([null, null, null, null]))
		const prompt = composeEnvironmentPrompt({
			...facts,
			boundary: {
				sandbox: { environment: 'linux-bwrap', enforced: ['filesystem'] },
				escape: 'refused',
				interactive: false,
			},
		})
		expect(prompt).toContain('Inside the sandbox, commands use bash if the guest has it')
		expect(prompt).toContain('host shell above applies only to host execution')
	})

	it('says what Git Bash on Windows means for PowerShell and for text files, and only there', async () => {
		const facts = await readEnvironmentFacts('/repo', now, {
			...probe([null, null, null, null]),
			executionShell: () => ({
				path: 'C:\\Program Files\\Git\\bin\\bash.exe',
				dialect: 'bash',
				source: 'bash',
				windows: true,
			}),
		})
		const prompt = composeEnvironmentPrompt(facts, { stable: true })
		expect(prompt).toContain('This is Git Bash on Windows.')
		expect(prompt).toContain('never double quotes')
		expect(prompt).toContain('UTF-8 without a BOM')
		const elsewhere = await readEnvironmentFacts('/repo', now, probe([null, null, null, null]))
		expect(composeEnvironmentPrompt(elsewhere, { stable: true })).not.toContain('Git Bash')
	})

	it('names Git sh and cmd on Windows with a line each, and keeps Git Bash wording off both', async () => {
		const withShell = (executionShell: CommandShell) =>
			readEnvironmentFacts('/repo', now, {
				...probe([null, null, null, null]),
				executionShell: () => executionShell,
			})
		const sh = composeEnvironmentPrompt(
			await withShell({
				path: 'C:\\Git\\usr\\bin\\sh.exe',
				dialect: 'sh',
				source: 'sh',
				windows: true,
			}),
			{ stable: true },
		)
		expect(sh).toContain("This is Git's sh on Windows.")
		expect(sh).not.toContain('Git Bash')
		const cmd = composeEnvironmentPrompt(
			await withShell({ path: undefined, dialect: 'cmd', source: 'platform' }),
			{ stable: true },
		)
		expect(cmd).toContain('This is cmd.exe on Windows, not a POSIX shell')
		expect(cmd).not.toContain('Git Bash')
	})

	it('names the platform shell without inventing an executable path', async () => {
		const facts = await readEnvironmentFacts('/repo', now, {
			...probe([null, null, null, null]),
			executionShell: () => ({ path: undefined, dialect: 'cmd', source: 'platform' }),
		})
		expect(composeEnvironmentPrompt(facts)).toContain(
			'Host execution shell: the platform command shell (cmd dialect).',
		)
	})

	it('recognizes a linked worktree by its distinct administration and common directories', async () => {
		const source = probe(['true', 'topic', '/repo/.git/worktrees/topic', '/repo/.git'])
		const facts = await readEnvironmentFacts('/work/topic', now, source)
		expect(facts.linkedWorktree).toBe(true)
		expect(environmentFactLines(facts).join('\n')).toContain('This is a linked git worktree')
		// The model is told to stay in this tree, and that the stash is shared.
		expect(environmentFactLines(facts).join('\n')).toContain(
			'Run every command and edit from this directory, not the main checkout.',
		)
		expect(environmentFactLines(facts).join('\n')).toContain('The stash is shared across worktrees')
		expect(composeEnvironmentPrompt(facts, { stable: true })).not.toContain('linked git worktree')
		expect(source.git).toHaveBeenCalledTimes(4)
		const notices = environmentReminders({ messages: [], facts })
		expect(notices[0]).toContain('This is a linked git worktree')
		expect(
			environmentReminders({
				messages: notices.map((text) => createRuntimeContextMessage(text, 'reminder')),
				facts,
			}),
		).toEqual([])
	})

	it.each([
		['ordinary repository', ['true', 'main', '.git', './.git'], false],
		['separate git directory', ['true', 'main', '/metadata/repo', '/metadata/repo'], false],
		['unavailable common directory', ['true', 'main', '/repo/.git', null], undefined],
		['not a repository', [null, null, null, null], undefined],
	] as const)('does not invent a linked worktree for %s', async (_label, output, expected) => {
		const facts = await readEnvironmentFacts('/repo', now, probe(output))
		expect(facts.linkedWorktree).toBe(expected)
		expect(environmentFactLines(facts).join('\n')).not.toContain('linked git worktree')
	})
})
