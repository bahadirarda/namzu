import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MANIFEST, skill, write } from '../../__fixtures__/plugin-source.js'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	buildPackage,
	makeKey,
	sampleManifest,
	trustedFrom,
} from '../extensions/__fixtures__/package-builder.js'
import { ExtensionHost } from '../extensions/host.js'
import { originsOf } from '../extensions/store.js'
import { type ExtensionSink, MAX_BUNDLED_EXTENSIONS, sinkOf } from './bundled-extensions.js'
import { releaseBundledExtensions } from './bundled-extensions.js'
import { readInstallManifest } from './install-manifest.js'
import { planInstall } from './install-plan.js'
import { extensionLines, renderInstallPreview } from './install-preview.js'
import { commitInstall, removeInstall } from './install.js'

const pub = makeKey('pub-test')
const lic = makeKey('lic-test')
const ID = 'com.example.stub-recorder'
const NOW = new Date('2026-12-06T10:00:00.000Z')

let root: string
let home: string
let cwd: string
const hosts: ExtensionHost[] = []

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'plugin-ext-'))
	home = join(root, 'home')
	cwd = join(root, 'app')
	mkdirSync(home, { recursive: true })
	mkdirSync(cwd, { recursive: true })
})
afterEach(async () => {
	for (const h of hosts.splice(0)) await h.stopSupervision()
	removeTempDir(root)
})

function newHost(): ExtensionHost {
	const host = new ExtensionHost({
		home,
		hostVersion: '53.5.0',
		kind: 'cli',
		env: {},
		locale: () => 'en',
		compiledKeys: [trustedFrom(pub)],
	})
	hosts.push(host)
	return host
}

const pkg = (version = '1.0.0', mutate?: (m: never) => void) =>
	buildPackage({
		manifest: sampleManifest(mutate as never, { version, keyId: pub.id }),
		publisherKey: pub,
		licenseKey: lic,
	})

/** A plugin folder with a skill and the given packages under `extensions/`. */
function plugin(name: string, packages: Record<string, Buffer>): string {
	const dir = join(root, name)
	write(dir, {
		[MANIFEST]: { name, version: '1.0.0', description: `The ${name} plugin.` },
		'skills/notes/SKILL.md': skill('notes'),
	})
	for (const [file, bytes] of Object.entries(packages)) {
		mkdirSync(join(dir, 'extensions'), { recursive: true })
		writeFileSync(join(dir, 'extensions', file), bytes)
	}
	return dir
}

const where = (host: ExtensionHost) => ({
	home,
	now: NOW,
	scope: 'user' as const,
	cwd,
	consent: { by: 'test', nonInteractive: true },
	extensions: () => sinkOf(host),
})

describe('a plugin that carries an extension', () => {
	it('plans it read-only: what it asks for is listed and nothing is added', async () => {
		const host = newHost()
		const dir = plugin('suite', { 'recorder.nzx': pkg() })
		const plan = await planInstall(
			{ kind: 'path', path: dir },
			{ home, cwd, extensions: () => sinkOf(host) },
		)
		expect(plan.extensions).toHaveLength(1)
		expect(plan.extensions[0]).toMatchObject({
			status: 'ok',
			id: ID,
			file: 'extensions/recorder.nzx',
		})
		expect(plan.extensions[0]?.asks.length).toBeGreaterThan(0)
		expect(host.list()).toEqual([])
		expect(existsSync(join(home, 'extensions', ID))).toBe(false)
		const text = renderInstallPreview(plan, { scopeLine: 'scope: user' })
		expect(text).toContain('Adds the extension')
		expect(text).toContain('It stays off until you read its notice and turn it on.')
		expect(extensionLines(plan).join('\n')).toContain('It asks for:')
	})

	it('adds the extension off and unacknowledged, with the plugin as its origin', async () => {
		const host = newHost()
		const plan = await planInstall(
			{ kind: 'path', path: plugin('suite', { 'recorder.nzx': pkg() }) },
			{ home, cwd, extensions: () => sinkOf(host) },
		)
		const outcome = commitInstall(plan, where(host))
		expect(outcome.extensions).toEqual([{ id: ID, status: 'added' }])
		const [view] = host.list()
		expect(view).toMatchObject({ id: ID, enabled: false, state: 'added' })
		expect(view?.needs).toContain('notice')
		expect(view?.origins).toEqual([{ kind: 'plugin', plugin: plan.id }])
		expect(view?.record).toBeUndefined()
		const recorded = readInstallManifest(home, plan.id)
		expect(recorded.state === 'ok' && recorded.manifest.bundledExtensions?.[0]?.id).toBe(ID)
	})

	it('installs the plugin without an extension that is refused', async () => {
		const stranger = makeKey('stranger')
		const untrusted = buildPackage({
			manifest: sampleManifest(undefined, { version: '1.0.0', keyId: stranger.id }),
			publisherKey: stranger,
			licenseKey: lic,
		})
		const host = newHost()
		const plan = await planInstall(
			{ kind: 'path', path: plugin('suite', { 'recorder.nzx': untrusted }) },
			{ home, cwd, extensions: () => sinkOf(host) },
		)
		expect(plan.extensions[0]?.status).toBe('refused')
		expect(plan.warnings.join(' ')).toContain('was not added')
		const outcome = commitInstall(plan, where(host))
		expect(outcome.outcome).toBe('installed')
		expect(outcome.extensions?.[0]?.status).toBe('refused')
		expect(host.list()).toEqual([])
	})

	it('refuses a plugin that carries more than the limit', async () => {
		const host = newHost()
		const files: Record<string, Buffer> = {}
		for (let i = 0; i <= MAX_BUNDLED_EXTENSIONS; i++) files[`e${i}.nzx`] = pkg()
		await expect(
			planInstall(
				{ kind: 'path', path: plugin('crowd', files) },
				{ home, cwd, extensions: () => sinkOf(host) },
			),
		).rejects.toThrow(/at most 4/)
	})

	it('ignores a file that is not a package and says so', async () => {
		const host = newHost()
		const dir = plugin('suite', { 'recorder.nzx': pkg() })
		writeFileSync(join(dir, 'extensions', 'README.txt'), 'hello')
		const plan = await planInstall(
			{ kind: 'path', path: dir },
			{ home, cwd, extensions: () => sinkOf(host) },
		)
		expect(plan.warnings.join(' ')).toContain('extensions/README.txt is not a .nzx package')
		expect(plan.extensions).toHaveLength(1)
	})

	it('does not turn the extension on when the plugin is turned on, and a failed add leaves the plugin', async () => {
		const host = newHost()
		const plan = await planInstall(
			{ kind: 'path', path: plugin('suite', { 'recorder.nzx': pkg() }) },
			{ home, cwd, extensions: () => sinkOf(host) },
		)
		const broken: ExtensionSink = {
			...sinkOf(host),
			add: () => {
				throw new Error('The folder is locked by another Namzu.')
			},
		}
		const outcome = commitInstall(plan, { ...where(host), extensions: () => broken })
		expect(outcome.outcome).toBe('installed')
		expect(outcome.extensions?.[0]).toMatchObject({ status: 'failed' })
		expect(host.list()).toEqual([])
		// The same install again adds it: the plugin is already there.
		const again = await planInstall(
			{ kind: 'path', path: plugin('suite', { 'recorder.nzx': pkg() }) },
			{ home, cwd, extensions: () => sinkOf(host) },
		)
		const retried = commitInstall(again, where(host))
		expect(retried.outcome).toBe('already-installed')
		expect(retried.extensions?.[0]).toMatchObject({ status: 'added' })
		expect(host.list()[0]?.enabled).toBe(false)
	})
})

describe('one extension from several places', () => {
	it('records a second plugin as another origin and keeps the extension until the last goes', async () => {
		const host = newHost()
		const first = await planInstall(
			{ kind: 'path', path: plugin('one', { 'recorder.nzx': pkg() }) },
			{ home, cwd, extensions: () => sinkOf(host) },
		)
		commitInstall(first, where(host))
		const second = await planInstall(
			{ kind: 'path', path: plugin('two', { 'recorder.nzx': pkg() }) },
			{ home, cwd, extensions: () => sinkOf(host) },
		)
		expect(second.extensions[0]?.installed?.compared).toBe('same')
		const added = commitInstall(second, where(host))
		expect(added.extensions?.[0]?.status).toBe('exists')
		expect(host.list()[0]?.origins).toHaveLength(2)

		const gone = removeInstall(first.id, { scope: 'user' }, { home, now: NOW, deleteData: false })
		const released = await releaseBundledExtensions(
			gone.bundledExtensions ?? [],
			first.id,
			sinkOf(host),
			{
				deleteData: false,
			},
		)
		expect(released).toEqual([{ id: ID, status: 'kept' }])
		expect(host.list()).toHaveLength(1)

		const last = removeInstall(second.id, { scope: 'user' }, { home, now: NOW, deleteData: false })
		const final = await releaseBundledExtensions(
			last.bundledExtensions ?? [],
			second.id,
			sinkOf(host),
			{
				deleteData: false,
			},
		)
		expect(final).toEqual([{ id: ID, status: 'removed' }])
		expect(host.list()).toEqual([])
	})

	it('keeps an extension that a file added when the plugin goes', async () => {
		const host = newHost()
		host.add(pkg())
		const plan = await planInstall(
			{ kind: 'path', path: plugin('suite', { 'recorder.nzx': pkg() }) },
			{ home, cwd, extensions: () => sinkOf(host) },
		)
		commitInstall(plan, where(host))
		expect(host.list()[0]?.origins).toEqual([{ kind: 'file' }, { kind: 'plugin', plugin: plan.id }])
		const gone = removeInstall(plan.id, { scope: 'user' }, { home, now: NOW, deleteData: false })
		const released = await releaseBundledExtensions(
			gone.bundledExtensions ?? [],
			plan.id,
			sinkOf(host),
			{
				deleteData: true,
			},
		)
		expect(released).toEqual([{ id: ID, status: 'kept' }])
		expect(host.list()).toHaveLength(1)
	})

	it('keeps the installed one when the plugin ships an older version, and refuses a changed one at the same version', async () => {
		const host = newHost()
		host.add(pkg('2.0.0'))
		const older = await planInstall(
			{ kind: 'path', path: plugin('old', { 'recorder.nzx': pkg('1.0.0') }) },
			{ home, cwd, extensions: () => sinkOf(host) },
		)
		expect(older.extensions[0]?.installed?.compared).toBe('older')
		expect(older.warnings.join(' ')).toContain('does not replace it')
		// Installing it must not report a failure: the added version stays and the plugin installs.
		const done = commitInstall(older, where(host))
		expect(done.extensions).toEqual([{ id: ID, status: 'exists' }])
		expect(host.list()[0]?.version).toBe('2.0.0')
		const changed = await planInstall(
			{
				kind: 'path',
				path: plugin('changed', {
					'recorder.nzx': pkg('2.0.0', ((m: { description: { en: string } }) => {
						m.description.en = 'Another description.'
					}) as never),
				}),
			},
			{ home, cwd, extensions: () => sinkOf(host) },
		)
		expect(changed.extensions[0]).toMatchObject({ status: 'refused' })
		expect(host.list()[0]?.version).toBe('2.0.0')
	})

	it('reads a state written before origins as one file', () => {
		expect(originsOf({})).toEqual([{ kind: 'file' }])
		expect(originsOf({ origins: [] })).toEqual([{ kind: 'file' }])
	})

	it('leaves a locked extension in place and says so', async () => {
		const sink: ExtensionSink = {
			inspect: () => {
				throw new Error('unused')
			},
			add: () => ({ id: ID }),
			dropOrigin: () => 'last',
			remove: async () => {
				throw new Error('must not be called')
			},
			isLocked: () => true,
		}
		expect(await releaseBundledExtensions([ID], 'suite@x', sink, { deleteData: false })).toEqual([
			{ id: ID, status: 'needs-admin' },
		])
	})

	it('deletes what it collected only when asked', async () => {
		const host = newHost()
		const plan = await planInstall(
			{ kind: 'path', path: plugin('suite', { 'recorder.nzx': pkg() }) },
			{ home, cwd, extensions: () => sinkOf(host) },
		)
		commitInstall(plan, where(host))
		mkdirSync(join(home, 'extensions', ID, 'data'), { recursive: true })
		writeFileSync(join(home, 'extensions', ID, 'data', 'kept.txt'), 'x')
		const gone = removeInstall(plan.id, { scope: 'user' }, { home, now: NOW, deleteData: false })
		await releaseBundledExtensions(gone.bundledExtensions ?? [], plan.id, sinkOf(host), {
			deleteData: false,
		})
		expect(readFileSync(join(home, 'extensions', ID, 'data', 'kept.txt'), 'utf8')).toBe('x')
	})
})
