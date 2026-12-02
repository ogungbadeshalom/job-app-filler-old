/**
 * Repro for issue #2: getRegisterInput crashes on a manifest-matched host
 * with no registrar (e.g. company.greenhouse.io — matched by manifest
 * content_scripts `https://*.greenhouse.io/*` but absent from
 * inputRegistrars in src/inject/inject.tsx).
 *
 * Extracts the REAL getRegisterInput function body from src/inject/inject.tsx
 * (no copy-paste drift) and runs it against manifest-matched hosts.
 */
const fs = require('fs')
const path = require('path')
const assert = require('assert')

const src = fs.readFileSync(
  path.join(__dirname, 'src', 'inject', 'inject.tsx'),
  'utf8'
)
const m = src.match(
  /const getRegisterInput = \(domain: string\): InputSetup => \{[\s\S]*?\n\}/
)
assert(m, 'getRegisterInput not found in src/inject/inject.tsx')
// Strip TS type annotation so node can run the real body.
const fnSource = m[0]
  .replaceAll(': InputSetup', '')
  .replace('(domain: string)', '(domain)')

// Hosts the manifest injects on (content_scripts matches), registrar coverage
// taken from inputRegistrars in inject.tsx.
const registrarSuffixes = [
  'myworkdayjobs.com',
  'myworkdaysite.com',
  'job-boards.greenhouse.io',
  'boards.greenhouse.io',
  'boards.eu.greenhouse.io',
  'ashbyhq.com',
]

const hosts = [
  ['boards.greenhouse.io', true],
  ['job-boards.greenhouse.io', true],
  ['boards.eu.greenhouse.io', true],
  ['acme.wd5.myworkdayjobs.com', true],
  ['jobs.ashbyhq.com', true],
  // Manifest-matched (https://*.greenhouse.io/*) but NO registrar:
  ['company.greenhouse.io', false],
  ['pages.greenhouse.io', false],
  // Manifest-matched (https://*.myworkdaysite.com/*) prefix variant:
  ['tenant.myworkdaysite.com', true],
  ['candidate.myworkdaysite.com', true],
]

let failed = 0
for (const [host, shouldHaveRegistrar] of hosts) {
  const covered = registrarSuffixes.some((s) => host.endsWith(s))
  assert.strictEqual(
    covered,
    shouldHaveRegistrar,
    `test data wrong for ${host}`
  )
  let result
  try {
    result = new Function(
      'inputRegistrars',
      'noopRegistrar',
      `"use strict";\n${fnSource};\nreturn getRegisterInput;`
    )(registrarSuffixes.map((s) => [s, () => {}]), async () => {})(host)
  } catch (err) {
    if (shouldHaveRegistrar) {
      console.log(`FAIL  ${host}: threw but a registrar exists: ${err}`)
      failed++
    } else {
      console.log(
        `BUG REPRODUCED  ${host}: getRegisterInput threw — ${err.message}`
      )
      failed++
    }
    continue
  }
  if (!shouldHaveRegistrar) {
    console.log(`PASS (after fix expected)  ${host}: returned ${typeof result}`)
  } else if (typeof result !== 'function') {
    console.log(`FAIL  ${host}: expected a registrar function`)
    failed++
  } else {
    console.log(`PASS  ${host}: registrar found`)
  }
}

console.log(failed === 0 ? '\nALL PASS — bug not reproduced' : `\n${failed} case(s) failed`)
process.exit(failed === 0 ? 0 : 1)
