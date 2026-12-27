import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main>
      <h1>We can’t find that page.</h1>
      <p className="detail">The link may be old or mistyped. Your events are not affected.</p>
      <Link href="/" className="button">Open the morning report</Link>
    </main>
  );
}
