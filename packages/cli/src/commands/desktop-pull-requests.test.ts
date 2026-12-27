import type { SessionEvent } from '@namzu/sdk'
import { describe, expect, it, vi } from 'vitest'
import type { PullRequestLink } from '../integrations/github/pull-request.js'
import type { AgentEvent } from '../tui/agent.js'
import type { RunCommand } from '../tui/pr-status.js'
import {
	PULL_REQUEST_LINK_NOTIFICATION,
	createPullRequestLinks,
	pullRequestStatuses,
} from './desktop-pull-requests.js'

const FIRST = 'https://github.com/acme/app/pull/1'
const SECOND = 'https://github.com/acme/app/pull/2'

const start = (toolUseId: string, command: string): AgentEvent => ({
	kind: 'tool-start',
	toolUseId,
	toolName: 'bash',
	summary: command,
	command,
})
const end = (
	toolUseId: string,
	output: string,
	more: { toolName?: string; isError?: boolean } = {},
): AgentEvent => ({
	kind: 'tool-end',
	toolUseId,
	toolName: more.toolName ?? 'bash',
	summary: '',
	output,
	isError: more.isError ?? false,
})

function recorder(save?: (id: string, link: PullRequestLink) => Promise<void>) {
	const saved: [string, string][] = []
	const told: unknown[] = []
	const links = createPullRequestLinks({
		save: async (id, link) => {
			await save?.(id, link)
			saved.push([id, link.url])
		},
		notify: (method, params) => told.push({ method, ...params }),
	})
	return { links, saved, told }
}

describe('which conversation a pull request is linked to', () => {
	it('is the one whose own call made it, though another runs a call of the same id', async () => {
		const { links, saved, told } = recorder()
		links.observe('one', start('call', 'gh pr create --fill'))
		links.observe('two', start('call', 'ls'))
		links.observe('two', end('call', SECOND))
		links.observe('one', end('call', FIRST))
		await links.flush('two')
		await links.flush('one')
		expect(saved).toEqual([['one', FIRST]])
		expect(told).toEqual([{ method: PULL_REQUEST_LINK_NOTIFICATION, sessionId: 'one', url: FIRST }])
	})

	it('is none for a failed call, a command that changes nothing or another tool', async () => {
		const { links, saved, told } = recorder()
		links.observe('one', start('failed', 'gh pr create'))
		links.observe('one', end('failed', FIRST, { isError: true }))
		links.observe('one', start('view', 'gh pr view 1'))
		links.observe('one', end('view', FIRST))
		links.observe('one', start('other', 'gh pr create'))
		links.observe('one', end('other', FIRST, { toolName: 'read' }))
		await links.flush('one')
		expect(saved).toEqual([])
		expect(told).toEqual([])
	})

	it('is recorded for the shell calls of another engine, its wrapping taken off', async () => {
		const { links, saved } = recorder()
		const running = (id: string, toolName: string, command: string) =>
			({
				type: 'tool_executing',
				toolUseId: id,
				toolName,
				input: { command },
			}) as unknown as SessionEvent
		const done = (id: string, result: string) =>
			({
				type: 'tool_completed',
				toolUseId: id,
				result,
				isError: false,
			}) as unknown as SessionEvent
		links.observeEngine('one', running('a', 'engine:exec_command', "/bin/zsh -lc 'gh pr create'"))
		links.observeEngine('one', done('a', FIRST))
		links.observeEngine('two', running('b', 'other:Bash', 'gh pr merge 2 --squash'))
		links.observeEngine('two', done('b', `Merged\n${SECOND}`))
		links.observeEngine('three', running('c', 'other:Read', 'gh pr create'))
		links.observeEngine('three', done('c', FIRST))
		for (const id of ['one', 'two', 'three']) await links.flush(id)
		expect(saved).toEqual([
			['one', FIRST],
			['two', SECOND],
		])
	})

	it('tells the app at once and once, and writes the log when it is free again', async () => {
		let busy = true
		const { links, saved, told } = recorder(async () => {
			if (busy) throw new Error('a turn holds the log')
		})
		links.observe('one', start('call', 'gh pr create'))
		links.observe('one', end('call', FIRST))
		await links.flush('one')
		expect(saved).toEqual([])
		expect(told).toHaveLength(1)
		busy = false
		await links.flush('one')
		await links.flush('one')
		expect(saved).toEqual([['one', FIRST]])
		expect(told).toHaveLength(1)
	})

	it('keeps a request made while the one before it was still being written', async () => {
		let written!: () => void
		let holds = true
		const { links, saved, told } = recorder(async () => {
			if (!holds) return
			holds = false
			await new Promise<void>((resolve) => {
				written = resolve
			})
		})
		links.observe('one', start('a', 'gh pr create'))
		links.observe('one', end('a', FIRST))
		const writing = links.flush('one')
		links.observe('one', start('b', 'gh pr create'))
		links.observe('one', end('b', SECOND))
		written()
		await writing
		await links.flush('one')
		expect(saved.map(([, url]) => url)).toEqual([FIRST, SECOND])
		expect(told).toHaveLength(2)
	})
})

const failure = (stderr: string, code?: string) =>
	Object.assign(new Error(stderr), { stderr, ...(code ? { code } : {}) })

/** A `gh` that answers for each address by what the case gives it, and records what it was asked. */
function gh(answer: (url: string, fields: string) => unknown) {
	const asked: string[][] = []
	const run = vi.fn(async (_program: string, args: readonly string[]) => {
		asked.push([...args])
		const said = answer(args[2] as string, args[4] as string)
		if (said instanceof Error) throw said
		return { stdout: JSON.stringify(said), stderr: '' }
	})
	return { run: run as unknown as RunCommand, asked }
}

describe('how linked requests stand', () => {
	it('keeps the other hosts’ answers when one has no sign-in, and claims nothing for that one', async () => {
		const elsewhere = 'https://git.example.com/team/app/pull/7'
		const also = 'https://git.example.com/team/app/pull/8'
		const { run } = gh((url) =>
			url.startsWith('https://git.example.com/')
				? failure('To get started, run: gh auth login')
				: { state: 'OPEN' },
		)
		const answer = await pullRequestStatuses([elsewhere, FIRST, also, SECOND], run, '/')
		expect(answer.unavailable).toBeUndefined()
		expect(answer.results).toEqual([
			{ url: FIRST, state: 'open' },
			{ url: SECOND, state: 'open' },
		])
		expect([...(answer.signedOut ?? [])].sort()).toEqual([elsewhere, also])
	})

	it('claims nothing about any of them without gh', async () => {
		const { run } = gh(() => failure('spawn gh ENOENT', 'ENOENT'))
		expect(await pullRequestStatuses([FIRST, SECOND], run, '/')).toEqual({
			results: [],
			unavailable: true,
		})
	})

	it('hands gh only a pull request’s own address, each once', async () => {
		const { run, asked } = gh(() => ({ state: 'MERGED' }))
		await pullRequestStatuses(
			[FIRST, FIRST, '--web', `${FIRST}; rm -rf /`, 'https://github.com/acme/app', 7, null],
			run,
			'/',
		)
		expect(asked.map((args) => args[2])).toEqual([FIRST])
	})

	it('says a failed check of an open or approved request only', async () => {
		const failing = [{ __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'FAILURE' }]
		const stands: Record<string, Record<string, unknown>> = {
			[FIRST]: { state: 'OPEN', reviewDecision: 'APPROVED', statusCheckRollup: failing },
			[SECOND]: { state: 'OPEN', isDraft: true, statusCheckRollup: failing },
		}
		const { run } = gh((url) => stands[url])
		expect((await pullRequestStatuses([FIRST, SECOND], run, '/')).results).toEqual([
			{ url: FIRST, state: 'approved', checksFailed: true },
			{ url: SECOND, state: 'draft' },
		])
	})

	it('still says the state where the check fields are refused', async () => {
		const { run } = gh((_url, fields) =>
			fields.includes('statusCheckRollup')
				? failure('GraphQL: Resource not accessible by integration')
				: { state: 'CLOSED' },
		)
		expect((await pullRequestStatuses([FIRST], run, '/')).results).toEqual([
			{ url: FIRST, state: 'closed' },
		])
	})
})
