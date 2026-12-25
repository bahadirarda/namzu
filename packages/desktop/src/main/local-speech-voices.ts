import { createHash } from 'node:crypto'
import type { LocalSpeechEngine } from '../shared/local-speech-protocol.js'
import {
	EMA_MODEL_FILES,
	EMA_MODEL_REVISION,
	EMA_SOURCE_REVISION,
	LOCAL_SPEECH_WORKER_SOURCE,
	piperWorker,
} from './local-speech-assets.js'

/** Each voice is a single-speaker eSpeak model and its required ONNX JSON config.
 * File digests and dataset terms come from the pinned revision's LFS and MODEL_CARD files. */
const revision = '58a8b9408e89ae616f72cdef2df05ebce43aa58d'
const voices = {
	'piper-en-us-ljspeech': {
		name: 'Piper · LJ Speech',
		description: 'US English voice. Runs locally on CPU in its own Python environment.',
		dataset: 'public domain',
		filename: 'en_US-ljspeech-medium',
		bytes: 63531379,
		sha256: '6f52a751e2349abe7a76735eb09dc1875298c77ea2342ffd2fef79ff81b87f22',
		configBytes: 4972,
		configSha256: '141d612cc0a95ed7efc1ca936b845c2364967f2e9217c5dbfcf69fc4d6c65860',
	},
	'piper-en-gb-alba': {
		name: 'Piper · Alba',
		description: 'British English voice. Runs locally on CPU in its own Python environment.',
		dataset: 'CC BY 4.0',
		filename: 'en_GB-alba-medium',
		bytes: 63221984,
		sha256: '1f9da809b6da1ef4190bb5dd6cce4f4af803274539e9cf9e0693085150bac3d7',
		configBytes: 6295,
		configSha256: 'ed4b1f015a8aae5eb26d4bdeed7b712c660f5698a0dd954aa6df9c8be60b900b',
	},
	'piper-de-de-thorsten': {
		name: 'Piper · Thorsten',
		description: 'German voice. Runs locally on CPU in its own Python environment.',
		dataset: 'CC0',
		filename: 'de_DE-thorsten-medium',
		bytes: 63221984,
		sha256: 'fd270eb3d1ebf91d763f8a0f949b1b1bebdfefaea18c3aaf8577dd34536e064f',
		configBytes: 6455,
		configSha256: 'e5bb7410dcbbcc0be6f4544f6bc66612b315ab5cb3099ec44bb46d860bc7cca9',
	},
	'piper-es-es-davefx': {
		name: 'Piper · DaveFX',
		description: 'Spanish from Spain voice. Runs locally on CPU in its own Python environment.',
		dataset: 'CC0',
		filename: 'es_ES-davefx-medium',
		bytes: 63221984,
		sha256: 'd2c9224e122321aac3c33343957fff4d0f465226cb74c66b0f520ca3f8c0dd07',
		configBytes: 6175,
		configSha256: '7d82d069eccca0f87963bd23c33166fe1ef6d24a6b231543931bfe692397f256',
	},
	'piper-fr-fr-siwis': {
		name: 'Piper · SIWIS',
		description: 'French voice. Runs locally on CPU in its own Python environment.',
		dataset: 'CC BY 4.0',
		filename: 'fr_FR-siwis-medium',
		bytes: 63221984,
		sha256: 'b1d946fd68d0347155fa59bce0a018924abbef3c1561181db45ca463d83963ef',
		configBytes: 6369,
		configSha256: '3b3efdbcdcae930c40d8255527170ec5c87bf05e510b67f53d75fd028df40f43',
	},
	'piper-it-it-paola': {
		name: 'Piper · Paola',
		description: 'Italian voice. Runs locally on CPU in its own Python environment.',
		dataset: 'CC0',
		filename: 'it_IT-paola-medium',
		bytes: 63221984,
		sha256: 'f9b8658aa8c01f8280aa88488f6e7643a639b6225a81514c40440a01f6364a20',
		configBytes: 6114,
		configSha256: '10e46e8534dd2d4051f1534ba6542f189f854454acea44a6d45ff464a83260fa',
	},
	'piper-pt-br-faber': {
		name: 'Piper · Faber',
		description: 'Brazilian Portuguese voice. Runs locally on CPU in its own Python environment.',
		dataset: 'CC0',
		filename: 'pt_BR-faber-medium',
		bytes: 63221984,
		sha256: '75e913eb463db0b6ac7ddf68d3e4c9ac19ace36dc3b710a81039b448352b8ffc',
		configBytes: 6257,
		configSha256: '6b6801319e5a70aa4d75c63343515f55d1cd671ecd1ac511586bc16216812261',
	},
} satisfies Record<
	Exclude<LocalSpeechEngine, 'ema-lightning'>,
	{
		name: string
		description: string
		dataset: string
		filename: string
		bytes: number
		sha256: string
		configBytes: number
		configSha256: string
	}
>

/** https://pypi.org/pypi/piper-tts/1.4.2/json. No distribution is built from source. */
const wheels: Record<string, { url: string; sha256: string }> = {
	'darwin-x64': {
		url: 'https://files.pythonhosted.org/packages/9c/27/5e309f1218296118e8e9ac22eeeddb0bb9a17095bd9eedcd26603eea7bf5/piper_tts-1.4.2-cp39-abi3-macosx_10_9_x86_64.whl',
		sha256: 'd996f9139c44a0bedb6a9ed45805c429a827c56ef9213933859349801fa7f4e1',
	},
	'darwin-arm64': {
		url: 'https://files.pythonhosted.org/packages/47/e1/84fcb36c7ac413bb22eb3bdda5f21861f02d0f436df0a9090949c9fec032/piper_tts-1.4.2-cp39-abi3-macosx_11_0_arm64.whl',
		sha256: '138e6adf26a8e796f53866770ea30b666b65432a5e94857c2d9a8c473a8a1f90',
	},
	'linux-arm64': {
		url: 'https://files.pythonhosted.org/packages/77/1c/260c65320df47fee582d78ad52d49d4195c5439a77b62e73306c2de835ea/piper_tts-1.4.2-cp39-abi3-manylinux_2_17_aarch64.manylinux2014_aarch64.manylinux_2_28_aarch64.whl',
		sha256: '6736329f1ef58c39272215849dffdacae601201480b08a0c892938fa4d7c8c67',
	},
	'linux-x64': {
		url: 'https://files.pythonhosted.org/packages/a7/58/7b7cbd7e570ac6eb8dbfc22de94d1457863b97876c1cb6a926e959423fb2/piper_tts-1.4.2-cp39-abi3-manylinux_2_17_x86_64.manylinux2014_x86_64.manylinux_2_28_x86_64.whl',
		sha256: 'b17184a664bd9431ce95c138f4bfb3025e1280cf26075a703dbfdcab989b8ee3',
	},
	'win32-x64': {
		url: 'https://files.pythonhosted.org/packages/c5/5a/fda959ca07554a8ec3e380b168e79fff16f3020f4956c356a613616c1994/piper_tts-1.4.2-cp39-abi3-win_amd64.whl',
		sha256: '9c4a3a11f5889ea9d0df4414dce2bd9bee5ce7d9cf604c8fd5e307441d4c031f',
	},
}

export function piperWheel(platform: NodeJS.Platform, arch: string) {
	const wheel = wheels[`${platform}-${arch}`]
	if (!wheel) throw new Error('Piper is not available on this platform.')
	return wheel
}

export interface VoiceFile {
	name: string
	url: string
	bytes: number
	sha256: string
}

function voice(engine: LocalSpeechEngine) {
	if (engine === 'ema-lightning') {
		const repository = 'canberkkkkkk/ema-lightning'
		return {
			name: 'EMA Lightning',
			description: 'Turkish voice. Runs locally on CPU in its own Python environment.',
			repository,
			license: 'Apache-2.0',
			modelRevision: EMA_MODEL_REVISION,
			sourceRevision: EMA_SOURCE_REVISION,
			engineVersion: '1.0.1' as const,
			worker: LOCAL_SPEECH_WORKER_SOURCE,
			files: EMA_MODEL_FILES.map((file) => ({
				...file,
				url: `https://huggingface.co/${repository}/resolve/${EMA_MODEL_REVISION}/${file.name}`,
			})),
		}
	}
	const item = voices[engine]
	const [locale, speaker] = item.filename.split('-')
	const repository = 'rhasspy/piper-voices'
	const url = [
		'https://huggingface.co',
		repository,
		'resolve',
		revision,
		item.filename.slice(0, 2),
		locale,
		speaker,
		'medium',
		`${item.filename}.onnx`,
	].join('/')
	const files = [
		{ name: 'voice.onnx', url, bytes: item.bytes, sha256: item.sha256 },
		{
			name: 'voice.onnx.json',
			url: `${url}.json`,
			bytes: item.configBytes,
			sha256: item.configSha256,
		},
	]
	return {
		name: item.name,
		description: item.description,
		repository,
		license: `Piper GPL-3.0-or-later · Dataset ${item.dataset}`,
		modelRevision: revision,
		sourceRevision: 'piper-tts@1.4.2',
		engineVersion: '1.4.2' as const,
		worker: piperWorker(files),
		files,
	}
}

export function speechVoice(engine: LocalSpeechEngine) {
	const chosen = voice(engine)
	return {
		...chosen,
		workerSha256: createHash('sha256').update(chosen.worker).digest('hex'),
		downloadBytes: chosen.files.reduce((sum, file) => sum + file.bytes, 0),
	}
}
