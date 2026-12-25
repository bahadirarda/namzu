import type { Scene } from './pen.js'
import { type MountOptions, mountScene } from './stage.js'
/** Stands a loaded scene behind one pane's first screen. Loaded with the scene, never before. */
import { readSpan, readWords } from './words.js'
import './start-scene.css'

/** What the pane's words live in; any of them moving is a reason to look again. */
const WORDS =
	':scope > .topbar, [data-composer-heading], [data-chat-composer-stack], .home-above, .home-options'

export function mountStartScene(
	pane: HTMLElement,
	host: HTMLElement,
	scene: Scene,
	options: Omit<MountOptions, 'span'> = {},
) {
	const stage = mountScene(host, scene, () => readWords(pane, host, scene.look), {
		...options,
		span: () => readSpan(pane),
	})
	const watched = new Set<Element>()
	const sizes = new ResizeObserver(() => stage.reflow())
	const watch = () => {
		for (const node of pane.querySelectorAll(WORDS)) {
			if (watched.has(node)) continue
			watched.add(node)
			sizes.observe(node)
		}
	}
	const tree = new MutationObserver(() => {
		watch()
		stage.reflow()
	})
	const composer = pane.querySelector('[data-chat-composer-overlay]')
	if (composer) tree.observe(composer, { childList: true, subtree: true })
	// Panes that change places keep their size: only the cell that holds this one says so.
	const cell = pane.parentElement
	if (cell) tree.observe(cell, { attributes: true, attributeFilter: ['style'] })
	watch()
	return {
		hold: stage.hold,
		cover: stage.cover,
		/** Stop, and leave the picture as it stands. */
		release() {
			host.dataset.leaving = ''
			tree.disconnect()
			sizes.disconnect()
			stage.release()
		},
	}
}

export type MountedScene = ReturnType<typeof mountStartScene>
