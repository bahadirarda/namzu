import { fileURLToPath } from 'node:url'

/**
 * A file named from where the main process's files sit. The build puts every module into a few files
 * of one folder, so a module kept in a folder of its own cannot name a file from its own place.
 */
export const fromMainFiles = (path: string): string => fileURLToPath(new URL(path, import.meta.url))
