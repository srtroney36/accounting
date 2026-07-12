import type { Access, FieldAccess, PayloadRequest } from 'payload'

export type Role = 'admin' | 'partner' | 'staff'

/** Signed in at all. */
export const isLoggedIn: Access = ({ req: { user } }) => Boolean(user)

/**
 * `collection.access.admin` (who may open the panel) is narrower than `Access` —
 * it must return a boolean, never a `Where` query. Hence its own signature.
 */
export const canAccessAdminPanel = ({ req: { user } }: { req: PayloadRequest }): boolean =>
  Boolean(user)

export const isAdmin: Access = ({ req: { user } }) => user?.role === 'admin'

export const isAdminOrPartner: Access = ({ req: { user } }) =>
  user?.role === 'admin' || user?.role === 'partner'

/**
 * Field-level denial is silent: Payload strips the field from the write rather than
 * erroring, so a staff member PATCHing `role: 'admin'` gets a 200 and no promotion.
 */
export const isAdminFieldLevel: FieldAccess = ({ req: { user } }) => user?.role === 'admin'

export const isAdminOrPartnerFieldLevel: FieldAccess = ({ req: { user } }) =>
  user?.role === 'admin' || user?.role === 'partner'
