import { describe, expect, it } from 'vitest'
import { withPythonRuntime } from './python-on-path.js'

const runtime = { root: '/rt', binDir: '/rt/python/bin' }

describe('withPythonRuntime', () => {
	it('puts the runtime first on PATH and sets the Python settings', () => {
		const env = withPythonRuntime({ PATH: '/usr/bin:/bin', HOME: '/h' }, runtime, 'linux')
		expect(env.PATH).toBe('/rt/python/bin:/usr/bin:/bin')
		expect(env.PYTHONUTF8).toBe('1')
		expect(env.PYTHONIOENCODING).toBe('utf-8')
		expect(env.PYTHONNOUSERSITE).toBe('1')
		expect(env.PYTHONDONTWRITEBYTECODE).toBe('1')
		expect(env.NAMZU_PYTHON_RUNTIME).toBe('/rt')
		expect(env.HOME).toBe('/h')
	})

	it('clears the variables a personal Python setup would use', () => {
		const env = withPythonRuntime(
			{ PATH: '/bin', PYTHONHOME: '/x', PYTHONPATH: '/y', PIP_INDEX_URL: 'z', pip_target: 'w' },
			runtime,
			'linux',
		)
		expect(env.PYTHONHOME).toBeUndefined()
		expect(env.PYTHONPATH).toBeUndefined()
		expect(env.PIP_INDEX_URL).toBeUndefined()
		expect(env.pip_target).toBe('w')
	})

	it('uses the Windows separator and the existing spelling of Path', () => {
		const env = withPythonRuntime(
			{ Path: 'C:\\Windows', pythonpath: 'C:\\x' },
			{ root: 'C:\\rt', binDir: 'C:\\rt\\python' },
			'win32',
		)
		expect(env.Path).toBe('C:\\rt\\python;C:\\Windows')
		expect(env.PATH).toBeUndefined()
		expect(env.pythonpath).toBeUndefined()
	})

	it('changes nothing without a runtime', () => {
		const before = { PATH: '/bin', PYTHONPATH: '/y' }
		expect(withPythonRuntime({ ...before }, undefined, 'linux')).toEqual(before)
	})

	it('puts the writable layer first, then the base, and names the layer as the environment', () => {
		const layer = { root: '/env/1.0.0', binDir: '/env/1.0.0/bin' }
		const env = withPythonRuntime(
			{ PATH: '/usr/bin', VIRTUAL_ENV: '/people/own' },
			runtime,
			'linux',
			layer,
		)
		expect(env.PATH).toBe('/env/1.0.0/bin:/rt/python/bin:/usr/bin')
		expect(env.VIRTUAL_ENV).toBe('/env/1.0.0')
		expect(env.NAMZU_PYTHON_RUNTIME).toBe('/rt')
		expect(env.PIP_DISABLE_PIP_VERSION_CHECK).toBe('1')
		expect(env.PYTHONNOUSERSITE).toBe('1')
	})

	it('falls back to the base alone, and drops a virtual environment of the person, with no layer', () => {
		const env = withPythonRuntime(
			{ PATH: '/usr/bin', VIRTUAL_ENV: '/people/own' },
			runtime,
			'linux',
		)
		expect(env.PATH).toBe('/rt/python/bin:/usr/bin')
		expect(env.VIRTUAL_ENV).toBeUndefined()
		expect(env.PIP_DISABLE_PIP_VERSION_CHECK).toBe('1')
	})
})
