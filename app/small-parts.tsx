"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

// Keeps a page current while someone is looking at it.
export function Refresh({ everyMs }: { everyMs: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, everyMs);
    return () => clearInterval(timer);
  }, [router, everyMs]);
  return null;
}

// The server doesn't know the reader's time zone, so it writes UTC and the browser corrects it.
export function LocalTime({ iso, seconds = false }: { iso: string; seconds?: boolean }) {
  const [text, setText] = useState(`${iso.slice(0, 16).replace("T", " ")} UTC`);
  useEffect(() => {
    const date = new Date(iso);
    const isToday = date.toDateString() === new Date().toDateString();
    const day: Intl.DateTimeFormatOptions = isToday ? {} : { weekday: "short", day: "numeric", month: "short" };
    setText(date.toLocaleString("en-US", { ...day, hour: "numeric", minute: "2-digit", second: seconds ? "2-digit" : undefined }));
  }, [iso, seconds]);
  return <time dateTime={iso}>{text}</time>;
}

export function CopyEmails({ emails }: { emails: string[] }) {
  const [label, setLabel] = useState("Copy emails");
  async function copy() {
    try {
      await navigator.clipboard.writeText(emails.join(", "));
      setLabel(emails.length === 1 ? "Copied 1 email" : `Copied ${emails.length} emails`);
    } catch {
      setLabel("Your browser blocked copying");
    }
  }
  return (
    <button className="secondary" onClick={copy}>
      <span aria-live="polite">{label}</span>
    </button>
  );
}

// A button that runs something on the server and says what happened.
export function ActionButton({ label, action, hint = "" }: { label: string; action: () => Promise<string>; hint?: string }) {
  const [message, setMessage] = useState("");
  const [working, startWorking] = useTransition();
  function run() {
    startWorking(async () => {
      setMessage(await action().catch(() => "Nothing was confirmed. Check your connection and try again."));
    });
  }
  return (
    <div className="action">
      <button onClick={run} disabled={working}>{working ? "Working…" : label}</button>
      <p role="status">{message || hint}</p>
    </div>
  );
}
