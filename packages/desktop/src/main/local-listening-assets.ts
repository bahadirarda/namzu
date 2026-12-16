/** Immutable, host-owned assets. Each install verifies every file before writing a receipt. */
export const LISTENING_MODEL_REPOSITORY = 'csukuangfj/sherpa-onnx-whisper-turbo'
export const LISTENING_MODEL_REVISION = '2ca6ff69fc878651b770880507669577ac41c2ff'
export const LISTENING_LANGUAGE = 'tr'
export const LISTENING_THREADS = 4
export const DEFAULT_LISTENING_MODEL = 'whisper-turbo'

export interface ListeningAsset {
	name: string
	role: 'encoder' | 'decoder' | 'joiner' | 'tokens' | 'voiceActivity'
	url: string
	bytes: number
	sha256: string
}

export interface ListeningModel {
	id: string
	name: string
	description: string
	repository: string
	revision: string
	languages: readonly string[]
	license: string
	assets: readonly ListeningAsset[]
}

// The multilingual token set in sherpa-onnx 1.13.8's offline-whisper-model-config.cc.
const multilingual = [
	'auto',
	'tr',
	'en',
	'af',
	'am',
	'ar',
	'as',
	'az',
	'ba',
	'be',
	'bg',
	'bn',
	'bo',
	'br',
	'bs',
	'ca',
	'cs',
	'cy',
	'da',
	'de',
	'el',
	'es',
	'et',
	'eu',
	'fa',
	'fi',
	'fo',
	'fr',
	'gl',
	'gu',
	'ha',
	'haw',
	'he',
	'hi',
	'hr',
	'ht',
	'hu',
	'hy',
	'id',
	'is',
	'it',
	'ja',
	'jw',
	'ka',
	'kk',
	'km',
	'kn',
	'ko',
	'la',
	'lb',
	'ln',
	'lo',
	'lt',
	'lv',
	'mg',
	'mi',
	'mk',
	'ml',
	'mn',
	'mr',
	'ms',
	'mt',
	'my',
	'ne',
	'nl',
	'nn',
	'no',
	'oc',
	'pa',
	'pl',
	'ps',
	'pt',
	'ro',
	'ru',
	'sa',
	'sd',
	'si',
	'sk',
	'sl',
	'sn',
	'so',
	'sq',
	'sr',
	'su',
	'sv',
	'sw',
	'ta',
	'te',
	'tg',
	'th',
	'tk',
	'tl',
	'tt',
	'uk',
	'ur',
	'uz',
	'vi',
	'yi',
	'yo',
	'zh',
]

const silero: ListeningAsset = {
	name: 'silero_vad.onnx',
	role: 'voiceActivity',
	url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx',
	bytes: 643_854,
	sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6',
}

function assetsAt(repository: string, revision: string, folder = '') {
	const base = `https://huggingface.co/${repository}/resolve/${revision}/${folder}`
	return (
		role: ListeningAsset['role'],
		name: string,
		bytes: number,
		sha256: string,
	): ListeningAsset => ({ role, name, bytes, sha256, url: base + name })
}

type PinnedFile = [bytes: number, sha256: string]

function whisper(
	prefix: string,
	name: string,
	description: string,
	revision: string,
	encoder: PinnedFile,
	decoder: PinnedFile,
): ListeningModel {
	const turkish = prefix.endsWith('-tr')
	const repository = turkish
		? 'Tinlera/whisper-turkish-sherpa-onnx'
		: `csukuangfj/sherpa-onnx-whisper-${prefix}`
	const file = assetsAt(repository, revision)
	return {
		id: `whisper-${prefix}`,
		name,
		description,
		repository,
		revision,
		languages: turkish ? ['tr'] : multilingual,
		license: turkish ? 'Apache-2.0' : 'MIT',
		assets: [
			file('encoder', `${prefix}-encoder.int8.onnx`, ...encoder),
			file('decoder', `${prefix}-decoder.int8.onnx`, ...decoder),
			file(
				'tokens',
				turkish ? 'tokens.txt' : `${prefix}-tokens.txt`,
				816_730,
				'b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126',
			),
			silero,
		],
	}
}

const turbo = whisper(
	'turbo',
	'Whisper Turbo',
	'Multilingual transcription with automatic language detection.',
	LISTENING_MODEL_REVISION,
	[674_716_297, 'b02dcdf54f348741e93fe732b67d933c8dcb6735655f710640143081db38878b'],
	[361_080_764, '20accd02388482eb3a46bd615631adfdc85e1eb2c7db9ea3f02a40ffe6b81547'],
)
const tinleraRevision = 'dba827b0c88f6ac7e9caf08b2a95e8256f01d07a'
const kulakRepository = 'ufakai/ufakzeka-kulak'
const kulakRevision = '886194bb06f71460169cd741e1fd8ed515fd9d1c'
const kulak = assetsAt(kulakRepository, kulakRevision, 'sherpa-onnx-tdt/')

export const LISTENING_MODELS: readonly ListeningModel[] = [
	turbo,
	whisper(
		'small',
		'Whisper Small',
		'Multilingual speech recognition with a smaller download than Turbo.',
		'8f3c18b358db4d1f2fc1eae49d75cd20989e4309',
		[112_442_483, '4cbe7b22fa9026b843b60a68640c747de05bafb1a11b57edc0e66c232d9f33a9'],
		[262_226_114, 'acad50b5c782696e91b55914cc5ab4f756f1532f76e22aa6fc615f39fb69a8ee'],
	),
	whisper(
		'base',
		'Whisper Base',
		'Compact multilingual model for devices with limited storage.',
		'bb53ee204431c90d314c1cc08d28d23e5b7927cc',
		[29_120_534, '0b8fb1304b6109976038efff5ace81720e00386f3ff6b54ee8c75291ca0a1e11'],
		[130_672_026, '9759d217388a01b3a4c7c15533201067b48ae819c4daafc8624e64b9409dc02d'],
	),
	{
		id: 'ufakzeka-kulak',
		name: 'ufakzeka-kulak',
		description: 'Compact Turkish speech recognition by ufak AI. Uses a local TDT decoder.',
		repository: kulakRepository,
		revision: kulakRevision,
		languages: ['tr'],
		license: 'Apache-2.0',
		assets: [
			kulak(
				'encoder',
				'encoder.int8.onnx',
				37_776_818,
				'8b19aa33674fc55ef6a37f01569be19e1b7fed5057ec1bea483c19d3ef07e4ea',
			),
			kulak(
				'decoder',
				'decoder.int8.onnx',
				3_955_864,
				'ef9ae1cc76112970f959da1351b702436ace8a3c94e7631952ba54cb4c806919',
			),
			kulak(
				'joiner',
				'joiner.int8.onnx',
				1_247_562,
				'526499204410eb962dac609aed2140dbeff8d5f7e98037c187d735031ef80664',
			),
			kulak(
				'tokens',
				'tokens.txt',
				10_138,
				'af3092629f214e420ee9a4b563663227cd1998cdd23e1a08a41d489142499c03',
			),
			silero,
		],
	},
	whisper(
		'small-tr',
		'Whisper Small Turkish',
		'Turkish fine-tune by ysdede, converted by Tinlera. May repeat words.',
		tinleraRevision,
		[112_413_411, '769f26951d324ff3fd9516f5a3db233ca9adf7f6c85ac5e515f832408de851d1'],
		[262_200_764, 'a23e7a9c50babff5efca67a80d493506c7859c8f095ab4df7098a4c30560444e'],
	),
	whisper(
		'base-tr',
		'Whisper Base Turkish',
		'Compact Turkish fine-tune by ysdede, converted by Tinlera. May repeat words.',
		tinleraRevision,
		[29_104_806, '88225cd1bc21ea993b145d2329331a8454c226ac440fdd05c6e5eb5e2aea8664'],
		[130_659_024, '88cf2858d7e8cb7302614aa7ff6944da4d7ad389f9cc8a88356332b7a7883eb4'],
	),
]

/** Existing installs keep their original default model, file names and receipt. */
export const LISTENING_ASSETS = turbo.assets
export const LISTENING_DOWNLOAD_BYTES = LISTENING_ASSETS.reduce(
	(sum, asset) => sum + asset.bytes,
	0,
)
