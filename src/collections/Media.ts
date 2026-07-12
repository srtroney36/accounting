import path from 'path'
import { fileURLToPath } from 'url'

import type { CollectionConfig } from 'payload'

import { isAdminOrPartner, isLoggedIn } from '@/access'

const dirname = path.dirname(fileURLToPath(import.meta.url))

export const Media: CollectionConfig = {
  slug: 'media',
  admin: { group: 'Settings', hidden: true },
  access: {
    create: isLoggedIn,
    // Product images and receipts are internal. Not public.
    read: isLoggedIn,
    update: isLoggedIn,
    delete: isAdminOrPartner,
  },
  upload: {
    staticDir: path.resolve(dirname, '../../media'),
    mimeTypes: ['image/*', 'application/pdf'],
    imageSizes: [
      { name: 'thumbnail', width: 320, height: 320, position: 'centre' },
      { name: 'card', width: 768, height: 768, position: 'centre' },
    ],
  },
  fields: [{ name: 'alt', type: 'text' }],
}
