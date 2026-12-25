/**
 * The person's yes for what a folder's own files start by themselves. A test about how those
 * files are read gives it first, the way a person does before any of it runs.
 */

import {
	type FolderEntriesOptions,
	answerFolderEntries,
	readFolderEntries,
} from '../config/folder-entries.js'
import { resetHookConfigProblems, takeConfigWarnings } from '../config/load.js'

export function approveFolder<T extends FolderEntriesOptions>(options: T): T {
	answerFolderEntries(options, 'run', readFolderEntries(options))
	// What reading it here said is not what the test's own reading says.
	resetHookConfigProblems()
	takeConfigWarnings()
	return options
}
