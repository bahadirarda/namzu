import type { LibraryFileView } from '../shared/library-protocol.js'

/** The files whose name holds what was typed, in the order given. */
export function filesNamed(files: readonly LibraryFileView[], query: string): LibraryFileView[] {
	const wanted = query.trim().normalize('NFC').toLocaleLowerCase()
	if (!wanted) return [...files]
	return files.filter((file) => file.name.normalize('NFC').toLocaleLowerCase().includes(wanted))
}

/** When a conversation last wrote it or handed it over. */
export function libraryDate(file: LibraryFileView): string {
	return new Date(file.at).toLocaleDateString(undefined, { dateStyle: 'medium' })
}

/** Newest first by the date each row shows: an edit outside a conversation does not move a row. */
export function newestFirst(files: readonly LibraryFileView[]): LibraryFileView[] {
	return [...files].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}
