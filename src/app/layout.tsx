import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Mono, IBM_Plex_Sans } from 'next/font/google';
import { GoogleProvider } from '@/components/google/GoogleProvider';
import { AppShell } from '@/components/shell/AppShell';
import { ServiceWorkerRegistration } from '@/components/shell/Pwa';
import { ToastProvider } from '@/components/ui/overlay';
import { WorkspaceProvider } from '@/lib/store/WorkspaceProvider';
import './globals.css';

const sans = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--font-plex-sans', display: 'swap' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-plex-mono', display: 'swap' });

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

export const metadata: Metadata = {
  title: 'TradeDesk',
  manifest: `${BASE}/manifest.webmanifest`,
  icons: { icon: `${BASE}/icons/icon-192.png`, apple: `${BASE}/icons/apple-touch-icon.png` },
  appleWebApp: { capable: true, title: 'TradeDesk', statusBarStyle: 'default' },
  description: 'Commodity trade management: deals, contracts, bookings, vessels, shipping documents, payments and follow-ups.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0f2629',
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <WorkspaceProvider>
          <ToastProvider>
            <GoogleProvider>
              <AppShell>{children}</AppShell>
            </GoogleProvider>
            <ServiceWorkerRegistration />
          </ToastProvider>
        </WorkspaceProvider>
      </body>
    </html>
  );
}
