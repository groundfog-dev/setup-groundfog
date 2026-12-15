import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #1: dist/ ships the production dependencies, so each needs a licence the
// emulator's ADR 0090 admits. npm records every package's licence in
// package-lock.json, so the check needs neither a scanner nor the network.

const policy = 'https://github.com/groundfog-dev/groundfog/blob/main/docs/adr/0090-which-scans-fail-ci-and-which-only-report.md'

// Admit another licence by amending ADR 0090, then adding it here.
const allowed = new Set([
  'Apache-2.0',
  'MIT', 'MIT-0',
  'ISC', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD',
  'MPL-2.0',
  'BlueOak-1.0.0',
])

// Whether an SPDX expression is allowed: an OR needs one allowed side, an
// AND all. AND binds tighter. Anything else, WITH included, is not allowed.
function licenceAllowed(expr) {
  if (typeof expr !== 'string') return false
  const toks = expr.match(/[()]|[^\s()]+/g) ?? []
  let pos = 0
  let valid = true
  const or = () => {
    let ok = and()
    while (toks[pos] === 'OR') {
      pos++
      ok = and() || ok
    }
    return ok
  }
  const and = () => {
    let ok = term()
    while (toks[pos] === 'AND') {
      pos++
      ok = term() && ok
    }
    return ok
  }
  const term = () => {
    const tok = toks[pos++]
    if (tok === '(') {
      const ok = or()
      if (toks[pos++] !== ')') valid = false
      return ok
    }
    if (tok === undefined || [')', 'AND', 'OR', 'WITH'].includes(tok)) valid = false
    return allowed.has(tok)
  }
  const ok = or()
  return ok && valid && pos === toks.length
}

// The production packages of a lockfile whose licence is not allowed. The
// root package is ours, and a link's target has an entry of its own.
function disallowed(packages) {
  return Object.entries(packages)
    .filter(([path, p]) => path !== '' && !p.dev && !p.link && !licenceAllowed(p.license))
    .map(([path, p]) => `${path}@${p.version}: ${p.license ?? 'no licence'}`)
}

test('licence expressions', () => {
  for (const expr of [
    'MIT',
    '0BSD',
    '(Apache-2.0 AND BSD-3-Clause)',
    'GPL-3.0-only OR MIT',
    'MIT OR GPL-3.0-only AND ISC',
    '(MIT OR GPL-3.0-only) AND ISC',
  ]) assert.equal(licenceAllowed(expr), true, expr)
  for (const expr of [
    undefined,
    '',
    'UNLICENSED',
    'SEE LICENSE IN LICENSE.md',
    'GPL-3.0-only',
    'MIT AND GPL-3.0-only',
    '(MIT OR ISC) AND GPL-3.0-only',
    'Apache-2.0 WITH LLVM-exception',
    'MIT ISC',
    'MIT OR',
    'MIT OR )',
    '(MIT',
    'MIT)',
  ]) assert.equal(licenceAllowed(expr), false, String(expr))
})

test('only production packages are checked', () => {
  assert.deepEqual(disallowed({
    '': { license: 'GPL-3.0-only' },
    'node_modules/ok': { version: '1.0.0', license: 'MIT' },
    'node_modules/tool': { version: '1.0.0', license: 'GPL-3.0-only', dev: true },
    'node_modules/stub': { resolved: 'stubs/stub', link: true },
    'stubs/stub': { version: '1.0.0' },
    'node_modules/a/node_modules/b': { version: '2.0.0', license: 'GPL-3.0-only' },
  }), ['stubs/stub@1.0.0: no licence', 'node_modules/a/node_modules/b@2.0.0: GPL-3.0-only'])
})

test('production dependencies have an allowed licence', () => {
  const { packages } = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url)))
  assert.ok(Object.keys(packages).length > 1, 'package-lock.json lists no packages')
  const bad = disallowed(packages)
  assert.equal(bad.length, 0, `licences not allowed:\n  ${bad.join('\n  ')}\nDrop the dependency, stub it as stubs/unzip-stream does, or amend ADR 0090: ${policy}`)
})
