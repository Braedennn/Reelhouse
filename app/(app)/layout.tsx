// The desktop app: its routes live in this group so the chrome below belongs
// to them and to nothing else.
//
// The television interface (/tv) deliberately sits outside this group. A TV
// has its own shell with a navigation rail, and the Header + reserved space
// here would be a second, redundant navigation bolted on top of it — which
// is exactly what it was, until the route family was split.

import { Header } from '@/components/layout/Header';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Header />
      <main className="min-h-[calc(100vh-3.5rem)]">{children}</main>
    </>
  );
}