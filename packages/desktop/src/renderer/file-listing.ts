import type { DesktopApi } from '../shared/protocol.js'

export type FileListing = Awaited<ReturnType<NonNullable<DesktopApi['projectFileIndex']>>>

/**
 * The last listing read in this window. The host reads the folder anew at every ask, so this is what
 * can be searched while it does. Only one is kept: a large project's listing is large.
 */
let held: { of: string; listing: FileListing } | undefined
let forgotten = 0

/** Drops what is held, and what is still being read: what may be listed has changed. */
export function forgetListing(): void {
	held = undefined
	forgotten += 1
}

/** Changes with every `forgetListing`, so a copy made before it is known to be out of date. */
export function listingAge(): number {
	return forgotten
}

export function heldListing(of: string): FileListing | undefined {
	return held?.of === of ? held.listing : undefined
}

const sameList = (a: readonly string[] = [], b: readonly string[] = []) =>
	a.length === b.length && a.every((item, at) => item === b[at])

const sameAdded = (a: FileListing['added'] = [], b: FileListing['added'] = []) =>
	a.length === b.length &&
	a.every((folder, at) => {
		const other = b[at]
		return (
			folder.path === other?.path &&
			folder.label === other.label &&
			sameList(folder.paths, other.paths) &&
			sameList(folder.folders, other.folders)
		)
	})

/** Keeps what `read` finds; an unchanged folder is answered with the listing already held. */
export async function readListing(of: string, read: Promise<FileListing>): Promise<FileListing> {
	const age = forgotten
	const found = await read
	const last = heldListing(of)
	const listing =
		last &&
		last.root === found.root &&
		last.truncated === found.truncated &&
		sameList(last.paths, found.paths) &&
		sameList(last.folders, found.folders) &&
		sameAdded(last.added, found.added)
			? last
			: found
	if (age === forgotten) held = { of, listing }
	return listing
}
