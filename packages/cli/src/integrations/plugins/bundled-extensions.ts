/**
 * A plugin is the package; an extension is one thing it can carry. A plugin carries signed `.nzx`
 * packages in an `extensions/` folder at its root (at most {@link MAX_BUNDLED_EXTENSIONS}).
 *
 * The package goes through the same checks as `namzu extension add` (the signature against the keys
 * this build trusts, the Namzu range, the platform), so a plugin can never make Namzu trust a new
 * key. Planning only reads; installing adds the extension OFF and unacknowledged, so turning it on
 * still shows its notice. Removing the plugin removes the extension only when no other source
 * (a file, another plugin) still added it.
 */

import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { ExtensionError } from '../extensions/errors.js'
import type { ExtensionHost, PackageInspection } from '../extensions/host.js'

export const BUNDLED_EXTENSIONS_FOLDER = 'extensions'
export const MAX_BUNDLED_EXTENSIONS = 4

/** The part of the extension host the plugin installer needs; tests give a small fake. */
export interface ExtensionSink {
	inspect(bytes: Buffer): PackageInspection
	add(
		bytes: Buffer,
		origin: { kind: 'plugin'; plugin: string },
	): { id: string; update?: { waiting: boolean } | undefined; noop?: boolean | undefined }
	dropOrigin(id: string, plugin: string): 'last' | 'kept' | 'absent'
	remove(id: string, deleteData: boolean): Promise<void>
	isLocked(id: string): boolean
}

/** A real host as the sink: the one the command layer already has. */
export const sinkOf = (host: ExtensionHost): ExtensionSink => ({
	inspect: (bytes) => host.inspect(bytes),
	add: (bytes, origin) => {
		const result = host.add(bytes, 'cli', origin)
		return { id: result.view.id, update: result.update, noop: result.noop }
	},
	dropOrigin: (id, plugin) => host.dropOrigin(id, plugin),
	remove: (id, deleteData) => host.remove(id, deleteData),
	isLocked: (id) => host.isLocked(id),
})

export interface BundledExtensionPlan {
	/** The path inside the plugin, with `/`. */
	readonly file: string
	/** What the package says it is; absent when it was refused before that could be read. */
	readonly id?: string
	readonly name?: string
	readonly version?: string
	readonly publisher?: string
	readonly dev?: boolean
	readonly status: 'ok' | 'refused'
	readonly reason?: string
	/** What it asks for, in the words `namzu extension add` prints. */
	readonly asks: readonly string[]
	/** How it compares with an extension of this id that is already added. */
	readonly installed?: PackageInspection['installed']
	/** sha256 of the package file, recorded so a later check names the file. */
	readonly sha256: string
}

export interface BundledPlan {
	readonly extensions: readonly BundledExtensionPlan[]
	/** Sentences for the person: what was refused, and what is already added. */
	readonly warnings: readonly string[]
	/** A reason the whole plugin is refused (too many packages). */
	readonly refusal?: string
}

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

/** The `.nzx` files directly inside `<root>/extensions`, by name; links and other files are not listed. */
export function listBundledPackages(root: string): {
	names: string[]
	folder: string
	skipped: string[]
} {
	const folder = join(root, BUNDLED_EXTENSIONS_FOLDER)
	let names: string[]
	try {
		names = readdirSync(folder).sort()
	} catch {
		return { names: [], folder, skipped: [] }
	}
	const found: string[] = []
	const skipped: string[] = []
	for (const name of names) {
		const stat = lstatSync(join(folder, name))
		if (stat.isFile() && name.endsWith('.nzx')) found.push(name)
		else skipped.push(name)
	}
	return { names: found, folder, skipped }
}

/** Read what the plugin carries. Reads only: nothing is written to the extension store. */
export function planBundledExtensions(
	root: string,
	sink: (() => ExtensionSink) | undefined,
): BundledPlan {
	const listing = listBundledPackages(root)
	const names = listing.names
	const warnings: string[] = []
	for (const name of listing.skipped)
		warnings.push(`extensions/${name} is not a .nzx package and was ignored.`)
	if (names.length === 0) return { extensions: [], warnings }
	if (names.length > MAX_BUNDLED_EXTENSIONS)
		return {
			extensions: [],
			warnings,
			refusal: `The plugin carries ${names.length} extensions; a plugin may carry at most ${MAX_BUNDLED_EXTENSIONS}.`,
		}
	const extensions: BundledExtensionPlan[] = []
	let host: ExtensionSink | undefined
	for (const name of names) {
		const file = `${BUNDLED_EXTENSIONS_FOLDER}/${name}`
		const bytes = readFileSync(join(listing.folder, name))
		const digest = sha256(bytes)
		try {
			host ??= sink?.()
			if (host === undefined)
				throw new ExtensionError('bad-package', 'no-host', 'Extensions cannot be checked here.')
			const found = host.inspect(bytes)
			const clash = found.installed
			if (clash?.compared === 'conflict') {
				extensions.push({
					file,
					id: found.id,
					name: found.name,
					version: found.version,
					publisher: found.publisher,
					dev: found.dev,
					status: 'refused',
					reason: `${found.name} ${found.version} is already added with other contents; a changed package needs a higher version.`,
					asks: found.asks,
					installed: clash,
					sha256: digest,
				})
				warnings.push(
					`The extension ${found.name} is already added at version ${clash.version} with other contents, so this plugin's copy is not added.`,
				)
				continue
			}
			if (clash?.compared === 'older')
				warnings.push(
					`The extension ${found.name} is already added at version ${clash.version}; this plugin ships ${found.version} and does not replace it.`,
				)
			extensions.push({
				file,
				id: found.id,
				name: found.name,
				version: found.version,
				publisher: found.publisher,
				dev: found.dev,
				status: 'ok',
				asks: found.asks,
				...(clash ? { installed: clash } : {}),
				sha256: digest,
			})
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error)
			extensions.push({ file, status: 'refused', reason, asks: [], sha256: digest })
			warnings.push(`The extension ${file} was not added: ${reason}`)
		}
	}
	return { extensions, warnings }
}

export interface BundledAddOutcome {
	readonly id: string
	readonly status: 'added' | 'exists' | 'updated' | 'staged' | 'refused' | 'failed'
	readonly reason?: string
}

/**
 * Add each checked extension, off and unacknowledged, recording the plugin as an origin. A failure
 * leaves the plugin installed; the outcome says which one failed so a retry (the same install) adds it.
 */
export function addBundledExtensions(
	root: string,
	plan: readonly BundledExtensionPlan[],
	plugin: string,
	sink: ExtensionSink | undefined,
): BundledAddOutcome[] {
	const out: BundledAddOutcome[] = []
	for (const item of plan) {
		if (item.id === undefined || item.status !== 'ok') {
			out.push({
				id: item.id ?? item.file,
				status: 'refused',
				...(item.reason ? { reason: item.reason } : {}),
			})
			continue
		}
		try {
			if (sink === undefined)
				throw new ExtensionError('bad-package', 'no-host', 'Extensions cannot be added here.')
			// An older package never replaces what is added (the host refuses it), so it is not offered again.
			if (item.installed?.compared === 'older') {
				out.push({ id: item.id, status: 'exists' })
				continue
			}
			const bytes = readFileSync(join(root, item.file))
			if (sha256(bytes) !== item.sha256)
				throw new ExtensionError(
					'bad-package',
					'changed',
					'The package changed after it was checked.',
				)
			const result = sink.add(bytes, { kind: 'plugin', plugin })
			const status =
				item.installed === undefined
					? 'added'
					: item.installed.compared === 'newer'
						? result.update?.waiting
							? 'staged'
							: 'updated'
						: 'exists'
			out.push({ id: item.id, status })
		} catch (error) {
			out.push({
				id: item.id,
				status: 'failed',
				reason: error instanceof Error ? error.message : String(error),
			})
		}
	}
	return out
}

export interface BundledRemoveOutcome {
	readonly id: string
	/** `removed`: nothing else added it and it is gone; `kept`: a file or another plugin still has it; `needs-admin`: locked. */
	readonly status: 'removed' | 'kept' | 'needs-admin' | 'failed'
	readonly reason?: string
}

/**
 * The plugin is gone: let go of each extension it carried. An extension goes away only when this
 * plugin was the last place it was added from; its data stays unless asked, and a locked one stays
 * (the person unlocks it on its own screen).
 */
export async function releaseBundledExtensions(
	ids: readonly string[],
	plugin: string,
	sink: ExtensionSink | undefined,
	options: { deleteData: boolean },
): Promise<BundledRemoveOutcome[]> {
	const out: BundledRemoveOutcome[] = []
	for (const id of ids) {
		if (sink === undefined) {
			out.push({ id, status: 'kept' })
			continue
		}
		try {
			const verdict = sink.dropOrigin(id, plugin)
			if (verdict !== 'last') {
				out.push({ id, status: 'kept' })
				continue
			}
			if (sink.isLocked(id)) {
				out.push({ id, status: 'needs-admin' })
				continue
			}
			await sink.remove(id, options.deleteData)
			out.push({ id, status: 'removed' })
		} catch (error) {
			out.push({
				id,
				status: 'failed',
				reason: error instanceof Error ? error.message : String(error),
			})
		}
	}
	return out
}
