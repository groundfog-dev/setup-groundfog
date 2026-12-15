import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { bundledFiles, thirdPartyNotices } from '../build.js'

// #5: dist/THIRD-PARTY-NOTICES.txt, over a made-up node_modules.

function tree(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'notices-'))
  t.after(() => rmSync(root, { recursive: true }))
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), typeof content === 'string' ? content : JSON.stringify(content))
  }
  return root
}

const pkg = (name, license = 'MIT') => ({ name, version: '1.0.0', license })
const count = (s, sub) => s.split(sub).length - 1

test('notices: equal texts are grouped, whatever the input order', t => {
  const root = tree(t, {
    'node_modules/a/package.json': pkg('a'),
    'node_modules/a/LICENSE': 'shared text\n',
    'node_modules/@s/b/package.json': pkg('@s/b'),
    'node_modules/@s/b/license.md': 'shared text\r\n',
    'node_modules/a/node_modules/c/package.json': pkg('c', 'ISC'),
    'node_modules/a/node_modules/c/LICENCE': 'other text',
  })
  const inputs = ['src/main.js', 'node_modules/a/i.js', 'node_modules/@s/b/i.js', 'node_modules/a/node_modules/c/i.js']
  const out = thirdPartyNotices(root, inputs, {})
  assert.equal(count(out, 'shared text'), 1)
  assert.match(out, /^@s\/b@1\.0\.0 \(MIT\)\na@1\.0\.0 \(MIT\)\n=+\n\nshared text$/m)
  assert.match(out, /^c@1\.0\.0 \(ISC\)\n=+\n\nother text$/m)
  assert.equal(thirdPartyNotices(root, inputs.toReversed(), {}), out)
})

test('notices: NOTICE files, and nested licences only of bundled code', t => {
  const root = tree(t, {
    'node_modules/a/package.json': pkg('a', 'Apache-2.0'),
    'node_modules/a/LICENSE': 'root licence',
    'node_modules/a/NOTICE': 'root notice',
    'node_modules/a/notice.js': 'code, not a notice',
    'node_modules/a/lib/used/deep/i.js': '',
    'node_modules/a/lib/used/LICENSE': 'nested used',
    'node_modules/a/lib/unused/LICENSE': 'nested unused',
  })
  const out = thirdPartyNotices(root, ['node_modules/a/lib/used/deep/i.js'], {})
  assert.match(out, /root licence/)
  assert.match(out, /root notice/)
  assert.match(out, /^a@1\.0\.0 \(Apache-2\.0\), lib\/used\/\n=+\n\nnested used$/m)
  assert.doesNotMatch(out, /nested unused|code, not a notice/)
})

test('notices: supplied texts', t => {
  const root = tree(t, {
    'node_modules/bare/package.json': pkg('bare'),
    'node_modules/bare/NOTICE': 'a notice is not a licence',
    'node_modules/full/package.json': pkg('full'),
    'node_modules/full/LICENSE': 'full licence',
  })
  const bare = ['node_modules/bare/i.js']
  const entry = { license: 'MIT', source: 'text from upstream', text: 'bare licence' }

  assert.match(thirdPartyNotices(root, bare, { bare: entry }), /^bare@1\.0\.0 \(MIT\); text from upstream\n=+\n\nbare licence$/m)
  assert.throws(() => thirdPartyNotices(root, bare, {}), /bare@1\.0\.0 \(MIT\) ships no licence file/)
  assert.throws(() => thirdPartyNotices(root, bare, { bare: { ...entry, license: 'ISC' } }), /has a text for ISC/)
  assert.throws(() => thirdPartyNotices(root, bare, { bare: entry, gone: entry }), /has a text for gone, which is not bundled/)
  assert.throws(() => thirdPartyNotices(root, ['node_modules/full/i.js'], { full: entry }), /has a text for full, which is not bundled or ships its own/)
})

test('notices: tree-shaken files do not count as bundled', () => {
  assert.deepEqual(bundledFiles({
    inputs: { 'a.js': {}, 'b.js': {}, 'c.js': {} },
    outputs: { 'dist/main.js': { inputs: { 'a.js': { bytesInOutput: 5 }, 'b.js': { bytesInOutput: 0 } } } },
  }), ['a.js'])
})
