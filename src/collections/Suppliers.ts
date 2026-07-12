import type { CollectionConfig } from 'payload'

import { isAdminOrPartner, isLoggedIn } from '@/access'

export const Suppliers: CollectionConfig = {
  slug: 'suppliers',
  admin: {
    group: 'Inventory',
    useAsTitle: 'name',
    defaultColumns: ['name', 'phone', 'address'],
  },
  access: {
    create: isLoggedIn,
    read: isLoggedIn,
    update: isLoggedIn,
    delete: isAdminOrPartner,
  },
  fields: [
    { name: 'name', type: 'text', required: true },
    {
      type: 'row',
      fields: [
        { name: 'phone', type: 'text', admin: { width: '50%' } },
        { name: 'email', type: 'email', admin: { width: '50%' } },
      ],
    },
    { name: 'address', type: 'textarea' },
    { name: 'notes', type: 'textarea' },
  ],
}
