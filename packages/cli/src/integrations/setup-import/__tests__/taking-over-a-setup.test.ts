import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import { readUserMcpServers } from '../../mcp/user-config.js'
import { type SetupOptions, applySetup, detectSetup } from '../index.js'

/**
 * A person brings over the setup of the two other agent programs: what is listed is what gets
 * written, a second look lists nothing, and what they already had stays as it was.
 */

let root: string
let home: string
let namzu: string
let project: string

function put(path: string, text: string): void {
	mkdirSync(dirname(path), { recursive: true })
	writeFileSync(path, text)
}
const read = (path: string) => readFileSync(path, 'utf8')
const skill = (name: string) => `---\nname: ${name}\ndescription: does ${name}\n---\nSteps.\n`

beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-setup-')))
	home = join(root, 'home')
	namzu = join(root, 'namzu')
	project = join(root, 'project')
	mkdirSync(join(project, '.git'), { recursive: true })
	mkdirSync(namzu)
	vi.stubEnv('HOME', home)
	vi.stubEnv('NAMZU_HOME', namzu)
	vi.stubEnv('CLAUDE_CONFIG_DIR', '')
	vi.stubEnv('CODEX_HOME', '')

	put(join(home, '.claude', 'CLAUDE.md'), 'Answer briefly.\n')
	put(join(home, '.claude', 'skills', 'release-notes', 'SKILL.md'), skill('release-notes'))
	put(
		join(home, '.claude', 'settings.json'),
		JSON.stringify({
			hooks: {
				PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'true' }] }],
			},
		}),
	)
	put(
		join(home, '.claude.json'),
		JSON.stringify({
			mcpServers: { docs: { command: 'docs-server', args: ['--stdio'] } },
		}),
	)
	put(join(home, '.codex', 'AGENTS.md'), 'Prefer small diffs.\n')
	put(
		join(home, '.codex', 'config.toml'),
		'[mcp_servers.tickets]\ncommand = "tickets-server"\nargs = ["serve"]\n',
	)
	put(join(home, '.codex', 'skills', 'triage', 'SKILL.md'), skill('triage'))
	put(join(home, '.codex', 'prompts', 'review.md'), 'Review this change.\n')
	put(join(project, 'CLAUDE.md'), 'Use pnpm.\n')
	put(join(project, '.claude', 'skills', 'deploy', 'SKILL.md'), skill('deploy'))
})
afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(root)
})

const options = (): SetupOptions => ({ project })
const everything = async () =>
	(await detectSetup(options())).map((item) => ({
		id: item.id,
		names: item.names,
	}))

it('lists what both programs have and writes it where Namzu reads its own', async () => {
	const listed = Object.fromEntries(
		(await detectSetup(options())).map((item) => [item.id, item.names]),
	)
	expect(listed).toEqual({
		'claude:personal:instructions': ['~/.claude/CLAUDE.md'],
		'claude:personal:skills': ['release-notes'],
		'claude:personal:mcp': ['docs'],
		'claude:personal:hooks': ['PreToolUse Bash: true'],
		'claude:project:instructions': ['CLAUDE.md'],
		'claude:project:skills': ['deploy'],
		'codex:personal:instructions': ['~/.codex/AGENTS.md'],
		'codex:personal:mcp': ['tickets'],
		'codex:personal:skills': ['triage'],
		'codex:personal:prompts': ['review'],
	})
	// Looking writes nothing.
	expect(existsSync(join(namzu, 'AGENTS.md'))).toBe(false)
	expect(existsSync(join(project, 'AGENTS.md'))).toBe(false)

	const result = await applySetup(await everything(), options())
	expect(result.failed).toEqual([])
	expect(result.imported).toHaveLength(10)
	// The instructions stay one file: Namzu's own only names the other's.
	expect(read(join(namzu, 'AGENTS.md'))).toBe('@~/.claude/CLAUDE.md\n@~/.codex/AGENTS.md\n')
	expect(read(join(project, 'AGENTS.md'))).toBe('@CLAUDE.md\n')
	expect(read(join(namzu, 'skills', 'release-notes', 'SKILL.md'))).toBe(skill('release-notes'))
	expect(read(join(namzu, 'skills', 'triage', 'SKILL.md'))).toBe(skill('triage'))
	expect(read(join(project, '.namzu', 'skills', 'deploy', 'SKILL.md'))).toBe(skill('deploy'))
	expect(read(join(namzu, 'commands', 'review.md'))).toBe('Review this change.\n')
	expect(
		readUserMcpServers({})
			.map((server) => server.name)
			.sort(),
	).toEqual(['docs', 'tickets'])
	expect(read(join(namzu, 'config.yaml'))).toContain('PreToolUse')

	// What has been taken over is not offered again.
	expect(await detectSetup(options())).toEqual([])
})

it('leaves what the person already has as it is', async () => {
	put(join(namzu, 'AGENTS.md'), 'My own rules.\n')
	put(join(project, 'AGENTS.md'), 'The project’s own.\n')
	put(join(namzu, 'skills', 'triage', 'SKILL.md'), `${skill('triage')}mine\n`)
	put(join(namzu, 'commands', 'review.md'), 'My review.\n')
	const ids = (await detectSetup(options())).map((item) => item.id)
	expect(ids).not.toContain('claude:personal:instructions')
	expect(ids).not.toContain('claude:project:instructions')
	expect(ids).not.toContain('codex:personal:skills')
	expect(ids).not.toContain('codex:personal:prompts')

	await applySetup(await everything(), options())
	expect(read(join(namzu, 'AGENTS.md'))).toBe('My own rules.\n')
	expect(read(join(project, 'AGENTS.md'))).toBe('The project’s own.\n')
	expect(read(join(namzu, 'skills', 'triage', 'SKILL.md'))).toBe(`${skill('triage')}mine\n`)
	expect(read(join(namzu, 'commands', 'review.md'))).toBe('My review.\n')
})

it('does not replace what arrived between the look and the yes', async () => {
	const chosen = await everything()
	put(join(namzu, 'AGENTS.md'), 'Written meanwhile.\n')
	put(join(project, 'AGENTS.md'), 'Written meanwhile.\n')
	put(join(namzu, 'commands', 'review.md'), 'Written meanwhile.\n')
	await applySetup(chosen, options())
	for (const path of [
		join(namzu, 'AGENTS.md'),
		join(project, 'AGENTS.md'),
		join(namzu, 'commands', 'review.md'),
	])
		expect(read(path)).toBe('Written meanwhile.\n')
})

it('writes only what was ticked', async () => {
	const result = await applySetup(
		[
			{ id: 'codex:personal:mcp', names: ['tickets', 'not-listed'] },
			{ id: 'claude:personal:skills', names: [] },
		],
		options(),
	)
	expect(result).toEqual({
		imported: [{ id: 'codex:personal:mcp', names: ['tickets'] }],
		failed: [],
	})
	expect(readUserMcpServers({}).map((server) => server.name)).toEqual(['tickets'])
	expect(existsSync(join(namzu, 'skills'))).toBe(false)
	expect(existsSync(join(namzu, 'AGENTS.md'))).toBe(false)
})
