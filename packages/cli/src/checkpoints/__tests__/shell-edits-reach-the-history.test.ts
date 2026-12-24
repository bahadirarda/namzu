import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BashTool, type ToolContext } from '@namzu/sdk'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { git } from '../../__fixtures__/git-repo.js'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { FileCheckpointStore } from '../store.js'
import { withWorkspaceCheckpoints } from '../wrap.js'

/**
 * A real `sed -i` through the real bash tool, wrapped the way a session wraps
 * it, in each place a person's project can be: the history has to hold the
 * edit, or say plainly that it could not.
 */

let root: string
let cwd: string
let store: FileCheckpointStore
const turnId = 'sed-turn'
// The sed that ships with macOS reads the word after -i as a backup suffix, so
// an edit in place with no backup is written with an empty one there.
const sedInPlace = process.platform === 'darwin' ? "sed -i ''" : 'sed -i'

beforeEach(async () => {
	root = await realpath(await mkdtemp(join(tmpdir(), 'namzu-shell-edit-')))
	cwd = join(root, 'project')
	await mkdir(cwd)
	store = new FileCheckpointStore(join(root, 'history'), cwd)
	store.beginTurn('Edit with sed', turnId)
})

afterEach(() => removeTempDir(root))

function run(command: string, input: object = {}, extra: object = {}) {
	const context = {
		turnId,
		toolUseId: 'call-1',
		workingDirectory: cwd,
		log: () => undefined,
		...extra,
	} as unknown as ToolContext
	return withWorkspaceCheckpoints(BashTool, store).execute(
		{ command, timeout: 20_000, ...input },
		context,
	)
}

async function undoAll() {
	const preview = await store.previewUndo(turnId)
	await store.undo(turnId, { planToken: preview.planToken })
	return preview
}

it('records and restores a sed -i in a Git project', async () => {
	git(cwd, 'init', '-q')
	await writeFile(join(cwd, 'a.txt'), 'hello\n')
	await run(`${sedInPlace} 's/hello/bye/' a.txt`)
	await expect(readFile(join(cwd, 'a.txt'), 'utf8')).resolves.toBe('bye\n')
	const preview = await undoAll()
	expect(preview.files.map((f) => f.rel)).toEqual(['a.txt'])
	expect(preview.uncoveredShell).toBe(false)
	await expect(readFile(join(cwd, 'a.txt'), 'utf8')).resolves.toBe('hello\n')
})

it('records and restores a sed -i in a folder that is not a Git checkout', async () => {
	await writeFile(join(cwd, 'a.txt'), 'hello\n')
	await mkdir(join(cwd, 'node_modules'))
	await writeFile(join(cwd, 'node_modules', 'dep.js'), 'dep')
	await run(`${sedInPlace} 's/hello/bye/' a.txt; echo changed > node_modules/dep.js`)
	const preview = await undoAll()
	expect(preview.files.map((f) => f.rel)).toEqual(['a.txt'])
	expect(preview.uncoveredShell).toBe(false)
	await expect(readFile(join(cwd, 'a.txt'), 'utf8')).resolves.toBe('hello\n')
})

it('records a sed -i made through workdir', async () => {
	git(cwd, 'init', '-q')
	await mkdir(join(cwd, 'sub'))
	await writeFile(join(cwd, 'sub', 'a.txt'), 'hello\n')
	await run(`${sedInPlace} 's/hello/bye/' a.txt`, { workdir: 'sub' })
	const preview = await undoAll()
	expect(preview.files.map((f) => f.rel)).toEqual(['sub/a.txt'])
	await expect(readFile(join(cwd, 'sub', 'a.txt'), 'utf8')).resolves.toBe('hello\n')
})

it('says so when a sed -i ran in a sandbox', async () => {
	git(cwd, 'init', '-q')
	await writeFile(join(cwd, 'a.txt'), 'hello\n')
	await run(`${sedInPlace} 's/hello/bye/' a.txt`, {}, { sandbox: {} })
	expect(await store.previewUndo(turnId)).toMatchObject({ files: [], uncoveredShell: true })
})
