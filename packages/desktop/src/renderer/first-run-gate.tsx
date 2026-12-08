import { type ReactNode, useEffect, useState } from 'react'
import { FirstRunPage } from './first-run-page.js'

/**
 * The first-run page while main says this window opens on it; the app after Start or Skip. The
 * workspace is not mounted meanwhile, so the page follows a change of the appearance choice itself.
 */
export function FirstRunGate({ children }: { children: ReactNode }) {
	const [shown, setShown] = useState(() => window.namzu?.firstRun?.show === true)
	useEffect(() => {
		if (!shown) return
		const update = (event: StorageEvent) => {
			if (event.key !== 'namzu.appearance') return
			const dark =
				event.newValue === 'dark' ||
				(event.newValue === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
			document.documentElement.classList.toggle('dark', dark)
		}
		window.addEventListener('storage', update)
		return () => window.removeEventListener('storage', update)
	}, [shown])
	if (shown && window.namzu)
		return <FirstRunPage api={window.namzu} onDone={() => setShown(false)} />
	return <>{children}</>
}
