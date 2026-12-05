import { defineConfig } from 'vite'

// The page that draws documents: its own build, its own folder, served from its own scheme.
export default defineConfig({
	base: './',
	build: {
		outDir: 'dist/viewer-app',
		emptyOutDir: true,
		target: 'chrome130',
		chunkSizeWarningLimit: 4000,
		rollupOptions: { input: 'viewer.html' },
	},
})
