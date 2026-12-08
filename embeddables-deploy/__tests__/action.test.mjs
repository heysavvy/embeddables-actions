import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseDocument } from '../vendor/yaml.mjs'

function runBuild(cli, build, config, setup) {
  const actionFile = new URL('../action.yml', import.meta.url)
  const doc = parseDocument(readFileSync(actionFile, 'utf8'))
  assert.deepEqual(doc.errors, [])
  const action = doc.toJS()
  assert.equal(action.runs.using, 'composite')

  const [step, deploy] = action.runs.steps
  assert.equal(step.id, 'build')

  assert.equal(deploy.id, 'deploy')
  assert.equal(deploy.if, undefined, 'deploy depends on the preceding step succeeding')
  const cwd = mkdtempSync(join(tmpdir(), 'embeddables-build-test-'))
  setup?.(cwd)
  if (cli) {
    mkdirSync(join(cwd, 'node_modules', '.bin'), { recursive: true })
    writeFileSync(join(cwd, 'node_modules', '.bin', 'em'), `#!/bin/bash\n${cli}\n`, { mode: 0o700 })
  }
  const result = spawnSync(step.shell, ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run], {
    cwd,
    env: {
      PATH: process.env.PATH,
      TMPDIR: cwd,
      INPUT_BUILD: build ?? action.inputs.build.default,
      INPUT_CONFIG: config ?? action.inputs.config.default,
    },
    encoding: 'utf8',
  })
  assert.ifError(result.error)
  if (config) assert.equal(step.env.INPUT_CONFIG, deploy.env.INPUT_CONFIG)
  if (setup) assert.equal(existsSync(join(cwd, 'embeddables', '_dist')), false)
  return result
}

test('omitting build skips em build even when the CLI is installed', () => {
  const result = runBuild('exit 42')
  assert.equal(result.status, 0, result.stderr)
})

test('omitting build does not require the CLI', () => {
  const result = runBuild()
  assert.equal(result.status, 0, result.stderr)
})

test('build true runs the project-installed em build without deployment credentials', () => {
  const result = runBuild('[[ "$#" -eq 1 && "$1" == build ]] || exit 42; printf "build ran\\n"', 'true')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, 'build ran\n')
})

test('build false skips em build even without the CLI installed', () => {
  const result = runBuild(undefined, 'false')
  assert.equal(result.status, 0, result.stderr)
})

test('rejects unsupported build values rather than silently skipping', () => {
  const result = runBuild(undefined, 'no')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /true or false/)
})

test('fails the check when em build fails', () => {
  const result = runBuild('printf "Invalid config\\n" >&2; exit 7', 'true')
  assert.equal(result.status, 7)
  assert.match(result.stderr, /Invalid config/)
})

test('fails with setup guidance when the CLI is not installed', () => {
  const result = runBuild(undefined, 'true')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /install.*dependencies/i)
})

test('validates the selected config and adjacent schemas without touching the default build output', () => {
  const result = runBuild(`
    [[ $(<embeddables/config.yaml) == selected ]] || exit 41
    [[ $(<embeddables/forms/example/schema.yaml) == schema ]] || exit 42
    [[ $(<package.json) == '{}' ]] || exit 43
    [[ $(<embeddables/_protocols/p_email/20260803.0.1/schema.ts) == protocol ]] || exit 44
    mkdir embeddables/_dist
    printf 'validated\\n'
  `, 'true', 'configs with spaces/preview.yml', cwd => {
    mkdirSync(join(cwd, 'configs with spaces/forms/example'), { recursive: true })
    mkdirSync(join(cwd, 'configs with spaces/_protocols/p_email/20260803.0.1'), { recursive: true })
    mkdirSync(join(cwd, 'embeddables'))
    writeFileSync(join(cwd, 'configs with spaces/preview.yml'), 'selected')
    writeFileSync(join(cwd, 'configs with spaces/forms/example/schema.yaml'), 'schema')
    writeFileSync(join(cwd, 'configs with spaces/_protocols/p_email/20260803.0.1/schema.ts'), 'protocol')
    writeFileSync(join(cwd, 'embeddables/config.yaml'), 'default')
    writeFileSync(join(cwd, 'package.json'), '{}')
  })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, 'validated\n')
})

test('fails when the selected config is missing even if a default config exists', () => {
  const result = runBuild('exit 0', 'true', 'configs/missing.yml', cwd => {
    mkdirSync(join(cwd, 'embeddables'))
    writeFileSync(join(cwd, 'embeddables/config.yaml'), 'default')
  })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /configs\/missing\.yml/)
})
