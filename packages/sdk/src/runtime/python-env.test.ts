import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
	clearPythonLayerCache,
	commandMentionsPip,
	ensurePythonLayer,
	pythonEnvPaths,
	pythonLayerRestored,
	readAddedPackages,
	recordAddedPackages,
} from './python-env.js'
import type { PythonRuntime } from './python-runtime.js'

/**
 * A stand-in for the bundled interpreter: a shell script that answers the four calls the layer
 * makes (`-m venv`, `-m pip --version`, `-m pip freeze --local`, `-m pip install -r`). Its
 * "installed libraries" are the lines of `added.txt` beside the layer's own folder, so what a
 * layer holds can be set and read as plain files.
 */
const STAND_IN = `#!/bin/sh
here="$(cd "$(dirname "$0")/.." && pwd)"
[ "$1" = "-I" ] && shift
[ "$1" = "-m" ] || exit 2
shift
case "$1" in
venv)
	for last; do :; done
	echo "venv $last" >> "$STAND_IN_LOG"
	mkdir -p "$last/bin"
	cp "$0" "$last/bin/python"
	chmod +x "$last/bin/python"
	;;
pip)
	shift
	case "$1" in
	--version) echo "pip 24.0 (stand-in)" ;;
	freeze) [ -f "$here/added.txt" ] && cat "$here/added.txt"; exit 0 ;;
	install)
		[ -f "$STAND_IN_FAIL" ] && exit 1
		for last; do :; done
		cat "$last" >> "$here/added.txt"
		echo "install $last" >> "$STAND_IN_LOG"
		;;
	esac
	;;
esac
`

let scratch: string
let log: string

function makeBase(version: string): PythonRuntime {
	const root = join(scratch, `base-${version}`)
	mkdirSync(join(root, 'python', 'bin'), { recursive: true })
	const interpreter = join(root, 'python', 'bin', 'python3')
	writeFileSync(interpreter, STAND_IN)
	chmodSync(interpreter, 0o755)
	return {
		root,
		interpreter,
		binDir: join(root, 'python', 'bin'),
		runtimeVersion: version,
		pythonVersion: '3.12.14',
		source: 'env',
	}
}

const options = () => ({
	env: {
		PATH: process.env.PATH ?? '/usr/bin:/bin',
		STAND_IN_LOG: log,
		STAND_IN_FAIL: join(scratch, 'fail-install'),
	},
	home: join(scratch, 'home'),
})

beforeEach(() => {
	scratch = mkdtempSync(join(tmpdir(), 'namzu-pyenv-'))
	log = join(scratch, 'log.txt')
	writeFileSync(log, '')
	clearPythonLayerCache()
})
afterEach(() => {
	clearPythonLayerCache()
	rmSync(scratch, { recursive: true, force: true })
})

describe.skipIf(process.platform === 'win32')('the writable layer on the document runtime', () => {
	it('is made from the base on first need, with pip launchers, and is not made twice', async () => {
		const base = makeBase('1.0.0')
		const layer = await ensurePythonLayer(base, options())
		const paths = pythonEnvPaths(base, options())

		expect(layer?.root).toBe(join(scratch, 'home', '.namzu', 'runtimes', 'python-env', '1.0.0'))
		expect(layer?.binDir).toBe(paths.binDir)
		expect(existsSync(paths.interpreter)).toBe(true)
		for (const name of ['pip', 'pip3']) {
			const mode = statSync(join(paths.binDir, name)).mode
			expect(mode & 0o111).not.toBe(0)
			expect(readFileSync(join(paths.binDir, name), 'utf8')).toContain('-m pip')
		}
		expect(JSON.parse(readFileSync(paths.marker, 'utf8'))).toMatchObject({
			runtimeVersion: '1.0.0',
			base: base.interpreter,
		})
		expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual([`venv ${paths.root}`])

		clearPythonLayerCache()
		await ensurePythonLayer(base, options())
		expect(readFileSync(log, 'utf8').trim().split('\n')).toHaveLength(1)
	})

	it('goes to a folder named by NAMZU_PYTHON_ENV_DIR when Desktop sets one', async () => {
		const base = makeBase('1.0.0')
		const dir = join(scratch, 'app-data', 'python-env')
		const layer = await ensurePythonLayer(base, {
			...options(),
			env: { ...options().env, NAMZU_PYTHON_ENV_DIR: dir },
		})
		expect(layer?.root).toBe(join(dir, '1.0.0'))
	})

	it('does not make a layer when the base cannot make one', async () => {
		const base = makeBase('1.0.0')
		writeFileSync(base.interpreter, '#!/bin/sh\nexit 1\n')
		expect(await ensurePythonLayer(base, options())).toBeUndefined()
		expect(existsSync(pythonEnvPaths(base, options()).lock)).toBe(false)
	})

	it('writes down what was added and brings it back into the layer of a new base version', async () => {
		const first = makeBase('1.0.0')
		await ensurePythonLayer(first, options())
		const firstPaths = pythonEnvPaths(first, options())
		writeFileSync(join(firstPaths.root, 'added.txt'), 'six==1.16.0\nrequests==2.32.3\n')

		expect(await recordAddedPackages(first, options())).toEqual(['requests==2.32.3', 'six==1.16.0'])
		expect(await readAddedPackages(options())).toEqual(['requests==2.32.3', 'six==1.16.0'])

		const second = makeBase('1.1.0')
		const layer = await ensurePythonLayer(second, options())
		expect(await pythonLayerRestored(second, options())).toBe(true)
		const secondPaths = pythonEnvPaths(second, options())
		expect(layer?.root).toBe(secondPaths.root)
		expect(readFileSync(join(secondPaths.root, 'added.txt'), 'utf8')).toBe(
			'requests==2.32.3\nsix==1.16.0\n',
		)
		expect(JSON.parse(readFileSync(secondPaths.marker, 'utf8')).restored).toBe(true)
	})

	it('keeps the list when the reinstall did not finish', async () => {
		const first = makeBase('1.0.0')
		await ensurePythonLayer(first, options())
		writeFileSync(join(pythonEnvPaths(first, options()).root, 'added.txt'), 'six==1.16.0\n')
		await recordAddedPackages(first, options())

		writeFileSync(join(scratch, 'fail-install'), '')
		const second = makeBase('1.1.0')
		await ensurePythonLayer(second, options())
		expect(await pythonLayerRestored(second, options())).toBe(false)
		// Nothing came back, and the list is not shortened to what the new layer holds.
		expect(await recordAddedPackages(second, options())).toEqual(['six==1.16.0'])
		expect(await readAddedPackages(options())).toEqual(['six==1.16.0'])
		expect(
			JSON.parse(readFileSync(pythonEnvPaths(second, options()).marker, 'utf8')).restored,
		).toBe(false)
	})

	it('is made again when the base moved', async () => {
		const base = makeBase('1.0.0')
		await ensurePythonLayer(base, options())
		clearPythonLayerCache()
		const moved: PythonRuntime = { ...base, interpreter: `${base.interpreter}` }
		const copy = join(scratch, 'moved-python3')
		writeFileSync(copy, STAND_IN)
		chmodSync(copy, 0o755)
		moved.interpreter = copy
		await ensurePythonLayer(moved, options())
		expect(readFileSync(log, 'utf8').trim().split('\n')).toHaveLength(2)
	})
})

describe('commandMentionsPip', () => {
	it.each([
		'pip install six',
		'pip3 uninstall -y six',
		'python -m pip install six',
		'python3 -I -m pip list',
		'cd x && pip install -r requirements.txt',
		'uv pip install six',
	])('reads %s as a pip command', (command) => {
		expect(commandMentionsPip(command)).toBe(true)
	})

	it.each(['python make.py', 'echo hippie', 'cat pipeline.txt', 'ls /usr/lib/pip-tools'])(
		'does not read %s as one',
		(command) => {
			expect(commandMentionsPip(command)).toBe(false)
		},
	)
})
