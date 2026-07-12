/**
 * FIFO cost layers.
 *
 * Stock is not a pile of interchangeable units with one blended price — it is a QUEUE of
 * batches, each remembering what it cost. Buy 10 vases at ৳100 and later 10 more at ৳120,
 * and you are holding two layers. Sell 12 and the first ten out of the door are the ৳100
 * ones, because those are the ones you bought first:
 *
 *     COGS = 10 x ৳100  +  2 x ৳120  =  ৳1,240      (a blended ৳103.33 a unit)
 *     left = 8 x ৳120
 *
 * A weighted average would have called that same sale 12 x ৳110 = ৳1,320 and left ৳880 on
 * the shelf. Neither is "wrong", but they are different numbers, and the business has to
 * pick one and stay with it. This is FIFO.
 *
 * Everything here is PURE — no database, no Payload. Layers are rebuilt by replaying the
 * stock-movement ledger (see recomputeProduct), which is what makes the whole engine
 * idempotent and self-healing: the ledger is the truth and these functions are just a
 * reading of it.
 */

export type Layer = {
  qty: number
  /** Landed cost of one unit in this batch, in paisa. Fractional — see `money.ts`. */
  unitCost: number
}

/** One row of the stock ledger. `quantity` is SIGNED: negative for anything leaving. */
export type Movement = {
  type: string
  quantity: number
  unitCost?: number | null
}

export type Consumption = {
  /** Total cost of the units taken, in paisa. */
  cost: number
  /** Blended cost per unit — `cost / want`. What gets snapshotted onto an order line. */
  unitCost: number
  /** Units we could not cover. Non-zero only if the ledger was oversold. */
  shortfall: number
}

/**
 * Take `want` units off the FRONT of the queue, oldest batch first.
 *
 * MUTATES `layers` — it is the queue, and consuming from it is the point. Callers that
 * need to keep the original (the order hook, costing a sale that has not happened yet)
 * pass a copy.
 */
export const consumeLayers = (layers: Layer[], want: number): Consumption => {
  if (!Number.isFinite(want) || want <= 0) return { cost: 0, shortfall: 0, unitCost: 0 }

  let remaining = want
  let cost = 0
  let lastUnitCost = 0

  while (remaining > 0 && layers.length > 0) {
    const layer = layers[0]!
    const take = Math.min(layer.qty, remaining)

    cost += take * layer.unitCost
    lastUnitCost = layer.unitCost
    layer.qty -= take
    remaining -= take

    if (layer.qty <= 0) layers.shift()
  }

  // The queue ran dry. Only reachable by overselling, which the CHECK constraint on
  // products.current_stock rejects outright — so this is belt and braces. Value the
  // shortfall at the last cost we saw rather than at zero: zero would book the missing
  // units as FREE goods, which does not look like an error, it looks like a great margin.
  if (remaining > 0) cost += remaining * lastUnitCost

  return { cost, shortfall: remaining, unitCost: cost / want }
}

/**
 * Rebuild the queue by replaying every movement for one product, in ledger order.
 *
 * Replaying rather than incrementally patching is what makes edits and deletes correct for
 * free: you cannot un-consume a FIFO layer incrementally (the queue is lossy — a layer
 * that got emptied is simply gone, and nothing in the remaining state says what it held).
 * Replaying sidesteps the problem entirely.
 */
export const replayLayers = (movements: Movement[]): { layers: Layer[]; stock: number } => {
  const layers: Layer[] = []
  let stock = 0

  for (const movement of movements) {
    const qty = Number(movement.quantity)
    if (!Number.isFinite(qty) || qty === 0) continue

    if (qty > 0) {
      const stated = Number(movement.unitCost ?? 0)

      // A purchase and a return both state outright what their units cost. A bare manual
      // adjustment (opening stock, a recount that found extras) often does not — value
      // those at the cost of the stock already on hand rather than at zero. Zero would
      // put free goods into the queue and quietly inflate the margin on whatever sale
      // eventually consumed them.
      const unitCost =
        stated > 0 ? stated : movement.type === 'adjustment' ? (layers[0]?.unitCost ?? 0) : 0

      // Returned goods go back where they came from: the FRONT of the queue. They were the
      // oldest units on hand when they left, so they are the oldest again now they are
      // back — and it means a sale followed by its own return restores the queue exactly
      // as it was, which is the property that makes returns net to zero.
      if (movement.type === 'return_in') layers.unshift({ qty, unitCost })
      else layers.push({ qty, unitCost })
    } else {
      consumeLayers(layers, -qty)
    }

    stock += qty
  }

  return { layers, stock }
}

/** What the stock on hand is worth, in paisa. This is the inventory line on the books. */
export const layersValue = (layers: Layer[]): number =>
  layers.reduce((sum, layer) => sum + layer.qty * layer.unitCost, 0)

/** A deep copy — so a caller can cost a hypothetical sale without consuming the real queue. */
export const cloneLayers = (layers: Layer[]): Layer[] => layers.map((l) => ({ ...l }))
