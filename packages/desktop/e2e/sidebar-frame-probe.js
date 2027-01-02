// Records where every keyed sidebar row sits on each animation frame, from before the bundle
// runs, so the very first frame is included. Injected into a frozen copy of the app by
// sidebar-startup-stability.test.mjs; never shipped. A frame is recorded only when something on
// it differs from the one before. Rows are keyed by `data-sidebar-key` (project, conversation and
// Pal ids, section headings), never by their text.
;(() => {
	const frames = []
	window.__sidebarFrames = frames
	// What set out to travel: by a style (a panel's height, a column's width) or by script (a row's glide).
	const travels = (window.__sidebarTravels = [])
	const travelling = /^(height|width|transform|translate|grid-template|margin|padding|left|top|inset)/
	document.addEventListener(
		'transitionrun',
		(event) => {
			if (travelling.test(event.propertyName) && event.target.closest?.('#namzu-sidebar, main.workspace'))
				travels.push(`${event.propertyName} of ${event.target.className}`)
		},
		true,
	)
	const animate = Element.prototype.animate
	Element.prototype.animate = function (...args) {
		if (this.closest('#namzu-sidebar')) travels.push(`glide of ${this.className}`)
		return animate.apply(this, args)
	}
	let last = ''
	const sectionOf = (element) => {
		const group = element.closest('[data-project-group]')
		if (group && group !== element) return `project:${group.getAttribute('data-project-group')}`
		if (element.closest('.sidebar-recents')) return 'recents'
		if (element.closest('.sidebar-pals')) return 'pals'
		return 'root'
	}
	/** What a row says at its ends, the room that leaves its title, and whether it is the one in front. */
	const look = (element) => {
		const project = element.hasAttribute('data-project-group')
		const title = element.querySelector(project ? '.sidebar-project-name' : '.conversation-row-title')
		const marks = element.querySelectorAll(
			project
				? '.project-row > :not(.sidebar-project-name), .sidebar-project-tile, .sidebar-project-missing-note'
				: '.conversation-row > :not(.conversation-row-title)',
		)
		return JSON.stringify([
			Math.round(title?.getBoundingClientRect().width ?? 0),
			[...marks]
				.filter((mark) => mark.closest('[data-sidebar-key]') === element)
				.map((mark) => `${mark.getAttribute('class')} ${mark.innerHTML}`),
			Boolean(
				(project ? element.querySelector('.project-row') : element.querySelector('button'))?.matches(
					'[aria-current]',
				),
			),
		])
	}
	const sample = () => {
		const rows = {}
		// The same rows, each list's own: one conversation stands under its project and in Recents.
		const places = {}
		for (const element of document.querySelectorAll('#namzu-sidebar [data-sidebar-key]')) {
			if (element.getClientRects().length === 0) continue
			const box = element.getBoundingClientRect()
			rows[element.getAttribute('data-sidebar-key')] = [
				Math.round(box.top * 100) / 100,
				sectionOf(element),
			]
		}
		for (const element of document.querySelectorAll('#namzu-sidebar [data-sidebar-key]')) {
			if (element.getClientRects().length === 0) continue
			const box = element.getBoundingClientRect()
			places[`${sectionOf(element)} ${element.getAttribute('data-sidebar-key')}`] = [
				Math.round(box.top),
				Math.round(box.height),
				look(element),
			]
		}
		const aside = document.getElementById('namzu-sidebar')
		const state = {
			rows,
			places,
			settled: aside?.getAttribute('data-start-settled') === 'true',
			mark: window.__sidebarMark ?? '',
			zoom: Math.round(devicePixelRatio * 100) / 100,
			new: Boolean(aside?.querySelector('.sidebar-new-conversation[aria-current]')),
			// The error banner of the main pane, if one is drawn on this frame.
			banner: document.querySelector('.connection-error')?.textContent ?? '',
		}
		const key = JSON.stringify(state)
		if (key !== last) {
			last = key
			frames.push({ t: Math.round(performance.now()), ...state })
		}
		requestAnimationFrame(sample)
	}
	requestAnimationFrame(sample)
})()
