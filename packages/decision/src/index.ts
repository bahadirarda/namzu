// The decision-model contract (the way of working).
export {
	type ChoiceDecision,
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
} from './create.js'
export { type AzureFoundryConfig, AzureFoundryDecisionModel } from './drivers/azure-foundry.js'
export { type HttpDecisionConfig, HttpDecisionModel } from './drivers/http.js'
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
