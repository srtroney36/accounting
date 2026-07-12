import type { CollectionConfig } from 'payload'

import { isAdmin, isAdminOrPartner, isLoggedIn } from '@/access'

export const Partners: CollectionConfig = {
  slug: 'partners',
  admin: {
    group: 'Investment Pool',
    useAsTitle: 'name',
    defaultColumns: ['name', 'phone', 'email'],
    description: 'The people who put capital into the business.',
  },
  access: {
    create: isAdmin,
    read: isLoggedIn,
    update: isAdminOrPartner,
    delete: isAdmin,
  },
  fields: [
    { name: 'name', type: 'text', required: true },
    { name: 'phone', type: 'text' },
    { name: 'email', type: 'email' },
    { name: 'joinedAt', type: 'date', defaultValue: () => new Date() },
    { name: 'notes', type: 'textarea' },
  ],
}
