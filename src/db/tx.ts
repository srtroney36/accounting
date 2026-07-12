import type { PayloadRequest } from 'payload'

/**
 * Returns the Drizzle client bound to the request's *current transaction*.
 *
 * Payload runs collection hooks inside a DB transaction and commits after they finish.
 * `payload.db.drizzle` is the root, NON-transactional client — raw SQL issued through it
 * from inside a hook lands outside that transaction and will NOT roll back if the
 * operation later throws. That silently corrupts the ledgers: the order write reverts
 * but its stock movement stays.
 *
 * The adapter parks the transaction-scoped client on `adapter.sessions[transactionID].db`.
 * Payload has an internal helper for this but does not export it, so we reimplement it.
 *
 * RULE: every raw SQL statement inside a hook goes through getDb(req).
 * The mirror rule for the Local API: every payload.create/update/delete inside a hook
 * must be passed `req`, so it joins the same transaction. The ESLint rule in
 * eslint.config.js enforces that one.
 */
export const getDb = async (req: PayloadRequest) => {
  const adapter = req.payload.db as unknown as {
    drizzle: unknown
    sessions?: Record<string, { db: unknown }>
  }

  if (!req.transactionID) return adapter.drizzle

  const id = await req.transactionID
  return adapter.sessions?.[String(id)]?.db ?? adapter.drizzle
}
