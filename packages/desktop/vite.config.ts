import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import { type Plugin, defineConfig } from 'vite'
import { releaseNotesOf } from './scripts/release-notes.mjs'
import { readStreamRendererPort } from './src/main/stream-renderer-policy.js'

function localDevelopment(): Plugin {
	return {
		name: 'namzu-local-development',
		apply: 'serve',
		configureServer(server) {
			server.middlewares.use((request, _response, next) => {
				if (request.url === '/preview') request.url = '/preview.html'
				next()
			})
		},
		configurePreviewServer(server) {
			server.middlewares.use((request, response, next) => {
				if (request.url?.split('?')[0]?.startsWith('/preview')) {
					response.statusCode = 404
					response.end('The visual preview is available only in development.')
					return
				}
				next()
			})
		},
		transformIndexHtml: {
			order: 'pre',
			handler(html, context) {
				if (!context.server) return html
				const address = context.server.httpServer?.address()
				if (!address || typeof address === 'string') return html
				const streamPort = readStreamRendererPort(context.originalUrl)
				const streamSource = streamPort ? ` ws://127.0.0.1:${streamPort}` : ''
				// The production document stays unchanged. Only this listening local
				// server may provide modules and the renderer's HMR websocket.
				// Reconnect pings use a local Blob worker.
				return html.replace(
					"connect-src 'none'",
					`connect-src 'self' ws://127.0.0.1:${address.port} ws://localhost:${address.port}${streamSource}; worker-src 'self' blob:`,
				)
			},
		},
	}
}

/**
 * The formula typefaces in the one format the app's Chromium reads. The older formats the style sheet
 * lists beside it are never fetched and would only make the installer larger.
 */
function formulaTypefaces(): Plugin {
	return {
		name: 'namzu-formula-typefaces',
		enforce: 'pre',
		transform(code, id) {
			if (!id.includes('katex') || !id.endsWith('.css')) return undefined
			return code.replace(/,url\([^)]*\.(?:woff|ttf)\)\s*format\("(?:woff|truetype)"\)/g, '')
		},
	}
}

/**
 * The diagram library's second layout engine is left out of the build. Diagrams are laid out by its
 * first, which also stands in where a diagram asks for the other by name.
 */
function diagramLayout(): Plugin {
	return {
		name: 'namzu-diagram-layout',
		apply: 'build',
		enforce: 'pre',
		resolveId(source, importer) {
			if (!importer?.includes('mermaid') || !/^\.\/elk-[A-Z0-9]+\.mjs$/.test(source)) return null
			const folder = dirname(importer)
			const first = readdirSync(folder).find((name) => /^dagre-[A-Z0-9]+\.mjs$/.test(name))
			// The licence notices say what the build holds, so a renamed module stops it.
			if (!first) this.error('The diagram library no longer has its first layout where it was.')
			return join(folder, first)
		},
	}
}

const here = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const version = (JSON.parse(here('./package.json')) as { version: string }).version

export default defineConfig({
	define: {
		__NAMZU_VERSION__: JSON.stringify(version),
		__NAMZU_RELEASE_NOTES__: JSON.stringify(releaseNotesOf(here('./CHANGELOG.md'), version)),
	},
	plugins: [formulaTypefaces(), diagramLayout(), tailwindcss(), localDevelopment()],
	base: './',
	build: {
		outDir: 'dist/renderer',
		emptyOutDir: true,
		// A formula typeface small enough to be written into the style sheet as data would be refused by
		// the page's content policy, which loads fonts from the app's own files only.
		assetsInlineLimit: (file) => (file.includes('KaTeX_') ? false : undefined),
		rolldownOptions: {
			input: [
				'index.html',
				'control-bar.html',
				'voice-history.html',
				'dictate-anywhere.html',
				'mini.html',
			],
		},
	},
	server: { host: '127.0.0.1', port: 5173, strictPort: true },
})
