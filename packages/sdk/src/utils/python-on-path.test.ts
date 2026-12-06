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
})
