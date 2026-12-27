import { useCallback, useEffect, useRef, useState } from 'react'
import type { DesktopApi, ProviderConnectionView, ProviderTestResult } from '../shared/protocol.js'
import { plainErrorText } from './plain-error.js'

export interface ProviderConnectionsControls {
	rows: ProviderConnectionView[]
	/** Counts the reads that followed a key or sign-in changing, in this window or elsewhere. */
	changes?: number
	loading: boolean
	error?: string
	/** The provider whose request is in flight. */
	busy?: string
	supported: boolean
	reload: () => void
	/** Resolves true when the key was saved. The key is not kept anywhere after this call. */
	save: (provider: string, apiKey: string) => Promise<boolean>
	remove: (provider: string) => Promise<boolean>
	/** Resolves true when Namzu's own sign-in for the provider was removed. */
	signOut: (provider: string) => Promise<boolean>
	test: (provider: string) => Promise<ProviderTestResult | undefined>
	/** A check nobody asked for: no row is held busy, and a failure to ask says nothing. */
	probe?: (provider: string) => Promise<ProviderTestResult | undefined>
}

type Bridge = Pick<
	DesktopApi,
	| 'providerConnections'
	| 'saveProviderKey'
	| 'removeProviderKey'
	| 'testProvider'
	| 'signOutProvider'
> &
	Partial<Pick<DesktopApi, 'onEvent'>>

/** The sentence a failure carries, without Electron's wrapper around it. */
export function plainFailure(failure: unknown): string {
	return plainErrorText(failure, 'update the connection')
}

export function useProviderConnections(
	api: Bridge | undefined,
	enabled: boolean,
): ProviderConnectionsControls {
	const [rows, setRows] = useState<ProviderConnectionView[]>([])
	const [loading, setLoading] = useState(true)
	const [error, setError] = useState<string>()
	const [busy, setBusy] = useState<string>()
	const live = useRef(true)
	// Two reads can answer out of order: only the one asked last says what the rows are.
	const asked = useRef(0)
	const [changes, setChanges] = useState(0)
	// A change was said and no read since has answered.
	const changed = useRef(false)
	const supported = Boolean(api?.providerConnections && api.saveProviderKey)
	useEffect(() => {
		live.current = true
		return () => {
			live.current = false
		}
	}, [])
	const load = useCallback(() => {
		if (!api?.providerConnections) return
		setLoading(true)
		const read = ++asked.current
		api.providerConnections().then(
			(list) => {
				if (!live.current || read !== asked.current) return
				setRows(list)
				setError(undefined)
				setLoading(false)
				if (!changed.current) return
				changed.current = false
				setChanges((count) => count + 1)
			},
			(failure) => {
				if (!live.current || read !== asked.current) return
				setError(plainFailure(failure))
				setLoading(false)
			},
		)
	}, [api])
	useEffect(() => {
		if (enabled) load()
	}, [enabled, load])
	// Keys and sign-ins also change where this list did not ask for it: a sign-in whose controls
	// were folded away, another window, the computer waking.
	useEffect(() => {
		if (!enabled) return
		return api?.onEvent?.((event) => {
			if (event.kind !== 'providers-changed') return
			changed.current = true
			load()
		})
	}, [api, enabled, load])
	const run = useCallback(
		async <T>(provider: string, action: () => Promise<T>): Promise<T | undefined> => {
			setBusy(provider)
			setError(undefined)
			try {
				return await action()
			} catch (failure) {
				if (live.current) setError(plainFailure(failure))
				return undefined
			} finally {
				if (live.current) setBusy(undefined)
			}
		},
		[],
	)
	const probe = useCallback(
		async (provider: string) => {
			try {
				return await api?.testProvider?.(provider)
			} catch {
				return undefined
			}
		},
		[api],
	)
	const unavailable = () => Promise.reject(new Error('Update Namzu to connect providers here.'))
	return {
		rows,
		changes,
		loading,
		error,
		busy,
		supported,
		reload: load,
		save: async (provider, apiKey) => {
			const saved = await run(
				provider,
				() => api?.saveProviderKey?.(provider, apiKey) ?? unavailable(),
			)
			if (saved && live.current) setRows(saved)
			return Boolean(saved)
		},
		remove: async (provider) => {
			const left = await run(provider, () => api?.removeProviderKey?.(provider) ?? unavailable())
			if (left && live.current) setRows(left)
			return Boolean(left)
		},
		signOut: async (provider) => {
			const left = await run(provider, () => api?.signOutProvider?.(provider) ?? unavailable())
			if (left && live.current) setRows(left)
			return Boolean(left)
		},
		test: (provider) => run(provider, () => api?.testProvider?.(provider) ?? unavailable()),
		probe,
	}
}
