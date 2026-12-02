import type { Metadata, Viewport } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import { ExpenseSenderProvider } from '@/components/expenses/ExpenseSender';
import { GoogleProvider } from '@/components/google/GoogleProvider';
import { AppShell } from '@/components/shell/AppShell';
import { ServiceWorkerRegistration } from '@/components/shell/Pwa';
import { ToastProvider } from '@/components/ui/overlay';
import { WorkspaceProvider } from '@/lib/store/WorkspaceProvider';
import { THEME_BOOT } from '@/lib/themeBoot';
import './globals.css';

const sans = Geist({ subsets: ['latin'], variable: '--font-geist', display: 'swap' });
const mono = Geist_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-geist-mono', display: 'swap' });

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

export const metadata: Metadata = {
  title: 'TradeDesk',
  manifest: `${BASE}/manifest.webmanifest`,
  icons: { icon: `${BASE}/icons/icon-192.png`, apple: `${BASE}/icons/apple-touch-icon.png` },
  appleWebApp: { capable: true, title: 'TradeDesk', statusBarStyle: 'black-translucent' },
  description: 'Commodity trade management: deals, contracts, bookings, vessels, shipping documents, payments and follow-ups.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#f4f6f9',
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        {/* Applies the saved light/dark choice before the first paint (no flash). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body>
        <WorkspaceProvider>
          <ToastProvider>
            <GoogleProvider>
              <ExpenseSenderProvider>
                <AppShell>{children}</AppShell>
              </ExpenseSenderProvider>
            </GoogleProvider>
            <ServiceWorkerRegistration />
          </ToastProvider>
        </WorkspaceProvider>
      </body>
    </html>
  );
}
