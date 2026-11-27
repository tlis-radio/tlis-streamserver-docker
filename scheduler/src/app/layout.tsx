import './globals.css';
// Inter ships with the npm package (latin + latin-ext, all weights): no download from Google at build time,
// which made CI builds fail whenever that request flaked.
import '@fontsource-variable/inter';
import { config } from '@fortawesome/fontawesome-svg-core';
import '@fortawesome/fontawesome-svg-core/styles.css';

config.autoAddCss = false;

export const metadata = { title: 'Tlis Kurátor', robots: { index: false, follow: false } };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="sk">
      <body className="font-sans antialiased min-h-screen bg-gray-900 text-gray-200">{children}</body>
    </html>
  );
}
