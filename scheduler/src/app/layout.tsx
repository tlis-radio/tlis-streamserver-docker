import './globals.css';
import { Inter } from 'next/font/google';
import { config } from '@fortawesome/fontawesome-svg-core';
import '@fortawesome/fontawesome-svg-core/styles.css';

config.autoAddCss = false;

// same font setup as cms-web's dashboard layout
const inter = Inter({ subsets: ['latin', 'latin-ext'], display: 'swap', weight: ['300', '400', '500', '600', '700', '800', '900'], variable: '--font-inter' });

export const metadata = { title: 'Tlis Kurátor', robots: { index: false, follow: false } };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="sk">
      <body className={`${inter.variable} font-sans antialiased min-h-screen bg-gray-900 text-gray-200`}>{children}</body>
    </html>
  );
}
