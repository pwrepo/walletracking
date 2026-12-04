import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'USDT wallet trace',
  description: 'Follows stolen USDT across TRON wallets: flow graph, freeze list and timeline.',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
