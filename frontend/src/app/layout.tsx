import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MEV ARB | Arbitrage Command Center",
  description: "High-performance MEV arbitrage dashboard",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-cyber-bg min-h-screen bg-cyber-grid font-mono antialiased">
        {children}
      </body>
    </html>
  );
}
