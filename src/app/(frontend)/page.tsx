import { redirect } from 'next/navigation'

/** The admin panel is the app. Send everyone there. */
export default function Home() {
  redirect('/admin')
}
