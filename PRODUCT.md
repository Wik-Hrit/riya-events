# Product

## Riya's real problem

The money came, the message didn't. Riya's server is already back up, so the server isn't the real problem. The payment messages came while it was down, so her store never heard about them.

One customer wrote in. But the server was down for 20 minutes, so maybe many others also paid, got nothing, and just haven't written yet. She doesn't know if it's one person or 50.

So the most important thing she needs to do is **find out who was affected**, and put it right for those customers too, not only the one who wrote.

## How people solve this today

Without this tool, Riya has to open Stripe, Shopify and GitHub one by one, plus her own logs. Each one behaves differently. Stripe and Shopify try again by themselves for a while. GitHub never does. Then she has to work out by herself which customers were affected.

I haven't used Hookdeck. Claude looked it up for me. Hookdeck's own site says it keeps incoming events in a safe queue. We didn't check whether it shows affected customers or a simple outage summary.

## What this does differently

It puts all three together on one page, in one sentence. It shows her the customer, not just a technical message, so she can look up the person who complained and see what happened. And most mornings the late messages have already been delivered before she wakes up.

## What I added, and why

I added the **morning report**, with a customer search. A chat in the Claude app gave me three ideas: a morning report, a customer search and a night warning. I picked the report on day one, for my own reason.

I assumed many people order at night, when they're relaxed. But Riya and the other two engineers are at home then, and nobody is watching the server. They only notice the problem in the daytime. So when she reaches her desk, the first thing she sees should be what happened.

## What I rejected

- **A second backup server.** It's a lot of extra work. If our own database is down, we tell the sender we didn't save the event, so Stripe and Shopify try again. GitHub doesn't, and the README admits that.
- **Counting failed payments.** The real problem is payments that worked but whose messages got lost. When I searched for Ana, one of our sample customers, I thought her payment had failed. Showing real failed payments would confuse people even more.

## Look and feel

Riya is already stressed, and she already has an angry customer. A loud page only adds to it. If red is everywhere, she stops noticing it, like trying to find one man in a crowd. So red is rare, and when she sees it, she knows it's serious. Short problems fix themselves, so they stay amber. Red means Riya must do something.

**What I changed from the AI's first version.** I searched "reyes", Ana's last name, on my phone and saw around 20 payments, almost all $12. I thought she kept trying and failing. In fact every payment had worked, and only some of the messages were late. It was confusing, and also unbelievable: why would anyone pay $12 twenty times? If it stressed us, it would stress Riya more. So I asked for two things: a clear answer at the top of the search, and customers and amounts that look real.

**Why I changed the look later.** I asked the AI to act like a good designer. It pointed out that our cream background and old-style headline were a very common AI look, and suggested a light blue. I saw the plan and agreed, because Riya reads this page in the morning, so light blue fits very well.

## What I would build next

**First, find messages missed before the tool existed.** Right now it only sees the messages that come to it, so it can't help with last night's 20 minutes, the exact problem this story started with. Stripe keeps its own list. The tool would compare that list with ours and show what's missing. Then it fixes that bad morning too, not only the next ones.

**Then a login.** The page shows customer emails, so a real store can't leave it open to everyone. I skipped it for now because all the data is made up.

**How I would know it worked.** I'd count two things:

1. How long it takes from opening the page to replying to the customer. Less is better.
2. How many customers write in before Riya already knows. The goal is 0.
