import { Children, type ComponentProps, Fragment, createElement, isValidElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import {
	type ComputerLocalModelView,
	readDecisionModel,
} from '../shared/decision-model-protocol.js'
import type { LocalLibraryModel, VoiceLibrary } from '../shared/model-library.js'
import { ModelLibrary } from './model-library.js'

// Server rendering runs no effects. Seed the selected tab, filters and loaded rows, then
// exercise the component's own filtering, visible actions and accessibility labels.
const initialState = vi.hoisted(() => new Map<unknown, unknown[]>())
vi.mock('react', async (original) => {
	const react = await original<typeof import('react')>()
	return {
		...react,
		useState(initial: unknown) {
			return react.useState(initialState.get(initial)?.shift() ?? initial)
		},
	}
})

// A drop-down's choices are in its open list, which a server render leaves out: listed here beside it.
vi.mock('./ui/field-select.js', async (original) => {
	const actual = await original<typeof import('./ui/field-select.js')>()
	return {
		...actual,
		FieldSelect: (props: ComponentProps<typeof actual.FieldSelect>) =>
			createElement(
				Fragment,
				null,
				createElement(actual.FieldSelect, props),
				createElement(
					'ul',
					{ 'data-choices': props.label },
					Children.map(props.children, (child) =>
						isValidElement<{ children?: string }>(child)
							? createElement('li', null, child.props.children)
							: null,
					),
				),
			),
	}
})

type Props = ComponentProps<typeof ModelLibrary>
const english: LocalLibraryModel = {
	id: 'en-tiny',
	name: 'English Tiny',
	repository: 'voices/english',
	description: 'Small',
	language: 'en',
	languages: ['en'],
	selected: false,
	installation: 'ready',
	downloadBytes: 8000,
	diskBytes: 7500,
}
const multi: LocalLibraryModel = {
	...english,
	id: 'world',
	name: 'Multilingual',
	repository: 'publisher/voices',
	language: 'auto',
	languages: ['auto', 'tr', 'en'],
	recommended: true,
	selected: true,
}
const missing: LocalLibraryModel = {
	...multi,
	id: 'medium',
	name: 'Medium',
	selected: false,
	installation: 'missing',
	diskBytes: null,
}
const small: ComputerLocalModelView = {
	id: 'computer-small',
	label: 'Vision Small',
	model: 'vision:small',
	provider: 'ollama',
	installed: true,
}
const large: ComputerLocalModelView = {
	id: 'computer-large',
	label: 'Vision Large',
	model: 'vision:large',
	provider: 'ollama',
	installed: false,
	downloadOn: 'http://127.0.0.1:11434',
	sizeNote: '3 GB',
}

function render({
	group = 'stt',
	query = '',
	language = '',
	installed = false,
	voices,
	models = [small, large],
}: {
	group?: VoiceLibrary | 'computer'
	query?: string
	language?: string
	installed?: boolean
	voices?: LocalLibraryModel[]
	models?: ComputerLocalModelView[]
} = {}) {
	initialState.clear()
	initialState.set('stt', [group])
	initialState.set('', [query, language])
	initialState.set(false, [installed])
	if (voices) initialState.set(undefined, [voices])
	const config: Props['config'] = {
		view: {
			file: 'config.yaml',
			descriptors: [],
			settings: [{ path: 'computerUse.model', set: true, value: 'ollama/vision:small' }],
		},
		errors: {},
		loadError: '',
		loading: false,
		reload: vi.fn(),
		resets: {},
		discard: vi.fn(),
		confirmation: undefined,
		confirm: vi.fn(),
		dismiss: vi.fn(),
		change: vi.fn(),
	}
	const decision: Props['decision'] = {
		view: readDecisionModel({ place: 'off', points: {}, local: { computerModels: models } }),
		place: 'off',
		busy: false,
		loading: false,
		testing: false,
		reload: vi.fn(),
		choosePlace: vi.fn(),
		change: vi.fn(),
		runTest: vi.fn(),
		cancelGet: vi.fn(),
		get: vi.fn(),
	}
	return renderToStaticMarkup(
		createElement(ModelLibrary, { api: {}, config, decision, onSection: vi.fn() }),
	)
}

it('puts the three libraries, search, filters and refresh together before models load', () => {
	const page = render()
	for (const text of [
		'STT',
		'TTS',
		'SLM',
		'Search local models',
		'Filter by language',
		'Installed',
		'Refresh models',
		'Loading models',
	])
		expect(page).toContain(text)
	expect(page).toContain('receives the transcript')
	expect(render({ group: 'tts' })).toContain('Preview and playback')
})

it('intersects language, installation and text filters without hiding the language menu', () => {
	const voices = [english, multi, missing]
	const page = render({ voices, installed: true, language: 'tr', query: 'publisher Türkçe' })
	expect(page).toContain('Apply language')
	expect(page).toContain('Turkish')
	expect(page).not.toContain(english.name)
	expect(page).not.toContain(missing.name)
	expect(render({ voices, query: 'absent' })).toContain('No compatible models')
	const all = render({ voices })
	expect(all).toContain('In use')
	expect(all).toContain('Use model')
	expect(all).toContain('Get</button>')
})

it('shows voice download progress and cancellation while the file is in transit', () => {
	const page = render({
		group: 'tts',
		voices: [
			{
				...missing,
				installation: 'installing',
				progress: { step: 'downloading', downloadedBytes: 1200 },
			},
		],
	})
	expect(page).toContain('aria-label="Downloading Medium"')
	expect(page).toContain('value="1200"')
	expect(page).toContain('Cancel')
	expect(page).not.toContain('Use model')
})

it('shows screen routing separately, filters installed tags, and explains screenshot verification', () => {
	const page = render({ group: 'computer', installed: true })
	expect(page).toContain(
		'<ul data-choices="Use the screen model for"><li>All screen steps</li><li>Routine tasks in Decision</li></ul>',
	)
	expect(page).toContain('screenshot')
	expect(page).toContain('Selected')
	expect(page).toContain(small.label)
	expect(page).not.toContain(large.label)
	const download = render({ group: 'computer', query: 'ollama large' })
	expect(download).toContain(large.label)
	expect(download).toContain('3 GB')
	expect(download).not.toContain(small.label)
	expect(render({ group: 'computer', query: 'no-such-tag' })).toContain('No vision models')
})

it('offers setup guidance and disables download until the local server answers', () => {
	const page = render({ group: 'computer', models: [{ ...large, downloadOn: undefined }] })
	expect(page).toContain('Start Ollama')
	expect(page).toMatch(/<button[^>]+disabled[^>]*>.*?Get<\/button>/s)
})
