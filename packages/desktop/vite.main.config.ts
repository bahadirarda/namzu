import { readFileSync } from 'node:fs'
import { type Plugin, defineConfig } from 'vite'

/**
 * The Mac helper's source and icon, which the screen-control package reads from its own folder beside
 * its code. Inside the bundle that place is this folder, so the files come along and the paths follow.
 */
function macHelperFiles(): Plugin {
	const folder = new URL('../computer-use/helper-macos/', import.meta.url)
	return {
		name: 'namzu-mac-helper-files',
		transform(code, id) {
			if (!id.replaceAll('\\', '/').endsWith('/computer-use/dist/a11y/macos-helper.js')) return null
			const moved = code.replaceAll('../../helper-macos/', './helper-macos/')
			if (moved === code) this.error('The Mac helper is no longer read from where it was.')
			for (const name of ['main.swift', 'ComputerUse.icns'])
				this.emitFile({
					type: 'asset',
					fileName: `helper-macos/${name}`,
					source: readFileSync(new URL(name, folder)),
				})
			return { code: moved, map: null }
		},
	}
}

/**
 * The main process as a few files: a start opened some 1,900 modules one by one, and a virus scanner
 * looks at each. Only what is loaded by name at run time stays a package (electron-updater and the
 * speech engine). It is built from the sources; `tsc` still checks the types, and its own output in
 * dist/main is what tests load single modules from. The files sit as deep in dist as that output, so
 * a path from one of them to a preload script or a page is the same in both.
 *
 * Not minified: a stack trace keeps its function names, and a logged one its module (diagnostics.ts
 * reads the region marks).
 */
export default defineConfig({
	publicDir: false,
	plugins: [macHelperFiles()],
	ssr: { noExternal: true, external: ['electron'] },
	build: {
		ssr: true,
		emitAssets: true,
		outDir: 'dist/main-app',
		emptyOutDir: true,
		target: 'node24',
		minify: false,
		sourcemap: true,
		reportCompressedSize: false,
		chunkSizeWarningLimit: 8000,
		rolldownOptions: {
			input: ['src/main/bootstrap.ts', 'src/main/local-listening-worker.mts'],
			output: {
				comments: { legal: true, annotation: false, jsdoc: false },
				entryFileNames: ({ facadeModuleId }) => (facadeModuleId?.endsWith('.mts') ? '[name].mjs' : '[name].js'),
				// The app itself is src/main/index.ts, which would be named after its folder.
				chunkFileNames: ({ name }) => (name === 'main' ? 'index.js' : '[name].js'),
			},
		},
	},
})
