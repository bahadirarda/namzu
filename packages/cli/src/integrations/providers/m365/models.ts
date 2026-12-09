/**
 * The models the chat service offers, as data.
 *
 * Nothing here is learned from the network: the live picker list needs another sign-in scope and a
 * cookie-style request, so the table is kept by hand and the service's answers correct it (a tone
 * it refuses is hidden for the rest of the process, see `errors.ts`). Names change often. When one
 * does, this file changes and nothing else.
 *
 * `scenario` decides which model a tone is (the same tone name is one Claude generation on the
 * included scenario and a newer one on the paid scenario), so the model id decides the scenario.
 */

export type M365Scenario = 'OfficeWebIncludedCopilot' | 'OfficeWebPaidCopilot'
export type M365LicenseType = 'Starter' | 'Premium'

export interface M365Model {
	readonly id: string
	readonly name: string
	/** The service's name for the model. */
	readonly tone: string
	readonly scenario: M365Scenario
	/** The kind of seat that serves it. Any seat serves `basic`. */
	readonly seat: 'basic' | 'premium'
	/** Counted against a priority-access budget of its own. */
	readonly metered?: boolean
	/** Charged to Copilot credits. */
	readonly credits?: boolean
	/**
	 * `emulated`: the driver asks for tool calls in fenced blocks and reads them back.
	 * `chat`: plain conversation only, tools are not offered.
	 */
	readonly tools: 'emulated' | 'chat'
	/** Spoken to in the person's voice ("I will run each block you send"). */
	readonly framing: 'relay' | 'default'
	/** The model's own remote sandbox, when it has one it prefers to use. */
	readonly sandbox?: string
}

const INCLUDED = 'OfficeWebIncludedCopilot' as const
const PAID = 'OfficeWebPaidCopilot' as const

export const M365_MODELS: readonly M365Model[] = [
	{
		id: 'm365-copilot',
		name: 'Auto',
		tone: 'magic',
		scenario: INCLUDED,
		seat: 'basic',
		tools: 'chat',
		framing: 'default',
	},
	{
		id: 'quick',
		name: 'GPT-5.5 Quick',
		tone: 'Gpt_5_5_Chat',
		scenario: INCLUDED,
		seat: 'basic',
		tools: 'chat',
		framing: 'default',
	},
	{
		id: 'gpt-5.5-think-deeper',
		name: 'GPT-5.5 Think Deeper',
		tone: 'Gpt_5_5_Reasoning',
		scenario: INCLUDED,
		seat: 'basic',
		tools: 'chat',
		framing: 'relay',
	},
	{
		id: 'gpt-5.6-quick',
		name: 'GPT-5.6 Quick',
		tone: 'Gpt_5_6_Chat',
		scenario: INCLUDED,
		seat: 'basic',
		tools: 'chat',
		framing: 'default',
	},
	{
		id: 'gpt-5.6-think-deeper',
		name: 'GPT-5.6 Think Deeper',
		tone: 'Gpt_5_6_Reasoning',
		scenario: INCLUDED,
		seat: 'basic',
		tools: 'chat',
		framing: 'relay',
	},
	{
		id: 'claude-sonnet',
		name: 'Claude Sonnet',
		tone: 'Claude_Sonnet',
		scenario: INCLUDED,
		seat: 'premium',
		tools: 'emulated',
		framing: 'relay',
	},
	{
		id: 'claude-sonnet-5.5',
		name: 'Claude Sonnet 5.5',
		tone: 'Claude_Sonnet',
		scenario: PAID,
		seat: 'premium',
		metered: true,
		tools: 'emulated',
		framing: 'relay',
	},
	{
		id: 'claude-sonnet-5',
		name: 'Claude Sonnet 5',
		tone: 'Claude_Sonnet_5',
		scenario: PAID,
		seat: 'premium',
		tools: 'emulated',
		framing: 'relay',
	},
	{
		id: 'claude-opus-4.8',
		name: 'Claude Opus 4.8',
		tone: 'Claude_Opus',
		scenario: INCLUDED,
		seat: 'premium',
		tools: 'emulated',
		framing: 'relay',
	},
	{
		id: 'claude-opus',
		name: 'Claude Opus 5.5',
		tone: 'Claude_Opus',
		scenario: PAID,
		seat: 'premium',
		metered: true,
		tools: 'emulated',
		framing: 'relay',
	},
	{
		id: 'claude-fable',
		name: 'Claude Fable',
		tone: 'Claude_Fable',
		scenario: INCLUDED,
		seat: 'premium',
		credits: true,
		tools: 'emulated',
		framing: 'relay',
	},
	{
		id: 'gpt-6.2-sol',
		name: 'GPT-6.2 Sol',
		tone: 'Gpt_62_Sol_Reasoning',
		scenario: INCLUDED,
		seat: 'premium',
		tools: 'emulated',
		framing: 'relay',
		sandbox: 'the bash sandbox with /mnt/data and /home/oai',
	},
	{
		id: 'gpt-6.1-sol',
		name: 'GPT-6.1 Sol',
		tone: 'Gpt_61_Sol_Reasoning',
		scenario: INCLUDED,
		seat: 'premium',
		tools: 'emulated',
		framing: 'relay',
		sandbox: 'the bash sandbox with /mnt/data and /home/oai',
	},
	{
		id: 'gpt-6-sol',
		name: 'GPT-6 Sol',
		tone: 'Gpt_6_Sol_Reasoning',
		scenario: INCLUDED,
		seat: 'premium',
		tools: 'emulated',
		framing: 'relay',
		sandbox: 'the bash sandbox with /mnt/data and /home/oai',
	},
	{
		id: 'gpt-6-think-deeper',
		name: 'GPT-6 Think Deeper',
		tone: 'Gpt_6_Reasoning',
		scenario: PAID,
		seat: 'premium',
		tools: 'emulated',
		framing: 'relay',
	},
	{
		id: 'gpt-6.2-astra',
		name: 'GPT-6.2 Astra',
		tone: 'Gpt_62_Astra_Reasoning',
		scenario: INCLUDED,
		seat: 'premium',
		credits: true,
		tools: 'emulated',
		framing: 'relay',
		sandbox: 'the bash sandbox with /mnt/data and /home/oai',
	},
	{
		id: 'gpt-6-astra',
		name: 'GPT-6 Astra',
		tone: 'Gpt_6_Astra_Reasoning',
		scenario: PAID,
		seat: 'premium',
		credits: true,
		tools: 'emulated',
		framing: 'relay',
		sandbox: 'the bash sandbox with /mnt/data and /home/oai',
	},
]

/** What a fresh sign-in starts on. */
export const M365_DEFAULT_MODEL = 'claude-sonnet'

/** The model that works on a basic seat; named in the help text of a licence refusal. */
export const M365_BASIC_MODEL = 'quick'

export function findM365Model(id: string): M365Model | undefined {
	return M365_MODELS.find((model) => model.id === id)
}

export function licenseTypeOf(model: M365Model): M365LicenseType {
	return model.seat === 'premium' || model.scenario === PAID ? 'Premium' : 'Starter'
}

/** One word per fact worth showing beside a model in a menu. */
export function m365ModelTags(model: M365Model): string[] {
	const tags: string[] = []
	if (model.seat === 'premium') tags.push('Premium')
	if (model.credits) tags.push('Credits')
	if (model.metered) tags.push('Limited')
	if (model.tools === 'chat') tags.push('Chat only')
	return tags
}
