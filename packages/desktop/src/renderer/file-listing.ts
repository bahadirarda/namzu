import type { DesktopApi } from '../shared/protocol.js'

export type FileListing = Awaited<ReturnType<NonNullable<DesktopApi['projectFileIndex']>>>

/**
 * The last listing read in this window. The host reads the folder anew at every ask, so this is what
 * can be searched while it does. Only one is kept: a large project's listing is large.
 */
let held: { of: string; listing: FileListing } | undefined

export function heldListing(of: string): FileListing | undefined {
	return held?.of === of ? held.listing : undefined
}

const sameList = (a: readonly string[] = [], b: readonly string[] = []) =>
	a.length === b.length && a.every((item, at) => item === b[at])

/** Keeps what `read` finds; an unchanged folder is answered with the listing already held. */
export async function readListing(of: string, read: Promise<FileListing>): Promise<FileListing> {
	const found = await read
	const last = heldListing(of)
	const listing =
		last &&
		last.root === found.root &&
		last.truncated === found.truncated &&
		sameList(last.paths, found.paths) &&
		sameList(last.folders, found.folders)
			? last
			: found
	held = { of, listing }
	return listing
}
