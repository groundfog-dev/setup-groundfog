import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

import { buildOptions } from '../build.js'

// #7: CI must test, and esbuild target, the Node that runs the action.
test('the action runtime, the build target and CI use the same Node', () => {
  const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  const runtime = read('action.yml').match(/^  using: node(\d+)$/m)?.[1]
  assert.ok(runtime, 'action.yml has no runs.using: node<major>')
  assert.equal(buildOptions.target, `node${runtime}`, 'build.js target')

  let found = 0
  for (const file of readdirSync(new URL('../.github/workflows', import.meta.url))) {
    for (const [, version] of read(`.github/workflows/${file}`).matchAll(/^\s*node-version: *['"]?([^\s'"#]+)/gm)) {
      found++
      assert.equal(version.split('.')[0], runtime, `node-version in ${file}`)
    }
  }
  assert.ok(found > 0, 'no workflow sets node-version')
})
