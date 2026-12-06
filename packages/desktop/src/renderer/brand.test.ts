import type { ResolvedBrand } from '@namzu/sdk/brand/text'
import { describe, expect, it } from 'vitest'
import {
	BRAND_SKIP,
	aboutLines,
	accentVariables,
	brandWords,
	productName,
	productShortName,
	readBrand,
	rewriteTree,
} from './brand.js'

const brand: ResolvedBrand = {
	productName: 'DT Harness',
	shortName: 'DTH',
	agentName: 'DT Harness',
	tenant: 'DT Harness Ltd',
	accent: '#1a6dff',
	accentText: '#000000',
	trust: 'signed',
	verifiedBy: 'Cogitave',
	source: 'pack',
}

/** A DOM small enough to test the layer without a browser: nodes, a few attributes, and the selectors the layer uses. */
class FakeNode {
	parent: FakeEl | null = null
	constructor(readonly nodeType: number) {}
	get tagName() {
		return (this as unknown as { tag?: string }).tag ?? ''
	}
	get parentElement() {
		return this.parent
	}
	get ownerDocument() {
		return undefined
	}
}
class FakeText extends FakeNode {
	constructor(public data: string) {
		super(3)
	}
}
class FakeEl extends FakeNode {
	childNodes: FakeNode[] = []
	attrs = new Map<string, string>()
	constructor(
		readonly tag: string,
		attrs: Record<string, string> = {},
		children: (FakeNode | string)[] = [],
	) {
		super(1)
		for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v)
		for (const c of children) this.add(typeof c === 'string' ? new FakeText(c) : c)
	}
	add(c: FakeNode) {
		c.parent = this
		this.childNodes.push(c)
	}
	getAttribute(n: string) {
		return this.attrs.get(n) ?? null
	}
	setAttribute(n: string, v: string) {
		this.attrs.set(n, v)
	}
	matches(selector: string) {
		return selector.split(',').some((raw) => {
			const s = raw.trim()
			if (s.startsWith('.'))
				return (this.attrs.get('class') ?? '').split(/\s+/).includes(s.slice(1))
			if (s.startsWith('[')) {
				const name = s.slice(1, -1).split('=')[0] as string
				return this.attrs.has(name)
			}
			return this.tag === s
		})
	}
	closest(selector: string): FakeEl | null {
		return this.matches(selector) ? this : (this.parent?.closest(selector) ?? null)
	}
}

describe('the brand in the window', () => {
	it('reads the brand the preload gave, or none', () => {
		expect(readBrand({ namzu: { brand } })).toBe(brand)
		expect(readBrand({ namzu: {} })).toBeNull()
		expect(readBrand({})).toBeNull()
		expect(readBrand(undefined)).toBeNull()
		expect(productName(brand)).toBe('DT Harness')
		expect(productName(null)).toBe('Namzu')
		expect(productShortName(brand)).toBe('DTH')
		expect(productShortName(null)).toBe('Namzu')
		expect(brandWords('About Namzu', brand)).toBe('About DT Harness')
		expect(aboutLines(brand)).toEqual([
			'Branded by DT Harness Ltd · verified by Cogitave',
			'Built on Namzu',
		])
	})

	it('sets the accent colours, and nothing without one', () => {
		expect(accentVariables(brand)).toEqual({
			'--primary': '#1a6dff',
			'--ring': '#1a6dff',
			'--primary-foreground': '#000000',
		})
		expect(accentVariables({ ...brand, accent: undefined })).toEqual({})
		expect(accentVariables(null)).toEqual({})
	})

	it('rewrites interface text and labels, and never the conversation, the composer, code or a thread title', () => {
		const tree = new FakeEl('div', {}, [
			new FakeEl('h2', { title: 'About Namzu' }, ['Namzu settings']),
			new FakeEl('div', { class: 'transcript' }, [
				new FakeEl('p', { 'data-message-role': 'user' }, ['I asked Namzu to run namzu now']),
			]),
			new FakeEl('textarea', {}, ['Namzu draft']),
			new FakeEl('pre', {}, ['Namzu --help']),
			new FakeEl('code', {}, ['Namzu']),
			new FakeEl('div', { 'data-thread-item': '' }, [
				new FakeEl('span', {}, ['Fix the Namzu bug']),
			]),
			new FakeEl('div', { 'data-brand-skip': '' }, [new FakeEl('dt', {}, ['Namzu engine'])]),
			new FakeEl('p', {}, ['Config at ~/.namzu/config and @namzu/cli, then Namzu again']),
			new FakeEl('input', { placeholder: 'Ask Namzu' }),
			new FakeEl('button', { 'aria-label': 'Open Namzu' }),
		])
		rewriteTree(tree as never, brand)
		const [h2, transcript, area, pre, code, thread, skip, para, input, button] =
			tree.childNodes as FakeEl[]
		expect((h2?.childNodes[0] as FakeText).data).toBe('DT Harness settings')
		expect(h2?.getAttribute('title')).toBe('About DT Harness')
		expect(((transcript?.childNodes[0] as FakeEl).childNodes[0] as FakeText).data).toBe(
			'I asked Namzu to run namzu now',
		)
		expect((area?.childNodes[0] as FakeText).data).toBe('Namzu draft')
		expect((pre?.childNodes[0] as FakeText).data).toBe('Namzu --help')
		expect((code?.childNodes[0] as FakeText).data).toBe('Namzu')
		expect(((thread?.childNodes[0] as FakeEl).childNodes[0] as FakeText).data).toBe(
			'Fix the Namzu bug',
		)
		expect(((skip?.childNodes[0] as FakeEl).childNodes[0] as FakeText).data).toBe('Namzu engine')
		expect((para?.childNodes[0] as FakeText).data).toBe(
			'Config at ~/.namzu/config and @namzu/cli, then DT Harness again',
		)
		// An input's placeholder is a label the interface wrote, so it is rewritten; its value never is.
		expect(input?.getAttribute('placeholder')).toBe('Ask DT Harness')
		expect(button?.getAttribute('aria-label')).toBe('Open DT Harness')
	})

	it('does nothing to a node inside a skipped region, and is stable when run twice', () => {
		const inner = new FakeText('Namzu')
		const tree = new FakeEl('div', { class: 'transcript' }, [new FakeEl('p', {}, [inner])])
		rewriteTree(inner as never, brand)
		expect(inner.data).toBe('Namzu')
		const para = new FakeText('Namzu Pro')
		const brandWithName = { ...brand, productName: 'Namzu Pro' }
		const root = new FakeEl('div', {}, [para])
		const seen = { text: new WeakMap<object, string>() }
		rewriteTree(root as never, brandWithName, seen as never)
		const once = para.data
		rewriteTree(root as never, brandWithName, seen as never)
		expect(para.data).toBe(once)
		expect(tree).toBeDefined()
		expect(BRAND_SKIP).toContain('.transcript')
		// A file's own text, a diff and a rendered document are the person's, not the interface's.
		for (const s of ['.file-text-preview', '.file-source', '.changes-diff-body'])
			expect(BRAND_SKIP).toContain(s)
	})
})
