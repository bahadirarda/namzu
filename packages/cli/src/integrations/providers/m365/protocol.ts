/**
 * The chat service's wire shapes: the address of the hub, the headers Namzu presents, and the
 * frames that start a turn. This is the one place to look after Microsoft changes something.
 *
 * The values are copied from what Microsoft's own web client sends. None of them is documented;
 * `VARIANTS` in particular is a list of feature flags, most of which were never shown to matter.
 * They stay as one constant so a change is a one-line edit. Namzu presents itself to the service
 * as that web client (origin, a browser user agent): the service requires it.
 */

import { platform } from 'node:os'

import { type M365Model, licenseTypeOf } from './models.js'

export const HUB_PATH = '/m365Copilot/Chathub'

export const HUB_ORIGIN_HEADER = 'https://m365.cloud.microsoft'

export const HUB_USER_AGENT =
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0'

export const VARIANTS: readonly string[] = [
	'EnableMcpServerWidgets',
	'feature.EnableMcpServerWidgets',
	'feature.EnableLuForChatCIQ',
	'feature.enableChatCIQPlugin',
	'EnableRequestPlugins',
	'feature.EnableSensitivityLabels',
	'EnableUnsupportedUrlDetector',
	'feature.IsCustomEngineCopilotEnabled',
	'feature.bizchatfluxv3',
	'feature.enablechatpages',
	'feature.enableCodeCanvas',
	'feature.turnOnWorkTabRecommendation',
	'turnOffWorkTabUpsellFromClient',
	'feature.turnOnDARecommendation',
	'feature.IsStreamingModeInChatRequestEnabled',
	'IncludeSourceAttributionsConcise',
	'SkipPublishEmptyMessage',
	'feature.EnableDeduplicatingSourceAttributions',
	'Enable3PActionProgressMessages',
	'feature.enableClientWebRtc',
	'feature.EnableMeetingRecapOfSeriesMeetingWithCiq',
	'feature.EnableReferencesListCompleteSignal',
	'feature.StorageMessageSplitDisabled',
	'feature.EnableCuaTakeControlApi',
	'feature.cwcallowedos',
	'feature.disabledisallowedmsgs',
	'feature.enableCitationsForSynthesisData',
	'feature.enableGenerateGraphicArtOptionsSet',
	'cdximagen',
	'feature.EnableUpdatedUXForConfirmationDialog',
	'feature.EnableClientFileURLSupportForOfficeWebPaidCopilot',
	'feature.EnableDesignEditorImageGrounding',
	'feature.EnableDesignerEditor',
	'feature.OfficeWebToHelix',
	'feature.OfficeDesktopToHelix',
	'feature.M365TeamsHubToHelix',
	'feature.OwaHubToHelix',
	'feature.MonarchHubToHelix',
	'feature.Win32OutlookHubToHelix',
	'feature.MacOutlookHubToHelix',
	'Agt_bizchat_enableGpt5ForHelix',
]

export const ALLOWED_MESSAGE_TYPES: readonly string[] = [
	'Chat',
	'Suggestion',
	'InternalSearchQuery',
	'Disengaged',
	'InternalLoaderMessage',
	'Progress',
	'RenderCardRequest',
	'SemanticSerp',
	'GenerateContentQuery',
	'SearchQuery',
	'ConfirmationCard',
	'DeveloperLogs',
	'EndOfRequest',
	'ReferencesListComplete',
]

export interface HubTurn {
	readonly oid: string
	readonly tid: string
	readonly token: string
	readonly conversationId: string
	readonly sessionId: string
	readonly requestId: string
	readonly model: M365Model
	readonly prompt: string
	readonly isStartOfSession: boolean
}

/** The address of one turn's socket. It carries the access token: never print it. */
export function buildHubUrl(origin: string, turn: HubTurn): string {
	const query: [string, string][] = [
		['chatsessionid', turn.requestId],
		['clientrequestid', turn.requestId],
		['X-SessionId', turn.sessionId],
		['ConversationId', turn.conversationId],
		['access_token', turn.token],
		['variants', VARIANTS.join(',')],
		['source', '"officeweb"'],
		['product', 'Office'],
		['agentHost', 'Bizchat.FullScreen'],
		['licenseType', licenseTypeOf(turn.model)],
		['agent', 'web'],
		['scenario', turn.model.scenario],
		// A temporary chat: the thread does not appear in the person's Copilot history.
		['disableMemory', '1'],
	]
	const search = query.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')
	return `${origin}${HUB_PATH}/${encodeURIComponent(turn.oid)}@${encodeURIComponent(turn.tid)}?${search}`
}

/** An address with the token and every other value taken out, safe for a log line or an error. */
export function redactHubUrl(text: string): string {
	return text.replace(/access_token=[^&\s"']*/g, 'access_token=…')
}

export function hubHeaders(conversationId: string, locale = 'en-US'): Record<string, string> {
	return {
		Origin: HUB_ORIGIN_HEADER,
		'User-Agent': HUB_USER_AGENT,
		'Accept-Language': `${locale},en;q=0.9`,
		'Cache-Control': 'no-cache',
		Pragma: 'no-cache',
		// Without it the front end spreads one conversation over two regions and the turns fork.
		'X-RoutingParameter-SessionKey': conversationId,
	}
}

export const HANDSHAKE = { protocol: 'json', version: 1 } as const

export const STOP_FRAME = { arguments: [{}], invocationId: '1', target: 'stop', type: 1 } as const

export const PONG_FRAME = { type: 6 } as const

function deviceOs(): string {
	const os = platform()
	return os === 'win32' ? 'Windows' : os === 'darwin' ? 'macOS' : 'Linux'
}

export interface Clientside {
	readonly timeZone?: string
	readonly timeZoneOffset?: number
	readonly locale?: string
	readonly now?: () => Date
}

/** The chat frame and the Metrics frame, to be sent together after the handshake. */
export function buildTurnFrames(turn: HubTurn, client: Clientside = {}): unknown[] {
	const now = (client.now ?? (() => new Date()))()
	const iso = now.toISOString()
	const timeZone = client.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC'
	const offset = client.timeZoneOffset ?? -now.getTimezoneOffset() / 60
	const locale = (client.locale ?? Intl.DateTimeFormat().resolvedOptions().locale ?? 'en-US')
		.toLowerCase()
		.replace('_', '-')
	return [
		{
			arguments: [
				{
					source: 'officeweb',
					clientCorrelationId: turn.requestId,
					sessionId: turn.sessionId,
					optionsSets: [],
					streamingMode: 'ConciseWithPadding',
					spokenTextMode: 'None',
					options: {},
					extraExtensionParameters: {},
					allowedMessageTypes: ALLOWED_MESSAGE_TYPES,
					sliceIds: [],
					threadLevelGptId: {},
					traceId: turn.requestId,
					isStartOfSession: turn.isStartOfSession,
					clientInfo: {
						clientPlatform: 'mcmcopilot-web',
						clientAppName: 'Office',
						clientEntrypoint: 'mcmcopilot-officeweb',
						clientSessionId: turn.sessionId,
						clientAppType: 'Web',
						deviceOS: deviceOs(),
						deviceType: 'Desktop',
					},
					message: {
						author: 'user',
						inputMethod: 'Keyboard',
						text: turn.prompt,
						entityAnnotationTypes: ['People', 'File', 'Event', 'Email', 'TeamsMessage'],
						requestId: turn.requestId,
						locationInfo: { timeZoneOffset: offset, timeZone },
						locale,
						messageType: 'Chat',
						experienceType: 'Default',
						adaptiveCards: [],
						clientPreferences: {},
					},
					plugins: [],
					isSbsSupported: true,
					tone: turn.model.tone,
					renderReferencesBehindEOS: true,
					disconnectBehavior: 'continue',
				},
			],
			invocationId: '0',
			target: 'chat',
			type: 4,
		},
		{
			arguments: [
				{
					Timestamps: {
						ConnectionStart: iso,
						UserInputStart: iso,
						ConnectionEstablished: iso,
						UserInputSubmit: iso,
					},
				},
			],
			target: 'Metrics',
			type: 1,
		},
	]
}
