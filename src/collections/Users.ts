import type { CollectionConfig } from 'payload'

import { canAccessAdminPanel, isAdmin, isAdminFieldLevel, isLoggedIn } from '@/access'

export const Users: CollectionConfig = {
  slug: 'users',
  auth: {
    tokenExpiration: 60 * 60 * 8, // 8h working day
    maxLoginAttempts: 5,
    lockTime: 10 * 60 * 1000, // 10 min
  },
  admin: {
    group: 'Settings',
    useAsTitle: 'name',
    defaultColumns: ['name', 'email', 'role'],
  },
  access: {
    /**
     * Self-signup is CLOSED. Payload's `first-register` operation runs with
     * `overrideAccess: true` and throws Forbidden once any user exists, so the very
     * first user can still be created through /admin/create-first-user — and only once.
     * After that, new users are created from inside the panel by an admin.
     */
    create: isAdmin,
    read: isLoggedIn,
    update: ({ req: { user }, id }) => user?.role === 'admin' || user?.id === id,
    delete: isAdmin,
    unlock: isAdmin,
    admin: canAccessAdminPanel, // all three roles may enter the panel
  },
  hooks: {
    beforeChange: [
      async ({ req, operation, data }) => {
        // The create-first-user form only collects email/password/name, and runs with
        // access overridden — so seed the very first account as an admin. Everyone
        // after them defaults to `staff` until an admin promotes them.
        if (operation === 'create') {
          const { totalDocs } = await req.payload.count({ collection: 'users', req })
          if (totalDocs === 0) data.role = 'admin'
        }
        return data
      },
    ],
  },
  fields: [
    {
      name: 'name',
      type: 'text',
      required: true,
    },
    {
      name: 'role',
      type: 'select',
      required: true,
      defaultValue: 'staff',
      saveToJWT: true, // role rides on the token; no extra query per access check
      options: [
        { label: 'Admin', value: 'admin' },
        { label: 'Partner', value: 'partner' },
        { label: 'Staff', value: 'staff' },
      ],
      access: {
        create: isAdminFieldLevel,
        update: isAdminFieldLevel,
      },
      admin: {
        // Hidden on the create-first-user screen (no `user` yet). That form runs with
        // access control overridden, so a visible Role picker would be a lie: the
        // beforeChange hook forces the first account to admin regardless of what's chosen.
        condition: (_data, _siblingData, { user }) => Boolean(user),
        description: 'Admins manage users and settings. Partners see all financials. Staff enter orders.',
      },
    },
    {
      name: 'partner',
      type: 'relationship',
      relationTo: 'partners',
      access: {
        create: isAdminFieldLevel,
        update: isAdminFieldLevel,
      },
      admin: {
        condition: (_data, _siblingData, { user }) => Boolean(user),
        description: 'Link this login to a partner in the investment pool.',
      },
    },
  ],
}
