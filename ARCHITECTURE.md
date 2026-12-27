# Architecture

## How an event travels

```mermaid
flowchart TD
  S[Stripe, Shopify, GitHub] --> C[1. Check the signature]
  C --> D[(2. Save the event and one delivery per app)]
  D --> O[3. Only now say OK to the sender]
  O --> W[4. Worker]
  A[Alarm clock, every 5 seconds] --> W
  W --> P1[Store app]
  W --> P2[Email app]
  P1 --> R[5. Write down every answer]
  P2 --> R
  R -->|accepted| Done[Done]
  R -->|refused or no answer| T[Try again later]
  T --> W
  T -->|needs Riya| N[Red page and one Discord message]
```

The site and worker run on Vercel. The database and the alarm clock are in Supabase (Postgres).

## What is saved

| Table | What it holds |
|---|---|
| `events` | Exactly what arrived, once per event, even if the sender repeats it |
| `apps` | Where to deliver, and whether each app is up or down |
| `deliveries` | One row per event per app: waiting, delivered or needs Riya |
| `attempts` | Every try, with its time and the app's answer |
| `outages` | When each app went down and came back |
| `alerts` | One row per problem, so Riya gets one message, not fifty |

Two small tables help these: `alarm` holds the alarm clock's password, and `practice_handled` is the practice apps' list of events they have already handled.

## What happens if the app crashes in the middle of a delivery?

Think of a postman who faints halfway through his round.

- **The letters are safe at the post office.** The postman only carries a copy, so if he faints, nothing is lost. In our app, the event is saved before we say OK.
- **He has 30 seconds.** If he doesn't come back, the post office knows something went wrong. In our app, the worker's turn runs out.
- **A bell rings every 5 seconds and sends the next postman.** In our app, the alarm clock wakes another worker, and the same event is sent again.
- **The catch:** maybe the first postman delivered the letter just before he fainted. Then the house gets it twice. That's why every letter has a number.

## Can an app get the same event twice?

Yes, it can. So Riya's app should keep a list of the number of every event it has handled, in a table in its own database. The number is in the `webhook-id` header, and it is the same on every try.

**Check before acting.** When an event comes, the app looks at the list first. If the number is there, it says "OK, I already have this" and does nothing. It must still say OK, otherwise we keep sending it.

**Write the number and create the order together, in one step.** If it creates the order first and crashes before writing the number, the repeat makes a second order. If it writes the number first and then crashes, the order is never made.

## How do you stop one slow app from delaying the others?

Every event becomes two separate deliveries, one for each app. Each app has its own line, like two bank counters. If one is slow, the other keeps moving.

We send at most 5 events at a time to each app and wait up to 10 seconds for an answer. If there's no answer, we stop waiting and try again later.

**The proof:** in our test, the Store app was set to Slow and we sent 10 events. The Email app was done within 3 seconds. The Store app took around 25 seconds.

## What breaks first at 100 times the traffic?

**The database's doors.** We already saw this. We sent 100 events at once, and our database allows about 200 connections, like 200 doors. Each copy of our site was holding up to 3, so all 200 got used and nobody else could get in.

**How we fixed it.** Now each copy takes only one door, and gives it back when it's done.

**Why it would come back.** More events means more copies of the site. Even with one door each, 200 will run out again.

**What I would change first.** I'd put a waiting line (a queue) in front of the database. A few workers take events from the line and save them in groups. More events make the line longer, but the doors never jam. Nobody is turned away, they just wait a little.

The line itself must be a safe place, saved on disk. If it disappeared in a crash, events would be lost, and that would break the main promise.

**Why not just add more doors?** More doors just move the limit. A line lets us control how many come in at once.
