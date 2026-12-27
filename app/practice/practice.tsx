"use client";

import { useOptimistic, useState, useTransition } from "react";
import { ActionButton, Refresh } from "../small-parts.tsx";
import { send, setMode, setRefusing } from "./actions.ts";

export type PracticeApp = { id: string; name: string; mode: string; is_down: boolean; delivered: number; waiting: number; refuses: boolean; refused: number };

const MODES = [
  { value: "ok", label: "Works", meaning: "Accepts every event." },
  { value: "down", label: "Fails", meaning: "Refuses every event." },
  { value: "slow", label: "Slow", meaning: "Takes 8 seconds to answer." },
];

export function Practice({ apps }: { apps: PracticeApp[] }) {
  return (
    <>
      <Refresh everyMs={1500} />
      <section className="apps" aria-label="Practice apps">
        {apps.map((app) => (
          <AppSwitch key={app.id} app={app} />
        ))}
      </section>
      <SendButtons />
      <section className="send">
        <h2>See what “needs you” looks like</h2>
        {apps.some((app) => app.refuses) ? (
          <ActionButton key="fix" label="Fix the Store app" action={setRefusing.bind(null, false)} />
        ) : (
          <ActionButton key="break" label="Send a payment it refuses" action={setRefusing.bind(null, true)} hint="The Store app will keep refusing this one payment." />
        )}
      </section>
    </>
  );
}

function AppSwitch({ app }: { app: PracticeApp }) {
  const [mode, showMode] = useOptimistic(app.mode);
  const [error, setError] = useState("");
  const [, startTransition] = useTransition();

  function choose(value: string) {
    startTransition(async () => {
      showMode(value);
      setError(await setMode(app.id, value).catch(() => "That didn’t change. Check your connection and try again."));
    });
  }

  return (
    <fieldset className="app">
      <legend>{app.name}</legend>
      <div className="modes">
        {MODES.map(({ value, label }) => (
          <label key={value}>
            <input type="radio" name={app.id} value={value} checked={mode === value} onChange={() => choose(value)} />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <p>{error || MODES.find(({ value }) => value === mode)?.meaning}</p>
      <p className={app.is_down ? "state trouble" : app.refused > 0 ? "state needs-riya" : "state"}>{describe(app)}</p>
    </fieldset>
  );
}

function describe({ is_down, waiting, delivered, refused }: PracticeApp) {
  const events = waiting === 1 ? "1 event" : `${waiting} events`;
  if (is_down) return `Down. ${events} waiting safely.`;
  if (refused > 0) return `Refusing ${refused === 1 ? "1 event" : `${refused} events`}. Needs you.`;
  if (waiting > 0) return `Delivering. ${events} to go.`;
  return delivered > 0 ? `All caught up. ${delivered} delivered.` : "Nothing sent yet.";
}

function SendButtons() {
  const [message, setMessage] = useState("");
  const [sending, startSending] = useTransition();

  function choose(count: number) {
    setMessage(count === 1 ? "Sending 1 event…" : `Sending ${count} events…`);
    startSending(async () => {
      setMessage(await send(count).catch(() => "Nothing was confirmed. Check your connection and try again."));
    });
  }

  return (
    <section className="send" aria-labelledby="send-title">
      <h2 id="send-title">Send sample events to both apps</h2>
      <div className="buttons">
        {[1, 10, 100].map((count) => (
          <button key={count} disabled={sending} onClick={() => choose(count)}>
            Send {count}
          </button>
        ))}
      </div>
      <p role="status">{message || "Made-up payments, orders and code pushes."}</p>
    </section>
  );
}
