import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseDocument } from '../../embeddables-deploy/vendor/yaml.mjs'

function runBuild(cli) {
  const actionFile = new URL('../action.yml', import.meta.url)
  assert.doesNotThrow(() => readFileSync(actionFile), 'the build-only action must exist')
  const doc = parseDocument(readFileSync(actionFile, 'utf8'))
  assert.deepEqual(doc.errors, [])
  const action = doc.toJS()
  assert.equal(action.runs.using, 'composite')
  assert.equal(action.runs.steps.length, 1)
  const [step] = action.runs.steps
  const cwd = mkdtempSync(join(tmpdir(), 'embeddables-build-test-'))
  if (cli) {
    mkdirSync(join(cwd, 'node_modules', '.bin'), { recursive: true })
    writeFileSync(join(cwd, 'node_modules', '.bin', 'em'), `#!/bin/bash\n${cli}\n`, { mode: 0o700 })
  }
  const result = spawnSync(step.shell, ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run], {
    cwd,
    env: { PATH: process.env.PATH },
    encoding: 'utf8',
  })
  assert.ifError(result.error)
  return result
}

test('runs the project-installed em build without deployment credentials', () => {
  const result = runBuild('[[ "$#" -eq 1 && "$1" == build ]] || exit 42; printf "build ran\\n"')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, 'build ran\n')
})

test('fails the check when em build fails', () => {
  const result = runBuild('printf "Invalid config\\n" >&2; exit 7')
  assert.equal(result.status, 7)
  assert.match(result.stderr, /Invalid config/)
})

test('fails with setup guidance when the CLI is not installed', () => {
  const result = runBuild()
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /install.*dependencies/i)
})
