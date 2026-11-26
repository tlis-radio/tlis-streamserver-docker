import './globals.css';

export const metadata = { title: 'TLIS Kurátor', description: 'Plánovanie hudby pre TLIS stream' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="sk">
      <body>{children}</body>
    </html>
  );
}
