import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import { Providers } from '@/app/providers';

// The two families ship with the app as local files — the same latin
// variable files Google serves, downloaded once. A build that fetches its
// fonts at compile time is a build that fails whenever the network does;
// this one never talks to anyone.
const inter = localFont({
  src: './fonts/Inter-latin.woff2',
  weight: '400 700',
  variable: '--font-inter',
  display: 'swap',
});
const robotoMono = localFont({
  src: './fonts/RobotoMono-latin.woff2',
  weight: '400 700',
  variable: '--font-roboto-mono',
  display: 'swap',
});
const spaceGrotesk = localFont({
  src: './fonts/SpaceGrotesk-latin.woff2',
  weight: '400 700',
  variable: '--font-space-grotesk',
  display: 'swap',
});
const instrumentSerif = localFont({
  src: [
    { path: './fonts/InstrumentSerif-latin.woff2', weight: '400', style: 'normal' },
    { path: './fonts/InstrumentSerif-Italic-latin.woff2', weight: '400', style: 'italic' },
  ],
  variable: '--font-instrument-serif',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Reelhouse',
  description:
    'A cinematic movie and television app: health-scored baked-in sources, adaptive playback and a fully custom player.',
};

export const viewport: Viewport = {
  themeColor: '#0C090B',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body
        className={`min-h-screen bg-void font-sans text-ink-100 ${inter.variable} ${robotoMono.variable} ${spaceGrotesk.variable} ${instrumentSerif.variable}`}
      >
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
