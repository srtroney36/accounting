export const ORDER_STATUSES = [
  'preorder',
  'pending',
  'confirmed',
  'packed',
  'shipped',
  'delivered',
  'returned',
  'cancelled',
] as const

export type OrderStatus = (typeof ORDER_STATUSES)[number]

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  preorder: 'Pre-order (advance taken, not in stock yet)',
  pending: 'Pending',
  confirmed: 'Confirmed (stock reserved)',
  packed: 'Packed',
  shipped: 'Shipped',
  delivered: 'Delivered (revenue counts)',
  returned: 'Returned / RTO',
  cancelled: 'Cancelled',
}

/**
 * Stock leaves the building at `confirmed` — the moment you physically pull the item and
 * pack it. Not at order creation (you'd be reserving stock for orders that evaporate),
 * and not at delivery (you'd oversell items already on a courier van).
 *
 * `preorder` is deliberately absent: a pre-order takes an advance for something you do
 * not have yet. No stock check, no stock movement. When the restock lands you move it to
 * `confirmed` and the units leave then.
 */
export const STOCK_OUT_STATUSES: readonly OrderStatus[] = [
  'confirmed',
  'packed',
  'shipped',
  'delivered',
]

/**
 * Packaging is consumed the moment the parcel is made up — and it is NEVER credited back.
 *
 * A box that shipped and came back as an RTO is not a box any more. It was taped, labelled,
 * bounced around a courier van and opened. The goods inside return to the shelf; the packaging
 * is spent, exactly like the courier fee. So `returned` is in this list while it is deliberately
 * absent from STOCK_OUT_STATUSES: the vases came back, the box did not.
 *
 * Reverting an order to `pending` (or cancelling it) drops out of this list, which puts the
 * packaging cost back in the pool — symmetric with the stock going back on the shelf.
 */
export const PACKAGING_CONSUMED_STATUSES: readonly OrderStatus[] = [
  ...STOCK_OUT_STATUSES,
  'returned',
]

/** Goods that have left the shelf but are not yet the customer's. Still ours, still an asset. */
export const IN_TRANSIT_STATUSES: readonly OrderStatus[] = ['confirmed', 'packed', 'shipped']

/** Revenue is recognised here, and only here. */
export const REVENUE_STATUS: OrderStatus = 'delivered'

/** Once here, the line items are frozen. Revert to `pending` to change them. */
export const LOCKED_STATUSES: readonly OrderStatus[] = [
  'confirmed',
  'packed',
  'shipped',
  'delivered',
  'returned',
]

/** The courier has been paid by this point — that fee is spent whatever happens next. */
export const COURIER_PAID_STATUSES: readonly OrderStatus[] = ['shipped', 'delivered', 'returned']

/**
 * Which moves are legal. Guarding this stops the impossible states that make the books
 * lie — e.g. jumping straight from `pending` to `delivered`, which would recognise
 * revenue for stock that never left.
 */
export const LEGAL_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  preorder: ['pending', 'confirmed', 'cancelled'],
  pending: ['preorder', 'confirmed', 'cancelled'],
  // Reverting to `pending` is the supported way to edit a confirmed order's items:
  // it puts the stock back first, so nothing is ever edited underneath a live reservation.
  confirmed: ['pending', 'packed', 'shipped', 'cancelled'],
  packed: ['confirmed', 'shipped', 'cancelled'],
  shipped: ['packed', 'delivered', 'returned'],
  delivered: ['returned'],
  returned: [],
  cancelled: [],
}

export const canTransition = (from: OrderStatus, to: OrderStatus): boolean =>
  from === to || (LEGAL_TRANSITIONS[from]?.includes(to) ?? false)

export const ORDER_CHANNELS = [
  'facebook',
  'instagram',
  'whatsapp',
  'website',
  'marketplace',
  'walk_in',
  'other',
] as const

export const COURIERS = ['pathao', 'steadfast', 'redx', 'sundarban', 'other'] as const

export const PAYMENT_TYPES = [
  'advance',
  'shipping_advance',
  'cod_collection',
  'settlement',
  'refund',
] as const

export const PAYMENT_TYPE_LABELS: Record<(typeof PAYMENT_TYPES)[number], string> = {
  advance: 'Advance on the order',
  shipping_advance: 'Advance on the shipping fee',
  cod_collection: 'COD collected from customer',
  settlement: 'Courier settled with us',
  refund: 'Refund paid back to customer',
}
