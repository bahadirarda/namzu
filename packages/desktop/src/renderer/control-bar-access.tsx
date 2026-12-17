import { useEffect, useId, useRef, useState } from 'react'
import type { ControlBarApi } from '../shared/control-bar.js'

type Access = Awaited<ReturnType<NonNullable<ControlBarApi['screenAccess']>>>
type AccessAction = Parameters<NonNullable<ControlBarApi['screenAccessAction']>>[0]

/** Only the latest permission check may update the card. */
export function watchScreenAccess(
	read: () => Promise<Access>,
	show: (access: Access | undefined, checking: boolean) => void,
) {
	let sequence = 0
	let stopped = false
	const check = async () => {
		if (stopped) return
		const mine = ++sequence
		show(undefined, true)
		let status: Access | undefined
		try {
			status = await read()
		} catch {
			// The permission can still be changed while the check is unavailable.
		}
		if (!stopped && mine === sequence) show(status, false)
	}
	window.addEventListener('focus', check)
	void check()
	return {
		check,
		stop() {
			stopped = true
			window.removeEventListener('focus', check)
		},
	}
}

export function ControlBarAccessView({
	access,
	checking,
	check,
	act,
	error,
	dismiss,
}: {
	access?: Access
	checking: boolean
	check?: () => void
	act?: (action: AccessAction) => void
	error?: string
	dismiss: () => void
}) {
	const title = useId()
	const instructions = useId()
	const dragged = useRef(false)
	const name = access?.appName.trim() || 'Namzu'
	const granted = access?.granted === true
	return (
		<section className="control-note" aria-labelledby={title}>
			<h2 id={title}>{granted ? 'Screen access allowed' : 'Screen Recording access needed'}</h2>
			<p id={instructions}>
				{granted
					? 'Start again from the microphone when you’re ready.'
					: `Turn on ${name} in Screen & System Audio Recording. If it’s missing, drag it into the list from this card or Finder. If macOS asks, quit and reopen ${name}.`}
			</p>
			<div className="control-choices">
				{!granted && act && (
					<>
						<button
							type="button"
							aria-label="Open Screen Recording Settings"
							onClick={() => act('settings')}
						>
							Open Settings
						</button>
						<button
							type="button"
							aria-label={`Show ${name} in Finder`}
							aria-describedby={instructions}
							title={`Click to reveal ${name}, or drag it into Screen Recording`}
							draggable
							onPointerDown={() => {
								dragged.current = false
							}}
							onDragStart={(event) => {
								event.preventDefault()
								event.stopPropagation()
								dragged.current = true
								act('drag')
							}}
							onClick={(event) => {
								if (!dragged.current || event.detail === 0) act('reveal')
							}}
						>
							Show in Finder
						</button>
					</>
				)}
				{check && (
					<button type="button" disabled={checking} onClick={check}>
						{checking ? 'Checking…' : 'Check again'}
					</button>
				)}
				<button type="button" onClick={dismiss}>
					Dismiss
				</button>
			</div>
			{error && <p role="alert">{error}</p>}
		</section>
	)
}

const actionError: Record<AccessAction, string> = {
	settings: 'Open Privacy & Security in System Settings to change this permission.',
	reveal: 'Couldn’t show the app in Finder. Check Screen Recording in System Settings.',
	drag: 'Couldn’t start the drag. Choose Show in Finder and drag the app from there.',
}

export function ControlBarAccess({ api, dismiss }: { api: ControlBarApi; dismiss: () => void }) {
	const read = api.screenAccess
	const action = api.screenAccessAction
	const [access, setAccess] = useState<Access>()
	const [checking, setChecking] = useState(!!read)
	const [error, setError] = useState<string>()
	const [checkFailed, setCheckFailed] = useState(false)
	const watcher = useRef<ReturnType<typeof watchScreenAccess>>(undefined)
	const operation = useRef(0)

	useEffect(() => {
		const watch = read
			? watchScreenAccess(read, (status, pending) => {
					setChecking(pending)
					setCheckFailed(!pending && !status)
					if (status) setAccess(status)
					else if (!pending) {
						setAccess((current) => (current ? { ...current, granted: false } : undefined))
					}
				})
			: undefined
		watcher.current = watch
		return () => {
			operation.current++
			watch?.stop()
		}
	}, [read])

	return (
		<ControlBarAccessView
			access={access}
			checking={checking}
			error={
				error ??
				(checkFailed
					? 'Couldn’t check screen access. Check again after changing Settings.'
					: undefined)
			}
			check={
				read
					? () => {
							operation.current++
							setError(undefined)
							void watcher.current?.check()
						}
					: undefined
			}
			act={
				action
					? (kind) => {
							const mine = ++operation.current
							setError(undefined)
							void action(kind).catch(() => {
								if (mine === operation.current) setError(actionError[kind])
							})
						}
					: undefined
			}
			dismiss={dismiss}
		/>
	)
}
