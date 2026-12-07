import { useEffect, useState } from 'react'

/** Whether the computer has a network connection; follows the window's online and offline events. */
export function useOnline(): boolean {
	const [online, setOnline] = useState(() =>
		typeof navigator === 'undefined' ? true : navigator.onLine,
	)
	useEffect(() => {
		const up = () => setOnline(true)
		const down = () => setOnline(false)
		window.addEventListener('online', up)
		window.addEventListener('offline', down)
		setOnline(navigator.onLine)
		return () => {
			window.removeEventListener('online', up)
			window.removeEventListener('offline', down)
		}
	}, [])
	return online
}
