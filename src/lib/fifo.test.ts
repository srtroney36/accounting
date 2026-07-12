import assert from 'node:assert/strict'
import test from 'node:test'

import { cloneLayers, consumeLayers, layersValue, replayLayers, type Movement } from './fifo.ts'

/** A purchase lands `qty` units at `unitCost` paisa each. */
const buy = (quantity: number, unitCost: number): Movement => ({
  quantity,
  type: 'purchase',
  unitCost,
})
const sell = (quantity: number): Movement => ({ quantity: -quantity, type: 'sale' })
const returnIn = (quantity: number, unitCost: number): Movement => ({
  quantity,
  type: 'return_in',
  unitCost,
})

test('consumeLayers: takes the oldest batch first', () => {
  const layers = [
    { qty: 10, unitCost: 100 },
    { qty: 10, unitCost: 120 },
  ]
  const { cost, shortfall, unitCost } = consumeLayers(layers, 12)

  // 10 @ 100 + 2 @ 120 — NOT 12 @ 110, which is what a weighted average would say.
  assert.equal(cost, 1240)
  assert.equal(shortfall, 0)
  assert.equal(unitCost, 1240 / 12) // blended: 103.33...
  assert.deepEqual(layers, [{ qty: 8, unitCost: 120 }])
})

test('consumeLayers: a sale inside one batch does not touch the next', () => {
  const layers = [
    { qty: 10, unitCost: 100 },
    { qty: 10, unitCost: 120 },
  ]
  assert.equal(consumeLayers(layers, 4).cost, 400)
  assert.deepEqual(layers, [
    { qty: 6, unitCost: 100 },
    { qty: 10, unitCost: 120 },
  ])
})

test('consumeLayers: draining a batch exactly removes it', () => {
  const layers = [
    { qty: 10, unitCost: 100 },
    { qty: 5, unitCost: 120 },
  ]
  consumeLayers(layers, 10)
  assert.deepEqual(layers, [{ qty: 5, unitCost: 120 }])
})

test('consumeLayers: nothing to do', () => {
  const layers = [{ qty: 10, unitCost: 100 }]
  assert.deepEqual(consumeLayers(layers, 0), { cost: 0, shortfall: 0, unitCost: 0 })
  assert.deepEqual(consumeLayers(layers, -5), { cost: 0, shortfall: 0, unitCost: 0 })
  assert.deepEqual(layers, [{ qty: 10, unitCost: 100 }], 'queue untouched')
})

test('consumeLayers: overselling reports a shortfall and does NOT price it at zero', () => {
  // The CHECK constraint on current_stock makes this unreachable in practice. If it ever
  // did happen, the missing units must not come out free — that reads as a great margin
  // rather than as the error it is.
  const layers = [{ qty: 2, unitCost: 100 }]
  const { cost, shortfall, unitCost } = consumeLayers(layers, 5)

  assert.equal(shortfall, 3)
  assert.equal(cost, 500) // 2 @ 100 + 3 more valued at the last cost seen (100)
  assert.equal(unitCost, 100)
  assert.deepEqual(layers, [])
})

test('consumeLayers: an empty queue costs nothing but says so', () => {
  const { cost, shortfall } = consumeLayers([], 5)
  assert.equal(cost, 0)
  assert.equal(shortfall, 5)
})

test('replayLayers: purchases queue up in order', () => {
  const { layers, stock } = replayLayers([buy(10, 100), buy(10, 120)])
  assert.equal(stock, 20)
  assert.deepEqual(layers, [
    { qty: 10, unitCost: 100 },
    { qty: 10, unitCost: 120 },
  ])
  assert.equal(layersValue(layers), 2200)
})

test('replayLayers: the worked example — buy, buy, sell across the boundary', () => {
  const { layers, stock } = replayLayers([buy(10, 100), buy(10, 120), sell(12)])

  assert.equal(stock, 8)
  assert.deepEqual(layers, [{ qty: 8, unitCost: 120 }])
  assert.equal(layersValue(layers), 960)

  // A weighted average would have left 8 x 110 = 880 on the shelf. FIFO leaves 960.
  assert.notEqual(layersValue(layers), 880)
})

test('replayLayers: a return puts the units back at the FRONT, restoring the queue exactly', () => {
  const sold = replayLayers([buy(10, 100), buy(10, 120), sell(10)])
  assert.deepEqual(sold.layers, [{ qty: 10, unitCost: 120 }])

  // The order is reverted / the customer sends it all back. syncOrderStock writes the
  // return at the ORIGINAL snapshot cost (100), not at today's cost.
  const back = replayLayers([buy(10, 100), buy(10, 120), sell(10), returnIn(10, 100)])

  assert.equal(back.stock, 20)
  assert.deepEqual(
    back.layers,
    [
      { qty: 10, unitCost: 100 },
      { qty: 10, unitCost: 120 },
    ],
    'the queue is exactly as it was before the sale',
  )
  assert.equal(layersValue(back.layers), 2200)
})

test('replayLayers: sale then return nets COGS to zero', () => {
  // The property that makes returns safe. Sell 12 (blended 103.33), send all 12 back at
  // that same snapshot cost, and the business is exactly where it started.
  const before = replayLayers([buy(10, 100), buy(10, 120)])
  const sale = consumeLayers(cloneLayers(before.layers), 12)

  const after = replayLayers([buy(10, 100), buy(10, 120), sell(12), returnIn(12, sale.unitCost)])

  assert.equal(after.stock, 20)
  assert.equal(Math.round(layersValue(after.layers)), 2200, 'inventory value restored')
  assert.equal(sale.cost - 12 * sale.unitCost, 0, 'COGS in = COGS out')
})

test('replayLayers: a partial return only puts back what came back', () => {
  // Sold 5 of the ৳100 batch, customer keeps 3 and returns 2.
  const { layers, stock } = replayLayers([buy(10, 100), sell(5), returnIn(2, 100)])

  assert.equal(stock, 7)
  assert.equal(layersValue(layers), 700)

  // The returned units come back as their own batch rather than merging into the one they
  // left — same cost, so it makes no difference to value or to what the next sale costs.
  // Fragments at an equal cost consume exactly as a single batch would.
  assert.deepEqual(layers, [
    { qty: 2, unitCost: 100 },
    { qty: 5, unitCost: 100 },
  ])
  assert.equal(consumeLayers(cloneLayers(layers), 7).cost, 700)
})

test('replayLayers: damage burns the oldest units, like a sale', () => {
  const { layers, stock } = replayLayers([
    buy(5, 100),
    buy(5, 200),
    { quantity: -6, type: 'damage' },
  ])
  assert.equal(stock, 4)
  assert.deepEqual(layers, [{ qty: 4, unitCost: 200 }], 'the ৳100 batch broke first')
})

test('replayLayers: a costed adjustment is opening stock', () => {
  const { layers, stock } = replayLayers([
    { quantity: 20, type: 'adjustment', unitCost: 90 },
    buy(10, 120),
  ])
  assert.equal(stock, 30)
  assert.equal(layersValue(layers), 20 * 90 + 10 * 120)
})

test('replayLayers: an UNCOSTED adjustment inherits the prevailing cost, not zero', () => {
  // A recount that finds 5 extra vases did not find FREE vases. Valuing them at 0 would
  // book them as pure profit the moment they sold.
  const { layers } = replayLayers([buy(10, 100), { quantity: 5, type: 'adjustment' }])

  assert.deepEqual(layers, [
    { qty: 10, unitCost: 100 },
    { qty: 5, unitCost: 100 },
  ])
  assert.equal(layersValue(layers), 1500)
})

test('replayLayers: an uncosted adjustment with nothing on hand is genuinely worth zero', () => {
  const { layers } = replayLayers([{ quantity: 5, type: 'adjustment' }])
  assert.deepEqual(layers, [{ qty: 5, unitCost: 0 }])
})

test('replayLayers: a purchase at zero really is free — no cost is invented for it', () => {
  const { layers } = replayLayers([buy(10, 100), buy(5, 0)])
  assert.deepEqual(layers, [
    { qty: 10, unitCost: 100 },
    { qty: 5, unitCost: 0 },
  ])
})

test('replayLayers: fractional landed costs survive the round trip', () => {
  // Freight is spread by value and deliberately NOT rounded — see computeLandedCosts.
  const { layers } = replayLayers([buy(3, 100.25), buy(1, 101.5)])
  assert.equal(layersValue(layers), 3 * 100.25 + 101.5)

  const { cost, unitCost } = consumeLayers(cloneLayers(layers), 4)
  assert.equal(cost, 402.25)
  assert.equal(unitCost, 402.25 / 4)
})

test('replayLayers: stock can be replayed to zero and refilled', () => {
  const { layers, stock } = replayLayers([buy(5, 100), sell(5), buy(5, 200)])
  assert.equal(stock, 5)
  assert.deepEqual(layers, [{ qty: 5, unitCost: 200 }], 'the old batch is gone, not lingering')
})

test('replayLayers: is idempotent — replaying the same ledger twice gives the same answer', () => {
  const ledger: Movement[] = [buy(10, 100), buy(10, 120), sell(12), returnIn(2, 103.33), buy(5, 90)]
  assert.deepEqual(replayLayers(ledger), replayLayers(ledger))
})

test('replayLayers: zero-quantity rows are ignored, not counted as batches', () => {
  const { layers, stock } = replayLayers([buy(10, 100), buy(0, 999)])
  assert.equal(stock, 10)
  assert.deepEqual(layers, [{ qty: 10, unitCost: 100 }])
})

test('cloneLayers: costing a hypothetical sale leaves the real queue alone', () => {
  const layers = [{ qty: 10, unitCost: 100 }]
  consumeLayers(cloneLayers(layers), 10)
  assert.deepEqual(layers, [{ qty: 10, unitCost: 100 }])
})
