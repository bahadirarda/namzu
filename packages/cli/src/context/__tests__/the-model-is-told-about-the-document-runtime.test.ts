import { describe, expect, it } from 'vitest'
import {
	DOCUMENT_RUNTIME_FACT,
	type EnvironmentFacts,
	composeEnvironmentPrompt,
	readEnvironmentFacts,
} from '../environment.js'

const base: EnvironmentFacts = {
	today: '2026-12-06',
	branch: null,
	isRepository: false,
	tools: ['bash', 'read'],
}

describe('the Python line', () => {
	it('is one line, said whenever the runtime is present and a shell tool is offered', () => {
		const text = composeEnvironmentPrompt({ ...base, documentRuntime: true }, { stable: true })
		expect(text.split('\n').filter((line) => line === DOCUMENT_RUNTIME_FACT)).toHaveLength(1)
		expect(DOCUMENT_RUNTIME_FACT).toContain('is on PATH as python')
		expect(DOCUMENT_RUNTIME_FACT).toContain('pip install anything else')
		expect(DOCUMENT_RUNTIME_FACT).toContain('any scripting task, not only documents')
		expect(DOCUMENT_RUNTIME_FACT).toContain("Namzu's own environment, not the system")
		expect(DOCUMENT_RUNTIME_FACT).not.toContain('do not pip install')
	})

	it('is left out when the runtime is not present', () => {
		expect(composeEnvironmentPrompt(base, { stable: true })).not.toContain('is on PATH as python')
		expect(composeEnvironmentPrompt({ ...base, documentRuntime: false })).not.toContain(
			'is on PATH as python',
		)
	})

	it('is left out when no shell tool is offered', () => {
		const text = composeEnvironmentPrompt({ ...base, tools: ['read'], documentRuntime: true })
		expect(text).not.toContain('is on PATH as python')
	})

	it('is left out inside the sandbox, where the runtime is not on PATH', () => {
		const text = composeEnvironmentPrompt({
			...base,
			documentRuntime: true,
			boundary: {
				sandbox: { environment: 'linux-bwrap', enforced: ['filesystem'] },
				escape: 'ask',
				interactive: true,
			},
		})
		expect(text).not.toContain('is on PATH as python')
	})

	it('reads the health from the probe, so it never holds the facts up', async () => {
		const git = async () => null
		const yes = await readEnvironmentFacts('/', new Date(), { git, documentRuntime: () => true })
		const no = await readEnvironmentFacts('/', new Date(), { git, documentRuntime: () => false })
		expect(yes.documentRuntime).toBe(true)
		expect(no.documentRuntime).toBeUndefined()
	})
})
