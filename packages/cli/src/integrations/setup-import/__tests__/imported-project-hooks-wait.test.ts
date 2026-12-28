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
import { git } from '../../../__fixtures__/git-repo.js'
import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import { readFolderEntries } from '../../../config/folder-entries.js'
import { mcpApprovalsPath } from '../../mcp/project-approval.js'
import { trustDir } from '../../trust/store.js'
import { applySetup, detectSetup } from '../index.js'

/**
 * A hook brought into a folder runs a command on this computer, so it waits for the person's yes
 * like any hook a folder declares. Where that cannot be promised, it is not written.
 */

let root: string
let namzu: string
let project: string
const local = () => join(project, '.namzu', 'settings.local.json')

function put(path: string, text: string): void {
	mkdirSync(dirname(path), { recursive: true })
	writeFileSync(path, text)
}

beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-setup-hooks-')))
	namzu = join(root, 'namzu')
	project = join(root, 'project')
	mkdirSync(namzu)
	mkdirSync(project)
	mkdirSync(join(root, 'home'))
	git(project, 'init', '-q')
	vi.stubEnv('HOME', join(root, 'home'))
	vi.stubEnv('NAMZU_HOME', namzu)
	vi.stubEnv('CLAUDE_CONFIG_DIR', '')
	vi.stubEnv('CODEX_HOME', '')
	// Git's own settings stay out of it: the ignore rule is written in this home.
	vi.stubEnv('GIT_CONFIG_GLOBAL', join(root, 'gitconfig'))
	vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
	vi.stubEnv('XDG_CONFIG_HOME', join(root, 'xdg'))
	trustDir(project, namzu)
	put(
		join(project, '.claude', 'settings.json'),
		JSON.stringify({
			hooks: { Stop: [{ hooks: [{ type: 'command', command: 'make lint' }] }] },
		}),
	)
})
afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(root)
})

async function takeHooks() {
	const items = await detectSetup({ project, projectOnly: true })
	return applySetup(
		items.map((item) => ({ id: item.id, names: item.names })),
		{ project, projectOnly: true },
	)
}

it('writes them for this computer, where they wait for the person’s yes', async () => {
	const result = await takeHooks()
	expect(result.failed).toEqual([])
	expect(readFileSync(local(), 'utf8')).toContain('make lint')
	const entries = readFolderEntries({ cwd: project })
	expect(entries.map((entry) => [entry.runs, entry.state])).toEqual([['make lint', 'waiting']])
})

it('does not write them when the record of approvals cannot be written', async () => {
	// A folder where the record's file belongs: it can be neither read nor replaced.
	mkdirSync(mcpApprovalsPath(namzu), { recursive: true })
	const result = await takeHooks()
	expect(result.imported).toEqual([])
	expect(result.failed.map((row) => row.name)).toEqual(['Stop: make lint'])
	expect(existsSync(local())).toBe(false)
})

it('does not write them into a settings file that Git tracks', async () => {
	put(local(), '{}\n')
	git(project, 'add', '-f', '.namzu/settings.local.json')
	const result = await takeHooks()
	expect(result.imported).toEqual([])
	expect(result.failed).toHaveLength(1)
	expect(readFileSync(local(), 'utf8')).toBe('{}\n')
})
