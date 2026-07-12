/**
 * Cash categories, classified.
 *
 * The single most important distinction in this system: **most cash movements are not
 * expenses.** Restocking ৳50,000 of inventory is a cash→asset swap — the money became
 * vases, it did not evaporate. It only hits profit later, as COGS, when the vase sells.
 * Same for fixed assets (capitalised) and partner capital (equity).
 *
 * Sum `direction = 'out'` naively and the dashboard will report a catastrophic loss
 * every time you restock. Hence this classifier, which every aggregate query uses.
 */

export const TRANSACTION_CATEGORIES = [
  // --- Equity: partner money in and out. Never profit or loss. ---
  'capital_contribution',
  'partner_drawing',

  // --- Assets: cash converted into something you still own. Not an expense. ---
  'inventory_purchase',
  // Tops up the PACKAGING POOL. Boxes, tape and bubble wrap are not stocked, counted or
  // SKU'd — you record one figure for what you spent, and it becomes packaging you hold.
  // Orders then draw their preset packaging cost out of that pool as they ship.
  //
  // This is why it is an ASSET and not an expense. The alternative — expensing it here AND
  // charging each order its preset — would spend the same money twice: once when the boxes
  // were bought, once when they were used. Cash would read too low and profit too thin, and
  // nothing about the numbers would look wrong.
  'packaging_purchase',
  'fixed_asset',

  // --- Receipts: cash from customers. NOT revenue (see below). ---
  'customer_payment',

  // --- Real P&L expenses: money that is simply gone. ---
  'courier_fee',
  'return_shipping',
  'other_expense',
  'refund',
] as const

export type TransactionCategory = (typeof TRANSACTION_CATEGORIES)[number]

export const EQUITY_CATEGORIES = ['capital_contribution', 'partner_drawing'] as const
export const ASSET_CATEGORIES = ['inventory_purchase', 'packaging_purchase', 'fixed_asset'] as const
export const RECEIPT_CATEGORIES = ['customer_payment'] as const
export const PNL_EXPENSE_CATEGORIES = [
  'courier_fee',
  'return_shipping',
  'other_expense',
  'refund',
] as const

/**
 * Revenue is deliberately absent from this list.
 *
 * `transactions` records cash that physically moved. Revenue is a *different event* —
 * it is recognised when an order is delivered, which may be weeks after the customer's
 * advance landed in your bkash. Writing revenue into the cash ledger would double-count
 * every taka: once when the cash arrived, once when the sale completed.
 *
 * So: revenue is DERIVED, never journaled —
 *     SUM(orders.total) WHERE deliveredAt BETWEEN ...
 */

export const CATEGORY_LABELS: Record<TransactionCategory, string> = {
  capital_contribution: 'Capital contribution (partner invests)',
  partner_drawing: 'Partner drawing (partner takes money out)',
  inventory_purchase: 'Inventory purchase (restock)',
  packaging_purchase: 'Packaging purchase (tops up the packaging pool)',
  fixed_asset: 'Fixed asset purchase',
  customer_payment: 'Customer payment (advance, COD, settlement)',
  courier_fee: 'Courier fee',
  return_shipping: 'Return shipping',
  other_expense: 'Other expense',
  refund: 'Refund to customer',
}

export const PAYMENT_METHODS = ['cash', 'bank', 'bkash', 'nagad', 'card', 'other'] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

/** Categories that require a partner to be named. */
export const PARTNER_REQUIRED_CATEGORIES: readonly string[] = EQUITY_CATEGORIES

/** Which direction each category is allowed to move. `null` = either. */
export const CATEGORY_DIRECTION: Record<TransactionCategory, 'in' | 'out' | null> = {
  capital_contribution: 'in',
  partner_drawing: 'out',
  inventory_purchase: 'out',
  packaging_purchase: 'out',
  fixed_asset: 'out',
  customer_payment: 'in',
  courier_fee: 'out',
  return_shipping: 'out',
  other_expense: 'out',
  refund: 'out',
}
