import React from 'react'

export const metadata = {
  title: 'Buno Home Decor',
  description: 'Accounting & order management',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
