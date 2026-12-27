import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProviderConnectionView, ProviderTestResult } from '../shared/protocol.js'
import { ModelsSection } from './models-section.js'
import type { ProviderConnectionsControls } from './use-provider-connections.js'

/**
 * When a provider row asks about its key by itself, and what its state word says after. The rows'
 * effects run here; the controls around them are left out, as nothing is pressed.
 */
vi.mock('./customize-parts.js', () => ({ MenuPopup: () => null, MoreMenu: () => null }))
vi.mock('@base-ui/react/menu', () => ({ Menu: { Root: () => null, Trigger: () => null } }))
vi.mock('./ui/button.js', () => ({ Button: () => null }))
vi.mock('./custom-endpoints.js', () => ({
	AddEndpointButton: () => null,
	CustomEndpoints: () => null,
	useCustomEndpoints: () => ({}),
}))
vi.mock('./settings-dialog.js', () => ({
	DialogField: () => null,
	SettingsDialog: () => null,
	SettingsSectionHeader: () => null,
}))
vi.mock('./provider-sign-in.js', () => ({ ProviderSignIn: () => null }))

// Only React's DOM mutations are needed to read what a row says.
class MemoryNode {
	namespaceURI = 'http://www.w3.org/1999/xhtml'
	parentNode: MemoryNode | null = null
	childNodes: MemoryNode[] = []
	attributes: Record<string, string> = {}
	style = {}
	nodeValue = ''
	nodeName: string
	tagName: string
	constructor(
		readonly tag: string,
		readonly ownerDocument: unknown,
		readonly nodeType = 1,
	) {
		this.tagName = this.nodeName = tag.toUpperCase()
	}
	get firstChild() {
		return this.childNodes[0] ?? null
	}
	get textContent(): string {
		return this.childNodes.length
			? this.childNodes.map((child) => child.textContent).join('')
			: this.nodeValue
	}
	set textContent(value: string) {
		this.childNodes = []
		this.nodeValue = value
	}
	appendChild(child: MemoryNode) {
		child.parentNode?.removeChild(child)
		this.childNodes.push(child)
		child.parentNode = this
		return child
	}
	insertBefore(child: MemoryNode, before: MemoryNode) {
		child.parentNode?.removeChild(child)
		this.childNodes.splice(this.childNodes.indexOf(before), 0, child)
		child.parentNode = this
		return child
	}
	removeChild(child: MemoryNode) {
		this.childNodes.splice(this.childNodes.indexOf(child), 1)
		child.parentNode = null
		return child
	}
	setAttribute(name: string, value: string) {
		this.attributes[name] = String(value)
	}
	removeAttribute(name: string) {
		delete this.attributes[name]
	}
	addEventListener() {}
	removeEventListener() {}
	/** Every node below this one with that class. */
	all(name: string): MemoryNode[] {
		return this.childNodes.flatMap((child) => [
			...(child.attributes.class === name ? [child] : []),
			...child.all(name),
		])
	}
}

const row = (over: Partial<ProviderConnectionView> = {}): ProviderConnectionView => ({
	id: 'openai',
	label: 'OpenAI',
	state: 'connected',
	how: 'saved-key',
	canSaveKey: true,
	hasSavedKey: true,
	...over,
})

const unmount: (() => void)[] = []
afterEach(() => {
	for (const end of unmount.splice(0)) end()
	vi.unstubAllGlobals()
})

function draw(probe: ProviderConnectionsControls['probe']) {
	const document = {
		nodeType: 9,
		activeElement: null,
		defaultView: { HTMLIFrameElement: class {} },
		addEventListener() {},
		createElement: (tag: string): MemoryNode => new MemoryNode(tag, document),
		createTextNode: (text: string) => {
			const node = new MemoryNode('#text', document, 3)
			node.nodeValue = text
			return node
		},
	}
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	vi.stubGlobal('window', document.defaultView)
	vi.stubGlobal('document', document)
	const container = document.createElement('div')
	const root = createRoot(container as unknown as HTMLElement)
	unmount.push(() => act(() => flushSync(() => root.unmount())))
	const base: ProviderConnectionsControls = {
		rows: [],
		changes: 0,
		loading: false,
		supported: true,
		reload: vi.fn(),
		save: vi.fn(async () => true),
		remove: vi.fn(async () => true),
		signOut: vi.fn(async () => true),
		test: vi.fn(async () => 'ok' as const),
		probe,
	}
	return {
		/** Draws the list and lets the answers that are already there arrive. */
		async show(over: Partial<ProviderConnectionsControls>) {
			await act(async () => {
				flushSync(() =>
					root.render(createElement(ModelsSection, { connections: { ...base, ...over } })),
				)
			})
		},
		words: () => container.all('models-row-status').map((node) => node.textContent),
		said: () => container.all('models-row-result').map((node) => node.textContent),
		test: base.test,
	}
}

describe('the check a provider row makes by itself', () => {
	it('asks once about a key the person typed, saved or from the environment, and about nothing else', async () => {
		const probe = vi.fn(async (): Promise<ProviderTestResult> => 'ok')
		const page = draw(probe)
		const rows = [
			row(),
			row({ id: 'anthropic', label: 'Anthropic', how: 'environment', hasSavedKey: false }),
			row({ id: 'google', label: 'Google', how: 'gemini-sign-in', hasSavedKey: false }),
			row({ id: 'zen', label: 'Zen', how: 'namzu-sign-in', hasSavedKey: false }),
			row({ id: 'ollama', label: 'Ollama', how: 'local', canSaveKey: false, hasSavedKey: false }),
			row({ id: 'm365copilot', label: 'Microsoft 365 Copilot' }),
			row({ id: 'mistral', label: 'Mistral', state: 'not-connected', how: undefined }),
		]
		await page.show({ rows })
		await page.show({ rows: rows.map((item) => ({ ...item })) })
		expect(probe.mock.calls).toEqual([['openai'], ['anthropic']])
		// An accepted key says nothing: the word is all there is.
		expect(page.words().slice(0, 2)).toEqual(['Connected', 'Connected'])
		expect(page.said().every((words) => words === '')).toBe(true)
		// It never holds a row busy: that is the check a person asked for.
		expect(page.test).not.toHaveBeenCalled()
	})

	it('stops saying Connected for a key that is refused, and keeps it for any other trouble', async () => {
		const probe = vi.fn(
			async (id: string): Promise<ProviderTestResult> => (id === 'openai' ? 'rejected' : 'quota'),
		)
		const page = draw(probe)
		await page.show({ rows: [row(), row({ id: 'anthropic', label: 'Anthropic' })] })
		expect(page.words()).toEqual(['Key not accepted', 'Connected'])
		expect(page.said()[0]).toContain('did not accept this key')
		expect(page.said()[1]).toContain('out of credit')
	})

	it('asks a refused row again when a key change is reported, so a replaced key loses the word', async () => {
		const answers: ProviderTestResult[] = ['rejected', 'ok']
		const probe = vi.fn(async () => answers.shift() as ProviderTestResult)
		const page = draw(probe)
		await page.show({ rows: [row()] })
		expect(page.words()).toEqual(['Key not accepted'])
		await page.show({ rows: [row()], changes: 1 })
		expect(probe).toHaveBeenCalledTimes(2)
		expect(page.words()).toEqual(['Connected'])
		expect(page.said()).toEqual([''])
		// Accepted now: a further change asks nothing.
		await page.show({ rows: [row()], changes: 2 })
		expect(probe).toHaveBeenCalledTimes(2)
	})

	it('says nothing when the check itself could not be asked', async () => {
		const page = draw(vi.fn(async () => undefined))
		await page.show({ rows: [row()] })
		expect(page.words()).toEqual(['Connected'])
		expect(page.said()).toEqual([''])
	})
})
