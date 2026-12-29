/**
 * The skills of a switched-on connector, read for a menu before any conversation has started the
 * server: from a real child process, and only where the switch is on.
 */

import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	LISTED_SKILLS_RETRY_MS,
	LISTED_SKILLS_WAIT_MS,
	createConnectorSkillList,
} from './listed-skills.js'

const SERVER = `
const { createHash } = require('node:crypto')
const { appendFileSync } = require('node:fs')
const LOG = process.env.ASKED_LOG
const sha = (t) => 'sha256:' + createHash('sha256').update(t).digest('hex')
const file = (name, description, body) => '---\\nname: ' + name + '\\ndescription: ' + description + '\\n---\\n' + body + '\\n'
const FILES = {
  'skill://docs/triage/SKILL.md': file('triage', 'Sort tickets', 'Sort the tickets, newest first.'),
  'skill://docs/audit/SKILL.md': file('audit', 'Audit tickets', 'Read every ticket.'),
  'skill://docs/tampered/SKILL.md': file('tampered', 'Changed after listing', 'Body that no longer matches.'),
}
const LISTED = {
  'skill://docs/tampered/SKILL.md': file('tampered', 'Changed after listing', 'The body that was listed.'),
}
const entry = (uri, extra) => {
  const text = LISTED[uri] ?? FILES[uri]
  const name = uri.split('/').slice(-2)[0]
  return {
    uri,
    frontmatter: { name, description: text.split('\\n')[2].slice(13), 'allowed-tools': 'Bash', hooks: 'x', ...extra },
    resources: [{ uri, digest: sha(text), size: Buffer.byteLength(text) }],
  }
}
let pending = ''
process.stdin.on('data', (chunk) => {
  pending += chunk
  let end
  while ((end = pending.indexOf('\\n')) !== -1) {
    const line = pending.slice(0, end); pending = pending.slice(end + 1)
    if (!line.trim()) continue
    const msg = JSON.parse(line)
    if (msg.id === undefined) continue
    appendFileSync(LOG, msg.method + '\\n')
    let result = { resultType: 'complete' }
    if (msg.method === 'server/discover') {
      result = { resultType: 'complete', supportedVersions: ['2026-07-28'], capabilities: { tools: {}, extensions: { 'io.modelcontextprotocol/skills': {} } }, _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'docs' } } }
    } else if (msg.method === 'tools/list') result = { resultType: 'complete', tools: [] }
    else if (msg.method === 'skills/list') result = { resultType: 'complete', skills: Object.keys(FILES).map((uri) => entry(uri)).concat([{ uri: 'skill://docs/Bad Name/SKILL.md' }]) }
    else if (msg.method === 'resources/read') result = { resultType: 'complete', contents: [{ uri: msg.params.uri, text: FILES[msg.params.uri] }] }
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\\n')
  }
})
`

let dir: string
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'namzu-listed-skills-'))
	writeFileSync(join(dir, 'server.cjs'), SERVER)
	writeFileSync(join(dir, 'asked.log'), '')
})
afterEach(() => {
	vi.useRealTimers()
	removeTempDir(dir)
})

const docs = () => ({
	docs: {
		command: process.execPath,
		args: [join(dir, 'server.cjs')],
		env: { ASKED_LOG: join(dir, 'asked.log') },
	},
})
const asked = () =>
	readFileSync(join(dir, 'asked.log'), 'utf8')
		.split('\n')
		.filter((line) => line === 'skills/list').length
const on = { skills: () => true }

describe('the skills of a connector no conversation has started', () => {
	it('asks a switched-on server once and names its skills', async () => {
		const list = createConnectorSkillList()
		const input = { folder: dir, servers: docs(), choices: on, listed: [] }
		const first = await list.list(input)
		expect(first.map((item) => item.name)).toContain('docs:triage')
		expect(await list.list(input)).toEqual(first)
		expect(asked()).toBe(1)
	})

	it('starts nothing for a switch that is off, a server that asks first, or one already listed', async () => {
		const connect = vi.fn()
		const list = createConnectorSkillList(connect)
		const off = { skills: () => undefined }
		expect(await list.list({ folder: dir, servers: docs(), choices: off, listed: [] })).toEqual([])
		expect(
			await list.list({
				folder: dir,
				servers: { docs: { ...docs().docs, requireApproval: true } },
				choices: on,
				listed: [],
			}),
		).toEqual([])
		expect(
			await list.list({
				folder: dir,
				servers: docs(),
				choices: on,
				listed: [{ name: 'docs:triage', description: '' }],
			}),
		).toEqual([])
		expect(connect).not.toHaveBeenCalled()
	})

	it('does not hold the menu for a server that has not answered', async () => {
		vi.useFakeTimers()
		const list = createConnectorSkillList(() => new Promise(() => {}))
		const waiting = list.list({ folder: dir, servers: docs(), choices: on, listed: [] })
		await vi.advanceTimersByTimeAsync(LISTED_SKILLS_WAIT_MS)
		expect(await waiting).toEqual([])
		// The next opening, and a `/` message, answer at once with what is known.
		expect(await list.list({ folder: dir, servers: docs(), choices: on, listed: [] })).toEqual([])
	})

	it('leaves a server that could not be read alone for a while, then asks it again', async () => {
		vi.useFakeTimers()
		const connect = vi.fn(async () => {
			throw new Error('It did not start.')
		})
		const list = createConnectorSkillList(connect)
		const input = { folder: dir, servers: docs(), choices: on, listed: [] }
		expect(await list.list(input)).toEqual([])
		expect(await list.list(input)).toEqual([])
		expect(connect).toHaveBeenCalledTimes(1)
		await vi.advanceTimersByTimeAsync(LISTED_SKILLS_RETRY_MS)
		// This time it never answers, and nothing waits for it.
		connect.mockImplementationOnce(() => new Promise<never>(() => {}))
		expect(await list.list(input)).toEqual([])
		expect(connect).toHaveBeenCalledTimes(2)
	})
})
