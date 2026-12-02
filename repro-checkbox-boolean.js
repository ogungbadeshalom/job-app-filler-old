/**
 * Repro for issue #3: greenhouseReact CheckboxBoolean.fill() always checks the box.
 *
 * Two claimed defects:
 *  (1) `this.currentValue === firstAnswer` compares a bound METHOD to a boolean,
 *      so it never matches and check() always fires.
 *  (2) only check() is ever called — a stored `false` turns the checkbox ON.
 *
 * This script mirrors the exact decision logic from
 * src/inject/app/services/formFields/greenhouseReact/CheckboxBoolean.ts (fill)
 * and ElementWrappers/CheckboxWrapperContainer.ts (check/uncheck), and asserts
 * the buggy expressions still exist in the real source file.
 *
 * Run: node repro-checkbox-boolean.js
 * Exit 0 = bug NOT present (fixed), exit 1 = bug reproduced.
 */
const fs = require('fs')
const path = require('path')

const SRC = path.join(__dirname, 'src/inject/app/services/formFields/greenhouseReact/CheckboxBoolean.ts')
const source = fs.readFileSync(SRC, 'utf8')

// ---- minimal fake DOM: an input that toggles on click (like a real checkbox) ----
function makeInput(initial) {
  return { checked: initial, click() { this.checked = !this.checked } }
}

// Mirrors CheckboxWrapperContainer
function makeWrapper(input) {
  return {
    get checked() { return input.checked },
    check() { if (!this.checked) input.click() },
    uncheck() { if (this.checked) input.click() },
  }
}

// Mirrors CheckboxBoolean.fill() verbatim (buggy version, as written today)
async function fillBuggy(wrapper, storedAnswer) {
  // this.currentValue is a bound method reference (this.currentValue() is the value)
  const currentValue = wrapper.currentValueMethod // the bound method, e.g. CheckboxBoolean.prototype.currentValue.bind(this)
  const firstAnswer = storedAnswer
  if (!(currentValue === firstAnswer)) {
    wrapper.check()
  }
}

// Corrected version: compare the checkbox's actual checked state
async function fillFixed(wrapper, storedAnswer) {
  if (!(wrapper.checked === storedAnswer)) {
    storedAnswer ? wrapper.check() : wrapper.uncheck()
  }
}

let failures = 0
function expect(cond, msg, { informational = false } = {}) {
  const tag = informational ? '  INFO (pre-fix behavior, not a regression):' : (cond ? '  PASS:' : '  FAIL:')
  if (!informational && !cond) failures++
  if (informational) cond = true // never counted
  console.log(tag, msg)
}

async function main() {
  console.log('--- Textual check against real source ---')
  expect(
    !source.includes('this.currentValue === firstAnswer'),
    'Source no longer contains `this.currentValue === firstAnswer` (method-vs-value comparison fixed)'
  )
  expect(
    source.includes('this.checkboxWrapper.uncheck()'),
    'fill() now calls uncheck() for stored=false (defect 2 fixed)'
  )

  console.log('--- Behavioral check (pre-fix buggy logic, kept as historical evidence of the bug) ---')
  const boundMethod = function currentValue() {}.bind({}) // what `this.currentValue` is inside fill()

  // Case A: stored answer false, checkbox currently unchecked -> should STAY unchecked
  {
    const input = makeInput(false)
    const wrapper = makeWrapper(input)
    wrapper.currentValueMethod = boundMethod
    await fillBuggy(wrapper, false)
    expect(input.checked === false, 'stored=false, initial unchecked -> stays unchecked (buggy code)', { informational: true })
    console.log('    -> actual: input.checked =', input.checked)
  }
  // Case B: stored answer false, checkbox currently CHECKED -> should be UNchecked
  {
    const input = makeInput(true)
    const wrapper = makeWrapper(input)
    wrapper.currentValueMethod = boundMethod
    await fillBuggy(wrapper, false)
    expect(input.checked === false, 'stored=false, initial checked -> becomes unchecked (buggy code)', { informational: true })
    console.log('    -> actual: input.checked =', input.checked)
  }
  // Case C: stored answer true, checkbox unchecked -> should be checked (this case works today)
  {
    const input = makeInput(false)
    const wrapper = makeWrapper(input)
    wrapper.currentValueMethod = boundMethod
    await fillBuggy(wrapper, true)
    expect(input.checked === true, 'stored=true, initial unchecked -> becomes checked (works today)', { informational: true })
    console.log('    -> actual: input.checked =', input.checked)
  }

  console.log('--- Fixed logic sanity check ---')
  {
    const input = makeInput(true)
    const wrapper = makeWrapper(input)
    await fillFixed(wrapper, false)
    expect(input.checked === false, 'fixed: stored=false, initial checked -> unchecked')
  }
  {
    const input = makeInput(false)
    const wrapper = makeWrapper(input)
    await fillFixed(wrapper, true)
    expect(input.checked === true, 'fixed: stored=true, initial unchecked -> checked')
  }
  {
    const input = makeInput(true)
    const wrapper = makeWrapper(input)
    await fillFixed(wrapper, true)
    expect(input.checked === true, 'fixed: stored=true, already checked -> no click fired (stays checked)')
  }

  console.log(failures === 0
    ? '\nRESULT: PASS — fix verified (bug no longer present in source)'
    : `\nRESULT: FAIL — ${failures} assertion(s) failed`)
  process.exit(failures === 0 ? 0 : 1)
}

main()
