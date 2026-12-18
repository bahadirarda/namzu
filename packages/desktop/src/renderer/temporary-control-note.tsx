import { type ReactNode, useEffect, useRef, useState } from 'react'

export interface TemporaryControlNoteProps {
	children: ReactNode
	durationMs: number
	paused?: boolean
	label: string
}

/** Wall-clock idle timer that only runs while none of its interaction holds are active. */
export class TemporaryNoteTimer {
	private remainingMs: number
	private startedAt = 0
	private timeout: ReturnType<typeof setTimeout> | undefined
	private readonly holds = new Set<string>()
	private dismissed = false

	constructor(
		durationMs: number,
		private readonly dismiss: () => void,
	) {
		this.remainingMs = Math.max(0, durationMs)
	}

	start(): void {
		this.arm()
	}

	hold(reason: string): void {
		if (this.dismissed || this.holds.has(reason)) return
		this.holds.add(reason)
		this.disarm()
	}

	release(reason: string): void {
		if (this.dismissed || !this.holds.delete(reason)) return
		if (this.holds.size === 0) this.arm()
	}

	dispose(): void {
		this.disarm()
		this.dismissed = true
	}

	private arm(): void {
		if (this.dismissed || this.holds.size > 0 || this.timeout !== undefined) return
		this.startedAt = Date.now()
		this.timeout = setTimeout(() => {
			this.timeout = undefined
			this.dismissed = true
			this.dismiss()
		}, this.remainingMs)
	}

	private disarm(): void {
		if (this.timeout === undefined) return
		clearTimeout(this.timeout)
		this.timeout = undefined
		this.remainingMs = Math.max(0, this.remainingMs - (Date.now() - this.startedAt))
	}
}

/** Brief text that disappears after an idle interval, with reading time on hover or focus. */
export function TemporaryControlNote({
	children,
	durationMs,
	label,
	paused,
}: TemporaryControlNoteProps) {
	const [visible, setVisible] = useState(true)
	const timer = useRef<TemporaryNoteTimer | undefined>(undefined)

	useEffect(() => {
		const current = new TemporaryNoteTimer(durationMs, () => setVisible(false))
		timer.current = current
		current.start()
		return () => {
			current.dispose()
			if (timer.current === current) timer.current = undefined
		}
	}, [durationMs])

	useEffect(() => {
		if (paused) timer.current?.hold('hidden')
		else timer.current?.release('hidden')
	}, [paused])

	if (!visible) return null
	const relatedInside = (event: React.FocusEvent<HTMLDivElement>) =>
		event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
	return (
		<div
			aria-label={label}
			style={{ display: 'contents' }}
			onMouseEnter={() => timer.current?.hold('hover')}
			onMouseLeave={() => timer.current?.release('hover')}
			onFocusCapture={() => timer.current?.hold('focus')}
			onBlurCapture={(event) => {
				if (!relatedInside(event)) timer.current?.release('focus')
			}}
		>
			{children}
		</div>
	)
}
