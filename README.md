# Morning report

Stripe, Shopify and GitHub send events to Riya's online store. When her server is down, those events can be lost, and she finds out from an angry customer.

This app sits in between. It saves every event before telling the sender OK, delivers it to each of her apps, keeps trying if an app is down, and opens with one sentence that says what happened and whether anything still needs her.

**Live:** https://riya-events.vercel.app (no login needed, all data is made up)

- [PRODUCT.md](PRODUCT.md): the problem, the choices and what was cut
- [ARCHITECTURE.md](ARCHITECTURE.md): how it works and what happens when things break
- [/ai](ai): how it was built with AI

## Try it in two minutes

1. Open the [practice page](https://riya-events.vercel.app/practice).
2. Under **Store app**, tap **Fails**, then tap **Send 100**. The Email app still gets everything.
3. Tap **Works**. The waiting events arrive within seconds.
4. Open the **morning report** to see what happened and who was affected.
5. To see something that needs Riya, tap **Send a payment it refuses**. The report turns red in under a minute. Tap **Fix the Store app**, then **Send again** on the report.

Everyone shares the same two practice apps, so you may see someone else's test.

## Run it yourself

You need Node 22.18 or newer, and a free [Supabase](https://supabase.com) project.

```
npm install
cp .env.example .env.local     # then fill it in, see below
npm run db                     # creates the tables
npm run dev                    # http://localhost:3000
npm test                       # uses its own temporary database
```

To put it online:

1. Push the repo to GitHub, import it in [Vercel](https://vercel.com), and add the same environment variables there.
2. Run `npm run db -- https://your-site.vercel.app`. This sets the alarm clock in Supabase that wakes the worker every 5 seconds. Without it, retries only happen when a new event arrives.

### Environment variables

| Name | What it is |
|---|---|
| `DATABASE_URL` | Supabase > Connect > **Transaction pooler** (port 6543) |
| `STRIPE_SECRET` | The signing secret of your Stripe webhook |
| `SHOPIFY_SECRET` | The signing secret of your Shopify webhooks |
| `GITHUB_SECRET` | The secret you typed when creating the GitHub webhook |
| `DISCORD_WEBHOOK_URL` | Where alerts go. Discord > Server settings > Integrations > Webhooks |

For practice, the three signing secrets can be any long random text.

### Connect real senders and apps

- **Senders:** point each one at `https://your-site/api/in/stripe`, `/api/in/shopify` or `/api/in/github`. Set GitHub's content type to `application/json`.
- **A new kind of sender:** add an entry to `senders` in `lib/senders.ts`.
- **A new app:** add a row to the `apps` table with an `id`, `name` and `url`. It gets every event that arrives from then on. There is no screen for this yet.
- **In your app:** check the `webhook-signature` header with the app's `secret`, and use `webhook-id` to ignore events you have already handled. `app/api/practice/[app]/route.ts` shows both.

## Where things are

| File | What it does |
|---|---|
| `app/api/in/[sender]/route.ts` | The front door: checks the signature, saves the event, then says OK |
| `lib/worker.ts` | Delivers events, retries them, and decides if an app is down |
| `lib/report.ts` | Works out what the morning report says |
| `lib/resend.ts` | Sends events again without repeating delivered ones |
| `lib/alerts.ts` | One Discord message per problem |
| `db/schema.sql`, `db/alarm.sql` | The tables, and the alarm clock |

## Known problems

- **If this app or its database is down, new events are refused, not saved.** Stripe and Shopify try again by themselves. GitHub does not, so those must be sent again from GitHub. There is no second backup behind this one.
- **It only knows about events sent to it.** It can't find events missed before it was set up.
- **An app can get the same event twice**, if we crash after it accepts an event but before we record that. Every try carries the same `webhook-id` so the app can ignore repeats.
- **"Delivered" means the app accepted the event.** We can't see if the order was created or the email reached the customer.
- **There is no login.** That is fine for made-up data, but a real store must add one, because the pages show customer emails.
- **When an app refuses one event, the report can say the app is down for a few seconds** before it works out that the event is the problem.
- **After an hour down, an app is tested every 30 seconds instead of every 5**, so recovery can start a little later.
- **Events larger than 4.5 MB are refused**, which is Vercel's limit.
- **Nothing is ever deleted**, so the free 500 MB database will fill up in time.
- **Supabase pauses free projects after a week without activity.**

## Assumptions

- Riya's team is small, so one shared page is enough. Teams, roles and billing are left out, as the brief allows.
- Every app gets every event. Choosing which events go to which app is left out.
- Events can arrive out of order, as they already can from the senders themselves.
- Failed card payments are left out on purpose: this tool is about late events, not payments.
