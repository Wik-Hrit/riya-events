import type { Metadata } from "next";
import { Schibsted_Grotesk } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const font = Schibsted_Grotesk({ subsets: ["latin"] });

export const metadata: Metadata = { title: "Morning report" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={font.className}>
      <body>{children}</body>
    </html>
  );
}
