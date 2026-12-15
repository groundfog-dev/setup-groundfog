import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { build } from 'esbuild'

import { buildOptions } from '../build.js'

// #1202, ADR 0090: unzip-stream is stubbed, which holds only while the
// action never runs @actions/artifact's download path.

const { metafile } = await build({ ...buildOptions, logLevel: 'silent' })

test('bundles ship none of the real unzip-stream or its dependencies', () => {
  for (const [out, { inputs }] of Object.entries(metafile.outputs)) {
    const shipped = Object.keys(inputs).filter(p => /node_modules\/(unzip-stream|binary|buffers|chainsaw|traverse)\//.test(p))
    assert.deepEqual(shipped, [], `${out} bundles them`)
  }
})

test('only @actions/artifact downloads import unzip-stream', () => {
  const importers = Object.entries(metafile.inputs)
    .filter(([, { imports }]) => imports.some(i => i.original === 'unzip-stream'))
    .map(([p]) => p)
  assert.ok(importers.length > 0, 'nothing imports unzip-stream; drop the stub and this test')
  for (const p of importers) {
    assert.match(p, /node_modules\/@actions\/artifact\/lib\/internal\/download\//, `${p} imports unzip-stream`)
  }
})

// licences.test.js skips devDependencies, which holds only while none ships.
test('bundles ship no devDependencies', () => {
  const { packages } = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url)))
  const bundled = new Set(Object.keys(metafile.inputs)
    .map(p => p.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0])
    .filter(Boolean))
  assert.ok(bundled.size > 0, 'no bundled packages found')
  for (const p of bundled) {
    assert.ok(packages[p], `${p} is not in package-lock.json`)
    assert.ok(!packages[p].dev, `${p} is a devDependency`)
  }
})
