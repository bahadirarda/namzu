import { useEffect, useRef, useState } from 'react'
import type { SignInStatus } from '../shared/sign-in-protocol.js'
import type { McpRowActions } from './use-mcp-servers.js'

const POLL_MS = 500

export interface ToolServerSignIn {
	/** The server whose sign-in is open in the browser. */
	waitingFor?: string
	busy: boolean
	/** Why the last sign-in did not happen, in words. */
	message?: string
	/** The last sign-in went through. */
	signedIn?: boolean
	/** Forgets what came of it, once something else was asked of the server. */
	clear: () => void
	start: (name: string) => Promise<void>
	cancel: () => Promise<void>
}

/**
 * Signing in to one server from wherever the person is: the browser opens, this asks now and then
 * how it went, and says so here.
 */
export function useToolServerSignIn(
	bridge: McpRowActions | undefined,
	onSignedIn?: (name: string) => void,
): ToolServerSignIn {
	const [attempt, setAttempt] = useState<{ name: string; attemptId: string }>()
	const [busy, setBusy] = useState(false)
	const [message, setMessage] = useState<string>()
	const [signedIn, setSignedIn] = useState(false)
	const status = bridge?.status
	const done = useRef(onSignedIn)
	done.current = onSignedIn
	useEffect(() => {
		if (!attempt || !status) return
		let active = true
		let timer: ReturnType<typeof setTimeout>
		const poll = async () => {
			let next: SignInStatus
			try {
				next = await status(attempt.attemptId)
			} catch {
				next = { state: 'failed', reason: 'Lost contact with the sign-in service. Try again.' }
			}
			if (!active) return
			if (next.state === 'pending') {
				timer = setTimeout(poll, POLL_MS)
				return
			}
			setAttempt(undefined)
			if (next.state === 'connected') {
				done.current?.(attempt.name)
				setSignedIn(true)
			} else setMessage('reason' in next ? next.reason : undefined)
		}
		timer = setTimeout(poll, POLL_MS)
		return () => {
			active = false
			clearTimeout(timer)
		}
	}, [attempt, status])
	const clear = () => {
		setMessage(undefined)
		setSignedIn(false)
	}
	const start = async (name: string) => {
		if (!bridge) return
		setBusy(true)
		clear()
		try {
			const { attemptId } = await bridge.start(name)
			setAttempt({ name, attemptId })
		} catch (error) {
			setMessage(error instanceof Error ? error.message : 'The sign-in did not start. Try again.')
		} finally {
			setBusy(false)
		}
	}
	const cancel = async () => {
		if (!bridge || !attempt) return
		setBusy(true)
		try {
			await bridge.cancel(attempt.attemptId)
		} catch {
			setMessage('Could not cancel sign-in. Try again.')
		} finally {
			setBusy(false)
		}
	}
	return {
		...(attempt ? { waitingFor: attempt.name } : {}),
		busy,
		message,
		signedIn,
		clear,
		start,
		cancel,
	}
}
