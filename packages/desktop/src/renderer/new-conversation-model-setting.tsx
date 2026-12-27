import { useEffect, useState } from 'react'
import type { ProviderView } from '../shared/protocol.js'
import { ModelPicker } from './model-picker.js'
import { Row } from './settings-row.js'
import { FieldSelect } from './ui/field-select.js'
import type { DesktopSettingsControls } from './use-desktop-settings.js'

export interface ModelSettingsTarget {
	projectId: string
	sessionId?: string
	engine: string
}

/** The first choice of the control: a new conversation takes the model picked last. */
const LAST_PICKED = 'Last picked'

export function NewConversationModelSetting({
	settings,
	target,
}: {
	settings: DesktopSettingsControls
	target?: ModelSettingsTarget
}) {
	const api = typeof window === 'undefined' ? undefined : window.namzu
	const [chatProject, setChatProject] = useState<string>()
	const projectId = target?.projectId ?? chatProject
	const engine = target?.engine ?? 'namzu'
	// A new conversation uses the usual sign-in, so the open conversation's account does not list
	// these models. Another engine lists them through the open conversation.
	const sessionId = engine === 'namzu' ? undefined : target?.sessionId
	const [catalogue, setCatalogue] = useState<ProviderView>()
	const [error, setError] = useState(false)
	// Providers changed and the list is being read again: the one still held may name a service that
	// is gone, so no model list is read from it.
	const [behind, setBehind] = useState(false)
	// Without an open project the list is read when it is asked for, and then opens by itself.
	const [asked, setAsked] = useState(false)
	const [openRequest, setOpenRequest] = useState(0)
	useEffect(() => {
		setCatalogue(undefined)
		setError(false)
		setBehind(false)
		if (!api || !projectId) return
		let generation = 0
		const read = () => {
			const current = ++generation
			void api.providers(projectId, sessionId).then(
				(value) => {
					if (current !== generation) return
					setCatalogue(value)
					setError(false)
					setBehind(false)
				},
				() => {
					if (current !== generation) return
					setCatalogue(undefined)
					setError(true)
					setBehind(false)
				},
			)
		}
		read()
		const unsubscribe = api.onEvent((event) => {
			if (event.kind !== 'providers-changed') return
			setBehind(true)
			read()
		})
		return () => {
			generation++
			unsubscribe()
		}
	}, [api, projectId, sessionId])
	useEffect(() => {
		if (!asked || !catalogue) return
		setAsked(false)
		setOpenRequest((current) => current + 1)
	}, [asked, catalogue])

	const saved = settings.settings?.newConversationModel
	// A model kept for another engine does nothing here: this one takes the model picked last.
	const mine = saved && (!target || saved.engine === engine) ? saved : undefined
	const savedName = mine ? (mine.label ?? mine.model) : ''
	// Choosing what already happens here leaves the other engine's model alone.
	const last = () => {
		if (mine) void settings.change({ newConversationModel: null })
	}
	const browse = async () => {
		setAsked(true)
		setError(false)
		try {
			const project = await api?.openChat?.()
			if (project) setChatProject(project.id)
		} catch {
			setAsked(false)
			setError(true)
		}
	}
	const note = error
		? 'Couldn’t load models for this engine.'
		: catalogue?.available.length === 0
			? 'Connect a provider to choose a model.'
			: projectId && !catalogue
				? 'Loading models…'
				: undefined
	return (
		<Row
			id="new-conversation-model"
			label="Model for new conversations"
			description="New conversations start with this model, or the last picked one when it is unavailable."
			meta={note}
		>
			{projectId && catalogue?.available.length ? (
				<ModelPicker
					projectId={projectId}
					sessionId={sessionId}
					catalogueHarnessScope={engine}
					triggerText={savedName || LAST_PICKED}
					openRequest={openRequest}
					providers={catalogue}
					catalogueEnabled={!behind}
					choice={
						saved?.engine === engine
							? saved
							: { provider: catalogue.selected?.id ?? catalogue.available[0].id, model: '' }
					}
					auto={{
						active: !mine,
						onSelect: last,
						label: LAST_PICKED,
						note: 'The model you chose last',
					}}
					disabled={!settings.settings}
					onChange={(choice, source) => {
						if (source !== 'person') return
						const { provider, model, label } = choice
						void settings.change({ newConversationModel: { engine, provider, model, label } })
					}}
				/>
			) : (
				<FieldSelect
					label="Model for new conversations"
					value={mine ? 'saved' : ''}
					disabled={!settings.settings}
					onChange={(next) => {
						if (next === '') last()
						else if (next === 'browse') void browse()
					}}
				>
					<option value="">{LAST_PICKED}</option>
					{mine && <option value="saved">{savedName}</option>}
					{!projectId && api?.openChat && <option value="browse">Choose a model…</option>}
				</FieldSelect>
			)}
		</Row>
	)
}
