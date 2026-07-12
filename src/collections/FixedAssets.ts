import type { CollectionConfig } from 'payload'

import { isAdmin, isAdminOrPartner, isLoggedIn } from '@/access'
import { money } from '@/fields/money'
import { removeFixedAssetCash, syncFixedAssetCash } from '@/hooks/fixedAssets/syncCash'
import { PAYMENT_METHODS } from '@/lib/accounting'

/**
 * One-time investments the business owns: shelving, camera, laptop, packing table.
 *
 * Recorded at what you paid. No depreciation — a young business is better served by an
 * honest "we spent ৳12,000 on this and we still own it" than by a book value that needs
 * maintaining. Depreciation can be layered on later without reworking any of this.
 */
export const FixedAssets: CollectionConfig = {
  slug: 'fixed-assets',
  admin: {
    group: 'Investment Pool',
    useAsTitle: 'name',
    defaultColumns: ['name', 'category', 'purchaseDate', 'cost'],
    description: 'One-time investments the business owns. Cash for these comes out of the pool.',
  },
  versions: { maxPerDoc: 50 },
  access: {
    create: isLoggedIn,
    read: isLoggedIn,
    update: isAdminOrPartner,
    delete: isAdmin,
  },
  hooks: {
    afterChange: [syncFixedAssetCash],
    afterDelete: [removeFixedAssetCash],
  },
  fields: [
    { name: 'name', type: 'text', required: true },
    {
      type: 'row',
      fields: [
        {
          name: 'category',
          type: 'select',
          defaultValue: 'equipment',
          options: [
            { label: 'Equipment', value: 'equipment' },
            { label: 'Furniture', value: 'furniture' },
            { label: 'Electronics', value: 'electronics' },
            { label: 'Tools', value: 'tools' },
            { label: 'Other', value: 'other' },
          ],
          admin: { width: '50%' },
        },
        {
          name: 'purchaseDate',
          type: 'date',
          required: true,
          defaultValue: () => new Date(),
          admin: {
            width: '50%',
            date: { pickerAppearance: 'dayOnly', displayFormat: 'd MMM yyyy' },
          },
        },
      ],
    },
    {
      type: 'row',
      fields: [
        money({ name: 'cost', required: true, admin: { width: '50%' } }),
        {
          name: 'paymentMethod',
          type: 'select',
          defaultValue: 'bkash',
          options: PAYMENT_METHODS.map((v) => ({ label: v.toUpperCase(), value: v })),
          admin: { width: '50%' },
        },
      ],
    },
    { name: 'supplier', type: 'relationship', relationTo: 'suppliers' },
    { name: 'receipt', type: 'upload', relationTo: 'media' },
    { name: 'notes', type: 'textarea' },
  ],
}
