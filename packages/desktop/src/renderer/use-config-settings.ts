import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { InstalledSkillsView } from '../shared/config-lists-protocol.js'
import type { ConfigSettingState, ConfigSettingsView } from '../shared/config-settings-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import { cleanErrorMessage, plainErrorText } from './plain-error.js'
import { desktopSettingsFileError, isSettingsFileError } from './settings-file-error.js'

/**
 * What a refused save says. The engine words a refusal for the person ("not a site: ... write
 * scheme://host"), but it need not start with a capital, so the general rule for error text would
 * hide it behind "Couldn't save the setting". A setting's refusal is shown as written; a failure of
 * the system (a file that cannot be written, a lost connection) still goes through that rule.
 */
export function saveRefusalText(failure: unknown): string {
	// The loader names the file it read first ('config file "/home/.../config.yaml": ...'); the row
	// already says which file it saves to, so the sentence starts after it.
	const cleaned = cleanErrorMessage(
		failure instanceof Error ? failure.message : String(failure),
	).replace(/^config file (?:"[^"]*"|\S+):\s*/u, '')
	const system =
		/\b(?:E[A-Z]{3,}|ERR_[A-Z_]+)\b|errno|syscall|\bat [^ ]+:\d+|(?:fetch failed|network|permission denied|no such file)/
	if (cleaned !== '' && cleaned.length <= 300 && !system.test(cleaned)) return cleaned
	return plainErrorText(failure, 'save the setting')
}

export interface ConfigSettingConfirmation {
	path: string
	value: unknown
	token: string
	message: string
}

/**
 * What a list row asks the app for beyond the setting itself: the system folder picker, a check of
 * which folders exist, and the installed skills. Each is absent when this window has no bridge
 * for it, and the row then falls back to typing.
 */
/** The models one provider offers, as the composer's own list reads them. */
export interface ModelChoiceGroup {
	provider: string
	label: string
	models: { id: string; label: string }[]
}

export interface ConfigListTools {
	/** The models Desktop already knows, grouped by provider. Read when a model field is first used. */
	modelChoices?: () => Promise<ModelChoiceGroup[]>
	pickFolder?: () => Promise<string | null>
	existingFolders?: (paths: string[]) => Promise<string[]>
	installedSkills?: () => Promise<InstalledSkillsView | null>
}

export interface ConfigSettingsControls {
	/** The open project's name, so a row its file decides can say which project that is. */
	projectName?: string
	/** What list rows may ask the app for. */
	tools?: ConfigListTools
	/** Undefined until the engine answers, or when this window has no engine. */
	view: ConfigSettingsView | undefined
	/**
	 * `view` as the engine last answered, without values still being written or confirmed: what may
	 * act on a setting reads this one.
	 */
	saved?: ConfigSettingsView
	/** Why the list could not be read, in words. Empty once a later read worked. */
	loadError: string
	/** A read is under way and nothing has been shown yet. */
	loading: boolean
	/** Reads the engine's list again (the Try again button; focus and file changes call it too). */
	reload: () => void
	/**
	 * Counts, by setting, the times its typed draft must be dropped: a cancelled confirmation, a
	 * confirmed save or a cleared value. A field keyed on it starts again from the saved value.
	 */
	resets: Record<string, number>
	/** Drops the typed, unsaved value of one setting, so its field shows what is saved. */
	discard: (path: string) => void
	/** The last failed change, by setting, so the message sits under the field that caused it. */
	errors: Record<string, string>
	/** Saves. Resolves true when the engine took it; false when it refused or a confirmation is open. */
	change: (path: string, value?: unknown) => Promise<boolean>
	/**
	 * The writes not answered yet: undefined when there are none, else whether every one was taken.
	 * False means one was refused or asks first, so what was typed must stay where it can be seen.
	 */
	pendingSave?: () => Promise<boolean> | undefined
	confirmation: ConfigSettingConfirmation | undefined
	confirm: () => Promise<void>
	dismiss: () => void
}

type Api = Pick<DesktopApi, 'configSettings' | 'setConfigSetting'> &
	Partial<
		Pick<
			DesktopApi,
			| 'onEvent'
			| 'pickFolder'
			| 'existingFolders'
			| 'installedSkills'
			| 'palProviders'
			| 'palModels'
		>
	>

/**
 * The providers that can answer and each one's models, from the lists the composer and the Pal
 * page already read. A provider whose list cannot be read is left out, and its default model is
 * offered instead when it names one.
 */
export async function readModelChoices(
	providers: () => ReturnType<DesktopApi['palProviders']>,
	models: DesktopApi['palModels'],
): Promise<ModelChoiceGroup[]> {
	const view = await providers()
	const groups = await Promise.all(
		view.available.map(async (provider): Promise<ModelChoiceGroup> => {
			const group: ModelChoiceGroup = { provider: provider.id, label: provider.label, models: [] }
			try {
				const list = await models(provider.id)
				group.models = list.models.map((model) => ({ id: model.id, label: model.label }))
			} catch {
				if (provider.defaultModel)
					group.models = [{ id: provider.defaultModel, label: provider.defaultModel }]
			}
			return group
		}),
	)
	return groups.filter((group) => group.models.length > 0)
}

/**
 * The saved view with the values being saved shown as if saved: what a click just chose reads the
 * same frame, and goes back to the saved value when the save is refused.
 */
export function withPendingValues(
	view: ConfigSettingsView | undefined,
	pending: Record<string, { value: unknown }>,
): ConfigSettingsView | undefined {
	if (!view) return view
	const paths = Object.keys(pending)
	if (paths.length === 0) return view
	const settings = view.settings.map((state): ConfigSettingState => {
		const held = pending[state.path]
		if (!held) return state
		// A cleared value puts the default back; a layer that decides the value in force still does.
		return held.value === undefined
			? { ...state, set: false, value: undefined }
			: { ...state, set: true, value: held.value }
	})
	for (const path of paths) {
		const held = pending[path]
		if (held && !settings.some((state) => state.path === path))
			settings.push(
				held.value === undefined ? { path, set: false } : { path, set: true, value: held.value },
			)
	}
	return { ...view, settings }
}

export function useConfigSettings(
	api: Api | undefined,
	active: boolean,
	/** The open project, so the skills list is the one that project's engine sees. */
	projectId?: string,
): ConfigSettingsControls {
	const [view, setView] = useState<ConfigSettingsView>()
	const [loadError, setLoadError] = useState('')
	const [loading, setLoading] = useState(false)
	const [resets, setResets] = useState<Record<string, number>>({})
	const [errors, setErrors] = useState<Record<string, string>>({})
	const [confirmation, setConfirmation] = useState<ConfigSettingConfirmation>()
	// Values chosen and not yet answered by the engine, shown at once; see `withPendingValues`.
	const [pending, setPending] = useState<Record<string, { value: unknown }>>({})
	const intents = useRef(new Map<string, number>())
	const chains = useRef(new Map<string, Promise<boolean>>())
	const inFlight = useRef(new Set<Promise<boolean>>())
	const live = useRef(true)
	useEffect(() => {
		live.current = true
		return () => {
			live.current = false
		}
	}, [])
	const latest = useRef(0)
	const modelChoices = useRef<Promise<ModelChoiceGroup[]> | undefined>(undefined)
	const reload = useCallback(() => {
		if (!active || !api?.configSettings) return
		const mine = ++latest.current
		setLoading(true)
		void api.configSettings(projectId).then(
			(value) => {
				if (!live.current || latest.current !== mine) return
				setView(value)
				setLoadError('')
				setLoading(false)
			},
			(failure) => {
				if (!live.current || latest.current !== mine) return
				// What was shown stays; the error says the list is no longer current.
				const said = cleanErrorMessage(
					failure instanceof Error ? failure.message : String(failure ?? ''),
				)
				setLoadError(
					isSettingsFileError(said)
						? desktopSettingsFileError(said)
						: plainErrorText(failure, 'read your settings'),
				)
				setLoading(false)
			},
		)
	}, [api, active, projectId])
	// Read when the page opens, when the window comes back into focus, and when main says the
	// config file changed elsewhere. Nothing polls.
	useEffect(() => {
		if (!active || !api?.configSettings) return
		reload()
		window.addEventListener('focus', reload)
		const stop = api.onEvent?.((event) => {
			if (event.kind === 'config-file-changed') reload()
			// A key was saved or removed: the providers that can answer, and their models, changed.
			if (event.kind === 'providers-changed') modelChoices.current = undefined
		})
		return () => {
			window.removeEventListener('focus', reload)
			stop?.()
		}
	}, [api, active, reload])
	const reset = useCallback((path: string) => {
		setResets((current) => ({ ...current, [path]: (current[path] ?? 0) + 1 }))
		// A dropped draft takes its refusal with it.
		setErrors((current) => (current[path] ? { ...current, [path]: '' } : current))
	}, [])
	const settle = useCallback((path: string, mine: number) => {
		// A later click on the same setting keeps its own value on screen.
		if (intents.current.get(path) !== mine) return
		setPending((current) => {
			if (!(path in current)) return current
			const { [path]: _dropped, ...rest } = current
			return rest
		})
	}, [])
	const write = useCallback(
		async (path: string, value: unknown, mine: number) => {
			if (!api?.setConfigSetting) return false
			try {
				const result = await api.setConfigSetting(
					{ path, ...(value === undefined ? {} : { value }) },
					undefined,
					projectId,
				)
				if (!live.current) return false
				if (result.status === 'confirm') {
					settle(path, mine)
					setConfirmation({ path, value, token: result.token, message: result.message })
					return false
				}
				// The reply already carries this project's layers: no second read.
				setView(result.view)
				setLoadError('')
				if (value === undefined) reset(path)
				settle(path, mine)
				return true
			} catch (failure) {
				if (live.current) {
					settle(path, mine)
					setErrors((current) => ({
						...current,
						[path]: saveRefusalText(failure),
					}))
				}
				return false
			}
		},
		[api, reset, projectId, settle],
	)
	const change = useCallback(
		(path: string, value?: unknown): Promise<boolean> => {
			if (!api?.setConfigSetting) return Promise.resolve(false)
			setErrors((current) => ({ ...current, [path]: '' }))
			const mine = (intents.current.get(path) ?? 0) + 1
			intents.current.set(path, mine)
			setPending((current) => ({ ...current, [path]: { value } }))
			// One write at a time for a setting; clicks that arrive meanwhile leave only the last one.
			const run = (chains.current.get(path) ?? Promise.resolve(true)).then(() =>
				intents.current.get(path) === mine ? write(path, value, mine) : true,
			)
			chains.current.set(path, run)
			inFlight.current.add(run)
			void run.finally(() => inFlight.current.delete(run))
			return run
		},
		[api, write],
	)
	const confirm = useCallback(async () => {
		if (!confirmation || !api?.setConfigSetting) return
		const { path } = confirmation
		try {
			const result = await api.setConfigSetting(
				{
					path,
					...(confirmation.value === undefined ? {} : { value: confirmation.value }),
				},
				confirmation.token,
				projectId,
			)
			if (live.current && result.status === 'saved') {
				setView(result.view)
				setLoadError('')
				reset(path)
			}
		} catch (failure) {
			// An expired confirmation or a refused value lands under the setting, not as a crash.
			if (live.current)
				setErrors((current) => ({
					...current,
					[path]: saveRefusalText(failure),
				}))
		}
		if (live.current) setConfirmation(undefined)
	}, [api, confirmation, reset, projectId])
	const dismiss = useCallback(() => {
		// A cancelled question puts the typed value back to the saved one.
		if (confirmation) reset(confirmation.path)
		setConfirmation(undefined)
	}, [confirmation, reset])
	const providersApi = api?.palProviders
	const modelsApi = api?.palModels
	const readChoices = useCallback(() => {
		if (!providersApi || !modelsApi) return undefined
		if (!modelChoices.current) {
			const read = readModelChoices(
				() => providersApi(),
				(provider) => modelsApi(provider),
			)
			modelChoices.current = read
			// A failed read is tried again the next time a model field is used.
			read.catch(() => {
				if (modelChoices.current === read) modelChoices.current = undefined
			})
		}
		return modelChoices.current
	}, [providersApi, modelsApi])
	const pick = api?.pickFolder
	const exist = api?.existingFolders
	const skills = api?.installedSkills
	const tools = useMemo<ConfigListTools>(
		() => ({
			...(readChoices ? { modelChoices: () => readChoices() as Promise<ModelChoiceGroup[]> } : {}),
			...(pick ? { pickFolder: () => pick() } : {}),
			...(exist ? { existingFolders: (paths: string[]) => exist(paths) } : {}),
			...(skills ? { installedSkills: () => skills(projectId) } : {}),
		}),
		[readChoices, pick, exist, skills, projectId],
	)
	const shown = useMemo(() => withPendingValues(view, pending), [view, pending])
	const pendingSave = useCallback(
		() =>
			inFlight.current.size === 0
				? undefined
				: Promise.all(inFlight.current).then((taken) => taken.every(Boolean)),
		[],
	)
	return {
		tools,
		pendingSave,
		view: shown,
		saved: view,
		loadError,
		loading: loading && !view,
		reload,
		resets,
		discard: reset,
		errors,
		change,
		confirmation,
		confirm,
		dismiss,
	}
}
