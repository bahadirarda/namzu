// The decision-model contract (the way of working).
export {
	type ChoiceDecision,
	type DecisionCalibration,
	DecisionError,
	type DecisionModel,
	type DecisionRequestOptions,
	type ScoreDecision,
	type YesNoDecision,
} from './contract.js'

export { decisionAddressProblem, isLocalAddress, normalizeDecisionAddress } from './address.js'

// Driver selection + the drivers themselves.
export {
	type AzureDecisionProviderConfig,
	createDecisionModel,
	type DecisionProvider,
	type DecisionProviderConfig,
	type HttpDecisionProviderConfig,
	type LocalDecisionProviderConfig,
	type SubscriptionDecisionProviderConfig,
	type OpenAiDecisionProviderConfig,
} from './create.js'
export { type AzureFoundryConfig, AzureFoundryDecisionModel } from './drivers/azure-foundry.js'
export {
	optionLabel,
	SELF_REPORTED_P,
	SUBSCRIPTION_DEFAULT_TIMEOUT_MS,
	type SubscriptionChatConfig,
	SubscriptionChatDecisionModel,
	type SubscriptionComplete,
	type SubscriptionCompleteRequest,
	type SubscriptionCompleteResult,
	type SubscriptionConfidence,
	type SubscriptionTokenLogprob,
} from './drivers/subscription-chat.js'
export { type HttpDecisionConfig, HttpDecisionModel } from './drivers/http.js'
export {
	alternateModel,
	isKnownModel,
	OPENAI_DEFAULT_COOLDOWN_MS,
	OPENAI_ALTERNATE_MODEL,
	OPENAI_DEFAULT_BASE_URL,
	OPENAI_DEFAULT_TIMEOUT_MS,
	OPENAI_DOCS_MODEL,
	type OpenAiDecisionConfig,
	OpenAiDecisionModel,
} from './drivers/openai.js'
export { OPENAI_MAX_QUESTIONS, type OpenAiQuestionSpec } from './drivers/openai-wire.js'
export {
	LOCAL_CHAT_MEMORY_MS,
	LOCAL_DEFAULT_TIMEOUT_MS,
	LOCAL_UNCALIBRATED_P,
	LOCAL_WARM_TIMEOUT_MS,
	type LocalDecisionConfig,
	LocalDecisionModel,
	type LocalWire,
	localChatUrl,
	localSystemOneUrl,
} from './drivers/local.js'
export {
	forgetCriteriaForms,
	readableServiceText,
	refusesQuestionField,
	schemaIssues,
} from './drivers/wire.js'

// The agent-facing behaviour.
export { createDecisionTool, DECIDE_TOOL_NAME, type DecisionToolOptions } from './tool.js'

// The decision models offered on this computer, and which suit a machine.
export {
	CURATED_DECISION_MODELS,
	type CuratedDecisionModel,
	curatedForInstalledName,
	type DecisionPointName,
	findCuratedDecisionModel,
	type LocalRecommendation,
	type LocalRuntime,
	type MachineProfile,
	modelGetCommand,
	normalizeModelName,
	recommendLocalModels,
} from './models.js'

// "Set it up for me": the jobs handed to a conversation, with their prepared messages.
export {
	DECISION_LOCAL_RECIPE,
	decisionLocalMessage,
	findSetupRecipe,
	oneLine,
	SETUP_IDLE_GRACE_MS,
	SETUP_MAX_WATCH_MS,
	SETUP_PERMISSION_MODE,
	SETUP_RECIPES,
	SETUP_SERVER_PORTS,
	type SetupAnswers,
	type SetupFacts,
	type SetupOs,
	type SetupRecipe,
	type SetupSnapshot,
	type SetupTestOutcome,
	type SetupVerdict,
} from './setup-recipes.js'
