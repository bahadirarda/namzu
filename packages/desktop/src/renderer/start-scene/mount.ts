import type { Scene } from './pen.js'
import { mountScene } from './stage.js'
/** Stands a loaded scene behind one pane's first screen. Loaded with the scene, never before. */
import { readWords } from './words.js'
import './start-scene.css'

/** What the pane's words live in; any of them moving is a reason to look again. */
const WORDS =
	':scope > .topbar, [data-composer-heading], [data-chat-composer-stack], .home-above, .home-options'

export function mountStartScene(pane: HTMLElement, host: HTMLElement, scene: Scene, held: boolean) {
	const stage = mountScene(host, scene, () => readWords(pane, host), { held })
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
	watch()
	return {
		hold: stage.hold,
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
