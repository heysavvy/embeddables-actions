import assert from 'node:assert/strict'
import test from 'node:test'

import {
  COMMENT_MARKER,
  assembleDeployConfig,
  commentMarker,
  configUploadFailureMessage,
  configUploadOptions,
  deployConfigEnabled,
  deployFailureMessage,
  deployOptions,
  deployTarget,
  findPreviewComment,
  previewComment,
  pushCommitTime,
  readPreviewConfig,
} from '../deploy.mjs'
import { DeployError } from '../vendor/deploy.mjs'
import { parseDocument } from '../vendor/yaml.mjs'

const PROJECT_ID = '00000000-0000-4000-8000-000000000001'

// * Legacy fallback to incorrect cased keys, to be removed
const CONFIG = [
  `projectId: "${PROJECT_ID}"`,
  'forms:',
  'experiments:',
  'hosting:',
  '  apps:',
  '    - slug: funnel',
  '      server: dist/server',
  '      client: dist/client',
  '',
].join('\n')

test('readPreviewConfig reads the only hosting app', () => {
  assert.deepEqual(readPreviewConfig(CONFIG), {
    projectId: PROJECT_ID,
    app: { slug: 'funnel', server: 'dist/server', client: 'dist/client' },
  })
})

test('readPreviewConfig reads project_id and lets it win over projectId', () => {
  const snakeId = '00000000-0000-4000-8000-000000000002'
  assert.equal(
    readPreviewConfig(CONFIG.replace('projectId:', 'project_id:')).projectId,
    PROJECT_ID,
  )
  const both = CONFIG.replace(
    `projectId: "${PROJECT_ID}"`,
    `project_id: "${snakeId}"\nprojectId: "${PROJECT_ID}"`,
  )
  assert.equal(readPreviewConfig(both).projectId, snakeId)
  const empty = CONFIG.replace(
    `projectId: "${PROJECT_ID}"`,
    `project_id: ""\nprojectId: "${PROJECT_ID}"`,
  )
  assert.throws(
    () => readPreviewConfig(empty),
    { message: 'embeddables/config.yaml has no project_id.' },
  )
})

test('readPreviewConfig rejects an own __proto__ key', () => {
  const text = CONFIG.replace(
    `projectId: "${PROJECT_ID}"`,
    `projectId: "${PROJECT_ID}"\n__proto__:\n  polluted: true`,
  )
  assert.throws(
    () => readPreviewConfig(text),
    { message: 'embeddables/config.yaml contains a "__proto__" key.' },
  )
})

test('readPreviewConfig requires the app input when several apps are listed', () => {
  const text = [
    CONFIG.trimEnd(),
    '    - slug: portal',
    '      server: dist/portal',
    '      client: dist/portal-client',
    '',
  ].join('\n')
  assert.throws(() => readPreviewConfig(text), /more than one hosting app/)
  assert.equal(readPreviewConfig(text, 'portal').app.slug, 'portal')
})

test('readPreviewConfig rejects an invalid slug and an unsafe path', () => {
  assert.throws(() => readPreviewConfig(CONFIG.replace('slug: funnel', 'slug: A')), /hosting slug/)
  assert.throws(
    () => readPreviewConfig(CONFIG.replace('server: dist/server', 'server: ../secret')),
    /relative path/,
  )
  assert.throws(
    () => readPreviewConfig(CONFIG.replace('client: dist/client', 'client: dist//client')),
    /relative path/,
  )
})

test('readPreviewConfig reads a dash on its own line and an inline comment', () => {
  const dashed = [
    `projectId: "${PROJECT_ID}"`,
    'hosting:',
    '  apps:',
    '    -',
    '      slug: funnel',
    '      server: dist/server',
    '      client: dist/client',
    '',
  ].join('\n')
  assert.equal(readPreviewConfig(dashed).app.slug, 'funnel')
  const commented = [
    `projectId: "${PROJECT_ID}"`,
    'hosting:',
    '  apps:',
    '    - slug: funnel # the funnel',
    '      server: dist/server',
    '      client: dist/client',
    '',
  ].join('\n')
  assert.equal(readPreviewConfig(commented).app.slug, 'funnel')
})

test('readPreviewConfig accepts install and dev and still returns the build keys', () => {
  const text = CONFIG.replace(
    '      client: dist/client\n',
    '      client: dist/client\n      install: pnpm install\n      dev: pnpm dev\n',
  )
  assert.deepEqual(readPreviewConfig(text), {
    projectId: PROJECT_ID,
    app: { slug: 'funnel', server: 'dist/server', client: 'dist/client' },
  })
})

for (const [line, key] of [
  ['install: ""', 'install'],
  ['dev: "  "', 'dev'],
  ['dev: 123', 'dev'],
  ['install: null', 'install'],
]) {
  test(`readPreviewConfig rejects ${line}`, () => {
    const text = CONFIG.replace(
      '      client: dist/client\n',
      `      client: dist/client\n      ${line}\n`,
    )
    assert.throws(
      () => readPreviewConfig(text),
      { message: `embeddables/config.yaml hosting.apps[0].${key} must be a non-empty string.` },
    )
  })
}

test('readPreviewConfig rejects an unknown hosting app key', () => {
  const text = CONFIG.replace(
    '      client: dist/client\n',
    '      client: dist/client\n      extra: true\n',
  )
  assert.throws(
    () => readPreviewConfig(text),
    { message: 'embeddables/config.yaml hosting.apps[0] contains unknown key "extra".' },
  )
})

test('readPreviewConfig reads a flow-style hosting app', () => {
  const text = [
    `projectId: "${PROJECT_ID}"`,
    'forms:',
    'experiments:',
    'hosting: { apps: [{ slug: funnel, server: dist/server, client: dist/client }] }',
    '',
  ].join('\n')
  assert.deepEqual(readPreviewConfig(text), {
    projectId: PROJECT_ID,
    app: { slug: 'funnel', server: 'dist/server', client: 'dist/client' },
  })
  const listed = [
    `projectId: "${PROJECT_ID}"`,
    'hosting:',
    '  apps: [{ slug: funnel, server: dist/server, client: dist/client }]',
    '',
  ].join('\n')
  assert.equal(readPreviewConfig(listed).app.server, 'dist/server')
})

test('previewComment puts the branch url first and the full sha on its own line', () => {
  const sha = 'a'.repeat(40)
  const body = previewComment({
    appSlug: 'funnel',
    sha,
    branchUrl: 'https://main-a1b2c3---funnel---alice.embd.co',
    commitUrl: 'https://aaaaaaa---funnel---alice.embd.co',
  })
  assert.equal(
    body,
    `**funnel** preview: https://main-a1b2c3---funnel---alice.embd.co\n\n${sha}\n\nCommit preview: https://aaaaaaa---funnel---alice.embd.co\n\n${commentMarker('funnel')}\n`,
  )
})

test('findPreviewComment picks the bot comment for the same app', () => {
  const funnel = { id: 2, user: { type: 'Bot' }, body: `x\n\n${commentMarker('funnel')}\n` }
  const portal = { id: 4, user: { type: 'Bot' }, body: `x\n\n${commentMarker('portal')}\n` }
  const comments = [
    { id: 1, user: { type: 'Bot' }, body: 'Summary by another bot' },
    { id: 3, user: { type: 'User' }, body: `quoting ${commentMarker('funnel')}` },
    portal,
    funnel,
  ]
  assert.equal(findPreviewComment(comments, 'funnel'), funnel)
  assert.equal(findPreviewComment(comments, 'portal'), portal)
  assert.equal(findPreviewComment(comments, 'shop'), null)
  assert.equal(findPreviewComment(null, 'funnel'), null)
})

test('findPreviewComment adopts a comment written with the old shared marker', () => {
  const legacy = { id: 5, user: { type: 'Bot' }, body: `Preview: x\n\n${COMMENT_MARKER}\n` }
  assert.equal(findPreviewComment([legacy], 'funnel'), legacy)
})

const APP = { slug: 'funnel', server: 'dist/server', client: 'dist/client' }

test('deployOptions resolves build folders and trims the deploy key', () => {
  assert.deepEqual(
    deployOptions({
      root: '/repo',
      projectId: PROJECT_ID,
      app: APP,
      deployKey: ' edk_abc ',
      branch: 'main',
      sha: 'a'.repeat(40),
      committedAt: null,
      apiOrigin: 'https://api.example.com/',
    }),
    {
      deployKey: 'edk_abc',
      projectId: PROJECT_ID,
      appSlug: 'funnel',
      branch: 'main',
      sha: 'a'.repeat(40),
      serverDir: '/repo/dist/server',
      clientDir: '/repo/dist/client',
      apiOrigin: 'https://api.example.com',
    },
  )
  assert.throws(
    () => deployOptions({ root: '/repo', projectId: PROJECT_ID, app: APP, deployKey: '  ' }),
    /EMBEDDABLES_DEPLOY_KEY/,
  )
})

test('deployOptions sends the commit time when known and defaults the origin', () => {
  const options = deployOptions({
    root: '/repo',
    projectId: PROJECT_ID,
    app: APP,
    deployKey: 'edk_abc',
    branch: 'main',
    sha: 'a'.repeat(40),
    committedAt: '2026-10-12T15:00:00-03:00',
    apiOrigin: '',
  })
  assert.equal(options.committedAt, '2026-10-12T15:00:00-03:00')
  assert.equal(options.apiOrigin, 'https://backend.embeddables.com')
})

test('deployFailureMessage includes the API status and code', () => {
  assert.equal(
    deployFailureMessage(new DeployError('Deploy key is invalid.', { status: 401, code: 'unauthorized' })),
    'Deploy failed (401 unauthorized): Deploy key is invalid.',
  )
  assert.equal(
    deployFailureMessage(new DeployError('Server build has no files.')),
    'Deploy failed: Server build has no files.',
  )
  assert.equal(deployFailureMessage(new Error('Config not found.')), 'Config not found.')
})

test('pushCommitTime reads the head commit only when it matches the sha', () => {
  const sha = 'a'.repeat(40)
  const event = JSON.stringify({ head_commit: { id: sha, timestamp: '2026-10-12T15:00:00-03:00' } })
  assert.equal(pushCommitTime(event, sha), '2026-10-12T15:00:00-03:00')
  assert.equal(pushCommitTime(event, 'b'.repeat(40)), null)
  assert.equal(pushCommitTime('not json', sha), null)
  assert.equal(pushCommitTime('{}', sha), null)
})

test('deployTarget uses the pushed ref and sha on push', () => {
  const env = { GITHUB_EVENT_NAME: 'push', GITHUB_REF_NAME: 'feature/x', GITHUB_SHA: 'a'.repeat(40) }
  assert.deepEqual(deployTarget(env, '{}'), {
    branch: 'feature/x',
    sha: 'a'.repeat(40),
    pullNumber: null,
  })
  assert.throws(() => deployTarget({ GITHUB_EVENT_NAME: 'push' }, '{}'), /GITHUB_REF_NAME/)
})

function pullEvent({ headRepo = 'acme/site', baseRepo = 'acme/site' } = {}) {
  return JSON.stringify({
    pull_request: {
      number: 7,
      head: { ref: 'feature/x', sha: 'b'.repeat(40), repo: { full_name: headRepo } },
      base: { ref: 'main', repo: { full_name: baseRepo } },
    },
  })
}

test('deployTarget uses the pull request head, not the merge ref', () => {
  const env = { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF_NAME: '7/merge', GITHUB_SHA: 'c'.repeat(40) }
  assert.deepEqual(deployTarget(env, pullEvent()), {
    branch: 'feature/x',
    sha: 'b'.repeat(40),
    pullNumber: 7,
  })
})

test('deployTarget skips pull requests from forks', () => {
  const env = { GITHUB_EVENT_NAME: 'pull_request' }
  const target = deployTarget(env, pullEvent({ headRepo: 'someone/site' }))
  assert.match(target.skip, /fork/)
})

test('deployTarget rejects a pull_request event without a head', () => {
  assert.throws(
    () => deployTarget({ GITHUB_EVENT_NAME: 'pull_request' }, JSON.stringify({ pull_request: {} })),
    /head ref/,
  )
})

test('deployConfigEnabled is off only for false', () => {
  for (const value of [undefined, '', 'true', 'TRUE']) assert.equal(deployConfigEnabled(value), true)
  for (const value of ['false', ' False ']) assert.equal(deployConfigEnabled(value), false)
})

const FORM_ID = 'form_1'

// * Legacy fallback to incorrect cased keys, to be removed
const CONFIG_WITH_PAGES = [
  `projectId: "${PROJECT_ID}"`,
  'forms:',
  'pages:',
  '  - path: /quiz',
  '    title: Quiz',
  'hosting:',
  '  apps:',
  '    - slug: funnel',
  '      server: dist/server',
  '      client: dist/client',
  '',
].join('\n')

const CONFIG_WITH_FORM = CONFIG_WITH_PAGES.replace('forms:', `forms:\n  - id: ${FORM_ID}\n    name: Quiz form`)

function assertValidYaml(output) {
  assert.equal(parseDocument(output).errors.length, 0)
}

test('assembleDeployConfig keeps install and dev on the uploaded hosting app', () => {
  const text = CONFIG_WITH_PAGES.replace(
    '      client: dist/client\n',
    '      client: dist/client\n      install: pnpm install\n      dev: pnpm dev\n',
  )
  const output = assembleDeployConfig(text, () => {
    throw new Error('no schema should be read')
  })
  const document = JSON.parse(output)
  assert.deepEqual(document.hosting.apps[0], {
    slug: 'funnel',
    server: 'dist/server',
    client: 'dist/client',
    install: 'pnpm install',
    dev: 'pnpm dev',
  })
  assert.deepEqual(document.pages, [{ path: '/quiz', title: 'Quiz' }])
})

test('assembleDeployConfig keeps every section when there are no forms', () => {
  const output = assembleDeployConfig(CONFIG_WITH_PAGES, () => {
    throw new Error('no schema should be read')
  })
  assertValidYaml(output)
  const document = JSON.parse(output)
  assert.deepEqual(document.forms, [])
  assert.deepEqual(document.pages, [{ path: '/quiz', title: 'Quiz' }])
  assert.deepEqual(document.hosting, {
    apps: [{ slug: 'funnel', server: 'dist/server', client: 'dist/client' }],
  })
})

test('assembleDeployConfig merges each form with its schema', () => {
  const schema = [`id: ${FORM_ID}`, 'name: Old', 'fields:', '  - key: email', 'version: 2', ''].join('\n')
  const output = assembleDeployConfig(CONFIG_WITH_FORM, (id) => (id === FORM_ID ? schema : null))
  assertValidYaml(output)
  assert.deepEqual(JSON.parse(output).forms, [
    { id: FORM_ID, name: 'Quiz form', version: 2, fields: [{ key: 'email' }] },
  ])
})

test('assembleDeployConfig rejects a missing schema', () => {
  assert.throws(
    () => assembleDeployConfig(CONFIG_WITH_FORM, () => null),
    { message: `embeddables/forms/${FORM_ID}/schema.yaml was not found.` },
  )
})

test('assembleDeployConfig rejects a schema whose id does not match', () => {
  assert.throws(
    () => assembleDeployConfig(CONFIG_WITH_FORM, () => 'id: other\nfields: []\n'),
    { message: `embeddables/forms/${FORM_ID}/schema.yaml id does not match.` },
  )
})

test('assembleDeployConfig uploads snake_case keys and leaves one_of answers unchanged', () => {
  // * Legacy fallback to incorrect cased keys, to be removed
  const schema = [
    `id: ${FORM_ID}`,
    'fields:',
    '  - key: email',
    '    protocolFieldId: field_email',
    '    oneOf:',
    '      - value: a',
    '        protocolFieldId: keep',
    '        includeInCookies: true',
    '    minLength: 1',
    '',
  ].join('\n')
  const output = assembleDeployConfig(CONFIG_WITH_FORM, () => schema)
  const document = JSON.parse(output)
  assert.equal(document.project_id, PROJECT_ID)
  assert.equal(Object.hasOwn(document, 'projectId'), false)
  assert.deepEqual(document.forms, [
    {
      id: FORM_ID,
      name: 'Quiz form',
      fields: [
        {
          key: 'email',
          protocol_field_id: 'field_email',
          one_of: [{ value: 'a', protocolFieldId: 'keep', includeInCookies: true }],
          min_length: 1,
        },
      ],
    },
  ])

  const empty = CONFIG_WITH_PAGES.replace(
    `projectId: "${PROJECT_ID}"`,
    `project_id: ""\nprojectId: "${PROJECT_ID}"`,
  )
  const emptyDocument = JSON.parse(assembleDeployConfig(empty, () => {
    throw new Error('no schema should be read')
  }))
  assert.equal(emptyDocument.project_id, '')
  assert.equal(Object.hasOwn(emptyDocument, 'projectId'), false)
})

test('assembleDeployConfig rejects __proto__ inside a one_of answer', () => {
  const schema = [
    `id: ${FORM_ID}`,
    'fields:',
    '  - key: choice',
    '    one_of:',
    '      - value: a',
    '        __proto__:',
    '          polluted: true',
    '',
  ].join('\n')
  assert.throws(
    () => assembleDeployConfig(CONFIG_WITH_FORM, () => schema),
    { message: `embeddables/forms/${FORM_ID}/schema.yaml contains a "__proto__" key.` },
  )
})

test('assembleDeployConfig leaves keys unchanged on an aliased one_of answer', () => {
  const schema = [
    `id: ${FORM_ID}`,
    'fields:',
    '  - &shared',
    '    key: source',
    '    protocolFieldId: field_email',
    '  - key: target',
    '    one_of: [*shared]',
    '',
  ].join('\n')
  const document = JSON.parse(assembleDeployConfig(CONFIG_WITH_FORM, () => schema))
  assert.deepEqual(document.forms[0].fields, [
    { key: 'source', protocol_field_id: 'field_email' },
    { key: 'target', one_of: [{ key: 'source', protocolFieldId: 'field_email' }] },
  ])
})

test('assembleDeployConfig rejects schema YAML that does not parse', () => {
  assert.throws(
    () => assembleDeployConfig(CONFIG_WITH_FORM, () => 'fields: [\n'),
    { message: `embeddables/forms/${FORM_ID}/schema.yaml could not be parsed.` },
  )
})

test('configUploadFailureMessage labels the config upload', () => {
  assert.equal(
    configUploadFailureMessage(new DeployError('Bad config', { status: 422, code: 'validation.failed' })),
    'Config upload failed (422 validation.failed): Bad config',
  )
  assert.equal(configUploadFailureMessage(new Error('boom')), 'Config upload failed: boom')
})

test('configUploadOptions uses the same branch and full SHA as hosting', () => {
  const sha = 'f'.repeat(40)
  assert.deepEqual(configUploadOptions({
    deployKey: ' edk_test ', projectId: PROJECT_ID, branch: 'feature/x', sha,
    configYaml: '{}', apiOrigin: 'https://api.example.test/',
  }), {
    deployKey: 'edk_test', projectId: PROJECT_ID, branch: 'feature/x', sha,
    configYaml: '{}', apiOrigin: 'https://api.example.test',
  })
})