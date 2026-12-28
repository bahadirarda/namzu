import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionId } from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	labelledConversations,
	loadMentionSources,
	loadNamedThings,
	mentionSourcesFrom,
} from '../mention-sources.js'
import {
	type KnownMentions,
	expandFileMentions,
	matchMentionSuggestions,
	namedMentionNotes,
} from '../mentions.js'

/**
 * Skills, plugins and earlier conversations named with `@`: which can be named, how they are told
 * apart, and what the model is told beside the message.
 */

let root: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-named-'))
	mkdirSync(join(root, 'state'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
})
afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(root)
})

function skill(dir: string, front: string) {
	mkdirSync(dir, { recursive: true })
	writeFileSync(join(dir, 'SKILL.md'), `---\n${front}\n---\nBody.\n`)
}

const conversation = (end: string, title: string) => ({
	id: `019a0000-0000-7000-8000-0000${end}` as SessionId,
	title,
	updatedAt: '2026-11-01T10:00:00.000Z',
})

describe('what can be named', () => {
	it('is a skill both the person and the model may call, and nothing switched off', async () => {
		const skills = join(root, '.namzu', 'skills')
		skill(join(skills, 'ours'), 'name: ours\ndescription: Ours')
		skill(join(skills, 'by-hand'), 'name: by-hand\ndescription: x\ndisable-model-invocation: true')
		skill(join(skills, 'by-model'), 'name: by-model\ndescription: x\nuser-invocable: false')
		skill(join(skills, 'off'), 'name: off\ndescription: x')
		const plugin = (name: string) => {
			const dir = join(root, 'plugins', name, 'lint')
			skill(dir, 'name: lint\ndescription: Lint')
			return { plugin: name, dir }
		}

		const named = await loadNamedThings({
			cwd: root,
			skills: { disabled: ['off'] },
			plugins: {
				list: () => [
					{ name: 'kit', description: 'A kit', status: 'enabled' },
					{ name: 'dark', description: 'Off', status: 'disabled' },
				],
			} as never,
			pluginSkillDirs: [plugin('kit'), plugin('dark')],
			serverSkills: [{ name: 'issues:triage', description: 'Sort them' }],
		})

		const names = named.skills.map((entry) => entry.name)
		expect(names).toEqual(expect.arrayContaining(['ours', 'kit__lint', 'issues:triage']))
		for (const absent of ['by-hand', 'by-model', 'off', 'dark__lint'])
			expect(names).not.toContain(absent)
		expect(named.plugins).toEqual([{ name: 'kit', description: 'A kit', skills: ['kit__lint'] }])
		// Nobody asked for conversations, as when the setting about them is off.
		expect(named.conversations).toEqual([])
	})

	it('tells two conversations of one title apart, and keeps a title writable', async () => {
		const rows = labelledConversations([
			conversation('aaaa1111', 'Release'),
			conversation('bbbb2222', 'Release'),
			conversation('cccc3333', 'The "big"\nmove'),
		])
		expect(rows.map((row) => row.label)).toEqual([
			'Release (conversation aaaa1111)',
			'Release (conversation bbbb2222)',
			"The 'big' move (conversation)",
		])

		const { extras, known } = mentionSourcesFrom([], [], {
			skills: [],
			plugins: [],
			conversations: rows,
		})
		// Each picked row means its own conversation; the bare title means the earlier one.
		expect(known.conversations?.get('Release (conversation bbbb2222)')?.id).toBe(rows[1]?.id)
		expect(known.conversations?.get('Release (conversation)')?.id).toBe(rows[0]?.id)
		// Looked for by its own name, not by the word every row carries, nor before a letter.
		expect(matchMentionSuggestions('rel', [], extras).map((row) => row.kind)).toEqual([
			'conversation',
			'conversation',
		])
		expect(matchMentionSuggestions('conversation', [], extras)).toEqual([])
		expect(
			matchMentionSuggestions('', [], extras).filter((row) => row.kind === 'conversation'),
		).toEqual([])
	})

	it('goes on with no conversations when they cannot be listed', async () => {
		const named = await loadNamedThings({
			cwd: root,
			conversations: async () => {
				throw new Error('index is locked')
			},
		})
		expect(named.conversations).toEqual([])
	})
})

describe('what the model is told of a message that names them', () => {
	const id = '019a0000-0000-7000-8000-000000000001'
	const known: KnownMentions = {
		agents: new Set(['plan']),
		skills: new Set(['pdf']),
		plugins: new Map([['kit', ['kit__lint']]]),
		conversations: new Map([['Release (conversation)', { id, title: 'Release </x>' }]]),
	}
	const message =
		'@"pdf (skill)" @"kit (plugin)" @"Release (conversation)" @"pdf (skill)" and @"gone (skill)"'

	it('is one note for each, with how to use it', () => {
		const notes = namedMentionNotes(message, undefined, known) ?? ''

		expect(notes.match(/<mentioned-skill name="pdf">/g)).toHaveLength(1)
		expect(notes).toContain('<mentioned-plugin name="kit">')
		expect(notes).toContain('Its skills: kit__lint.')
		expect(notes).toContain(`conversation_id ${id}`)
		expect(notes).toContain('read_past_conversation')
		expect(notes).not.toContain('gone')
		// A title is only a name: it opens and closes nothing in the note.
		expect(notes).not.toContain('</x>')
	})

	it('is the same beside the message the terminal sends, which stays as typed', () => {
		const expanded = expandFileMentions(message, root, undefined, known)
		expect(expanded.sendText.startsWith(message)).toBe(true)
		expect(expanded.inlined).toBe(namedMentionNotes(message, undefined, known))
		expect(expanded.attached).toEqual([])
	})

	it('is nothing for a name inside a paste or inside an address', () => {
		const pasted = 'see @"pdf (skill)"'
		expect(namedMentionNotes(pasted, [{ start: 0, end: pasted.length }], known)).toBeUndefined()
		expect(namedMentionNotes(pasted, [], known)).toContain('mentioned-skill')
		expect(namedMentionNotes('mail ops@agent-plan today', undefined, known)).toBeUndefined()
		expect(namedMentionNotes('ask @agent-plan today', undefined, known)).toContain('"plan"')
	})

	it('names no more conversations than a message may', () => {
		const many = new Map(
			Array.from({ length: 20 }, (_, at) => [
				`c${at} (conversation)`,
				{ id: `id-${at}`, title: `c${at}` },
			]),
		)
		const text = [...many.keys()].map((label) => `@"${label}"`).join(' ')
		const notes = namedMentionNotes(text, undefined, { conversations: many }) ?? ''
		expect(notes.match(/- conversation_id /g)).toHaveLength(16)
	})
})

describe('the earlier conversations of a project whose logs are still unread', () => {
	async function listed(syncPending: boolean, asked: boolean) {
		const listSessions = vi.fn(async () => [])
		const sessions = { root, slug: 's', projectId: 'p', index: { syncPending, listSessions } }
		await loadMentionSources({
			cwd: root,
			asked,
			history: () => [sessions as never, undefined],
		})
		return listSessions.mock.calls.length
	}

	it('are not listed at a start, which would read every log', async () => {
		expect(await listed(true, false)).toBe(0)
	})

	it('are listed once something is named, or where the logs are read already', async () => {
		expect(await listed(true, true)).toBe(1)
		expect(await listed(false, false)).toBe(1)
	})
})
