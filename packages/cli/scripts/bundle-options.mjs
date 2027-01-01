// Options of the bundle that a test also reads, so that the test and the build cannot disagree.
import nodePath from 'node:path'

/**
 * `process.env.NODE_ENV` is fixed to "production" in the text of the bundle.
 *
 * The renderer's React takes its development build unless NODE_ENV says "production", and the
 * development build copies and compares every prop of every component it draws into a profiling
 * record that is never freed. A long reply is a prop that is the whole text, so memory and work
 * grew with the square of the reply and one of about 130 KB ended the process. The choice is made
 * here, in the bundle, and not by writing NODE_ENV into the process: that environment is what the
 * shell tool hands to every command the person's agent runs.
 */
export const productionDefine = { 'process.env.NODE_ENV': '"production"' }

/**
 * Where the compiled twin of a source file would stand under the dist root, written with "/" as a
 * URL takes it: what the bundle puts in the place of that file's `import.meta.url`. The file names
 * are the building system's own, so `paths` is its path module; read as POSIX names, a Windows one
 * has no folders to take off, and a command line built there looked for its own files in the wrong
 * place.
 */
export function originalModulePath(srcDir, file, paths = nodePath) {
	const folders = paths.relative(srcDir, file).split(paths.sep).slice(0, -1)
	return [...folders, `${paths.basename(file).replace(/\.tsx?$/, '')}.js`].join('/')
}
