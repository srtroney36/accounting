import assert from 'node:assert/strict'
import test from 'node:test'

import { effectiveUnitCost, estimatedMargin, estimatedMarginPct } from './margin.ts'

// A vase: sells for ৳500, expected to cost ৳300, ৳20 of packaging, ৳30 of transport.
const vase = {
  salePrice: 50000,
  costPrice: 30000,
  packagingCost: 2000,
  estTransportCost: 3000,
}

test('effectiveUnitCost: what stock ACTUALLY cost beats what you expected it to cost', () => {
  // No stock yet — the typed expectation is all there is.
  assert.equal(effectiveUnitCost({ ...vase, avgCost: 0 }), 30000)

  // Stock on hand — the real FIFO cost wins, even when it is worse news than the estimate.
  assert.equal(effectiveUnitCost({ ...vase, avgCost: 31200 }), 31200)
  assert.equal(effectiveUnitCost({ ...vase, avgCost: 28000 }), 28000)
})

test('estimatedMargin: sale price less the unit, its box and its trip', () => {
  assert.equal(estimatedMargin({ ...vase, avgCost: 0 }), 50000 - 30000 - 2000 - 3000)
  assert.equal(estimatedMarginPct({ ...vase, avgCost: 0 }), 30)
})

test('estimatedMargin: the real cost of stock moves the margin', () => {
  // Restocked dearer than expected — the margin must tell you so.
  assert.equal(estimatedMargin({ ...vase, avgCost: 35000 }), 50000 - 35000 - 2000 - 3000)
  assert.equal(estimatedMarginPct({ ...vase, avgCost: 35000 }), 20)
})

test('estimatedMargin: goes negative when you are selling at a loss, and says so', () => {
  const loss = estimatedMargin({ ...vase, avgCost: 48000 })
  assert.equal(loss, 50000 - 48000 - 2000 - 3000)
  assert.ok(loss < 0, 'a ৳500 vase that costs ৳480 + ৳50 to send loses money')
  assert.equal(estimatedMarginPct({ ...vase, avgCost: 48000 }), -6)
})

test('estimatedMargin: packaging is counted ONCE', () => {
  // The trap this whole design exists to avoid. The order charges packaging from the
  // snapshotted preset; this planning figure charges it too. They are separate numbers for
  // separate questions — but if anything ever fed one into the other, the same box would be
  // paid for twice. A ৳20 box must move the margin by exactly ৳20, no more.
  const without = estimatedMargin({ ...vase, avgCost: 30000, packagingCost: 0 })
  const with20 = estimatedMargin({ ...vase, avgCost: 30000, packagingCost: 2000 })
  assert.equal(without - with20, 2000)
})

test('estimatedMargin: an unpriced product is not infinitely profitable', () => {
  assert.equal(estimatedMarginPct({ salePrice: 0, costPrice: 30000 }), 0)
  assert.equal(estimatedMarginPct({}), 0)
})

test('estimatedMargin: missing and junk figures count as zero, never as NaN', () => {
  // A NaN margin renders as an empty box in the admin and silently poisons any comparison
  // it touches — every `margin > 0` test quietly answers false.
  assert.equal(estimatedMargin({ salePrice: 50000 }), 50000)
  assert.equal(estimatedMargin({ salePrice: 50000, avgCost: null, packagingCost: undefined }), 50000)
  assert.ok(Number.isFinite(estimatedMargin({ salePrice: NaN as unknown as number })))
})

test('estimatedMargin: fractional FIFO costs survive', () => {
  // Freight is spread across a restock by value and deliberately not rounded.
  assert.equal(estimatedMargin({ salePrice: 50000, avgCost: 30012.5, packagingCost: 2000 }), 17987.5)
})
