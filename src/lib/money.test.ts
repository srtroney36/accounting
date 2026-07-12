import assert from 'node:assert/strict'
import test from 'node:test'

import { formatBDT, majorToMinor, minorToMajor, toPaisa } from './money.ts'

test('majorToMinor: everyday amounts', () => {
  assert.equal(majorToMinor('1250.50'), 125050)
  assert.equal(majorToMinor('0'), 0)
  assert.equal(majorToMinor('0.01'), 1)
  assert.equal(majorToMinor('1'), 100)
  assert.equal(majorToMinor('1.5'), 150) // one decimal place = 50 paisa, not 5
  assert.equal(majorToMinor('1,250.50'), 125050) // thousands separators
  assert.equal(majorToMinor(' 42.00 '), 4200) // whitespace
  assert.equal(majorToMinor('-500.25'), -50025)
  assert.equal(majorToMinor('.5'), 50)
})

test('majorToMinor: the float traps a naive impl gets wrong', () => {
  // Math.round(1.005 * 100) === 100, because 1.005 is really 1.00499999999999989...
  assert.equal(majorToMinor('1.005'), null) // 3dp is not a valid paisa amount — reject it
  // Math.round(12.35 * 100) happens to work, but these are the ones that bite:
  assert.equal(majorToMinor('8.165'), null)
  assert.equal(majorToMinor('1.015'), null)
  // Amounts that DO round-trip must be exact, with no drift:
  for (const s of ['0.07', '0.29', '1.13', '8.16', '35.15', '1234567.89']) {
    const paisa = majorToMinor(s)!
    assert.equal(minorToMajor(paisa), Number(s).toFixed(2), `round-trip ${s}`)
  }
})

test('majorToMinor: rejects garbage', () => {
  for (const bad of ['', ' ', '-', '.', 'abc', '12abc', '1.2.3', '1e5', '--5', '1..2']) {
    assert.equal(majorToMinor(bad), null, `should reject ${JSON.stringify(bad)}`)
  }
})

test('summing a realistic order is exact', () => {
  const lines = ['1250.50', '899.99', '45.05']
  const delivery = '120.00'
  const paisaTotal =
    lines.reduce((sum, s) => sum + majorToMinor(s)!, 0) + majorToMinor(delivery)!

  assert.equal(paisaTotal, 231554)
  assert.equal(formatBDT(paisaTotal), '৳2,315.54')
})

test('a thousand small sums stay exact', () => {
  // 0.07 added 1000 times = 70.00 exactly in paisa; floats drift here.
  let paisa = 0
  let float = 0
  for (let i = 0; i < 1000; i++) {
    paisa += majorToMinor('0.07')!
    float += 0.07
  }
  assert.equal(paisa, 7000)
  assert.equal(formatBDT(paisa), '৳70.00')
  assert.notEqual(float, 70) // 70.00000000000005
})

test('minorToMajor', () => {
  assert.equal(minorToMajor(125050), '1250.50')
  assert.equal(minorToMajor(0), '0.00')
  assert.equal(minorToMajor(5), '0.05')
  assert.equal(minorToMajor(100), '1.00')
  assert.equal(minorToMajor(-50025), '-500.25')
})

test('formatBDT', () => {
  assert.equal(formatBDT(125050), '৳1,250.50')
  assert.equal(formatBDT(0), '৳0.00')
  assert.equal(formatBDT(5), '৳0.05')
  assert.equal(formatBDT(100000000), '৳1,000,000.00')
  assert.equal(formatBDT(-50025), '-৳500.25')
  assert.equal(formatBDT(null), '—')
  assert.equal(formatBDT(undefined), '—')
  assert.equal(formatBDT(NaN), '—')
})

test('toPaisa coerces Postgres numeric strings', () => {
  // SUM() over a numeric column arrives from pg as a string — this is the #1
  // silent-corruption source in dashboard aggregates ('100' + '50' === '10050').
  assert.equal(toPaisa('125050'), 125050)
  assert.equal(toPaisa(125050), 125050)
  assert.equal(toPaisa(null), 0)
  assert.equal(toPaisa(undefined), 0)
  assert.equal(toPaisa('not a number'), 0)
})
