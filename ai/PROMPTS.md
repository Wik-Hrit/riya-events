# Prompts

The prompts below are pasted exactly as I typed or spoke them, mistakes included. A separate chat in the Claude app helped me word many of them. Some came from voice, so a few words were heard wrong: "Ria" is Riya and "Anna" is Ana, one of our sample customers.

## 1. The prompt that shaped the product most

> there is no time constraint we have, we have enough 10-12 hours, just have to build a system which better safety hooks and backup server,I'm not confident editing any code live yet. I built one project, CallBench, in Next.js with AI help, so use Next.js and Postgres. Keep it as simple as possible, with few files. After each part, explain it in simple words and give me one small change to make myself. , free only(we have to save the login credentials in env file), what i have in mind is that when ever riya wakes up, and a customer complains for the system tha the had paid, but the order never came, so for that case, i want to keep a "morning report: 20 mins down, 14 event missed, 9 of customers got affected, but all fixed now, in crisp i want in manner to say:I want it calm, with one clear sentence first and red only when something still needs her "

**My notes:** I was stuck on what extra feature to add. A chat in the Claude app gave me three ideas, a morning report, a customer search and a night warning, with an example headline. I picked the report for my own reason: people order at night, and nobody from the team is watching at that hour. Without it, the home page would probably be a list of technical events, and Riya would have to work out for herself who was affected.

## 2. A time the AI was wrong

> You said one delivery failed once and you don't know why. Every try is recorded, so look up that one and tell me what came back. Find the cause before changing anything. Also tell me in simple words: what was the bug you found earlier, how many seconds did 100 waiting events take to recover, and is this running on the live site or only my laptop?

**My notes:** The AI said one delivery had failed and it didn't know why. My Claude app chat spotted this in the report. I didn't want to ignore it, so I asked it to find the cause first. Nothing was broken: it had counted an old failure from the test before. I learned not to trust an AI's report without checking it.

## 3. A prompt that failed, and how I rewrote it

The first version, by voice:

> For 2 a.m. the server was down and when the servers come back at 2:20 a.m. Ria would have a log of entries which says that where the things were lagging and it shows out like what happened in those 20 minutes. Because of the server which because of the backup server which we are having. And when it loads all the stuff, like for the animate how many times does the animate a payment and how many times the payment failed and how many times the email popped up in the customer's account. Okay, and when the Ria comes back and when the Ria wakes up, the whole system have a record of all entries.

The rewrite:

> I especially want to make a correction, like when okay, the voice agent wasn't meant was for you. It had a mistake. Keep the outage page and don't add the payment failed tries because the tool is about late messages, not failed payments. So keep that in mind and manage the corrections I made to the voice messages. Okay.

**My notes:** The first message wasn't meant as an instruction at all. The voice call was still on, so Claude Code heard an answer I was giving in my Claude app chat and built from it. In the second message I said clearly what to keep, what to leave out, and why. The Claude app chat helped me work that out. Now I use hold-to-speak instead of an open call, and I read the text before sending it.

## 4. A decision I made against the AI's suggestion

> Plan is OK with two changes. First, when an app looks down, don't keep testing it with the same event, because that one event might be the broken one and block the rest. Try a different one each time, and add a test for this. Second, once the app is back, keep sending in batches without waiting 5 seconds between them. I want 100 waiting events delivered in under 30 seconds. Now clear the 100 test events and build part 2.

**My notes:** The plan kept testing with the same event. If that one was broken, a healthy app would look down and everything behind it would wait. A chat in the Claude app pointed out both problems. I agreed, so I asked for the two changes, plus a test. In the live test, 100 waiting events recovered in 7.5 seconds, instead of more than a minute and a half.

## 5. Rules files, skills and agent setup

> Remove the "Co-Authored-By: Claude" line from both of my existing commits. Keep the same 2 commits, messages, dates and files. Then push the fix to GitHub with --force-with-lease. Also change this project's Claude Code settings so future commits don't add that line. Show me the commit list at the end so I can check.

What was set up:

- `.claude/settings.json`: stops Claude Code adding its co-author line to commits.
- `AGENTS.md`: written by Next.js. It tells the AI to read the guides for the installed version before writing code.
- Claude Code's memory, on my laptop: how I like to work (simple code, few files, explain each part) and the decisions we made.
- One ready-made skill, `frontend-design`, for the site's new look. I didn't write any skills of my own or use extra agents.

**My notes:** The rule that helped me most was "tell me your plan in 5 simple lines first, and wait for my OK". It let me check the plan before any code was written, and that's how the two problems in part 2 were found early. I kept the setup small because I'm new to backend work, and I didn't want to add things I couldn't explain. I removed the co-author line because I didn't like how it looked on GitHub, with Claude shown as an author. The AI use is fully shown in this folder.

## Bonus: searching for Ana

> actually what I'm feeling is a way like for the Anna's feedback. Is that I searched on my phone on the whole website you gave me. For as per as a considering myself very young. So it shows that Anna had tried for the payment for many times, like 20 times I guess. I don't have the count for the number of log entry you have made, and almost every entry says that you are saying like the Anna had made around $12 payment for around 20 times. It's like looking like a very fake thing. So I would first to answer ask you to please make the data don't feel like more of a sample data. It took because the same person paying the same $12 again and again isn't it billable. So I would ask you for more customers and different amounts. And no one paying it 20 times. Okay, and the main part of the whole query is that the search results confuses people because what I thought is that Anna's payment has failed it should start with one clear line about because how many times Anna tried for the payment and did it actually reach all the store app and which ones were are late. Because the late ones are come first and the email shows only once. So make a differentiating barrier between these things and please work on a data thing as well. Done from my side.

**My notes:** I searched "reyes" on my phone and saw a long list of payments from Ana, about 18 of them. It looked like she had kept failing, and I thought: why would a person try to pay 18 times for one product? That made me question the sample data the AI had made, so I asked for more customers, different amounts and one clear answer at the top. All the tests had passed, but a person can feel something on a page that a test can't.

## Tools and models

- **Claude Code**, with **Claude Opus 5.6**, for planning, code, tests and checks on the live site.
- **Claude Code's voice mode**, for some of my prompts and my answers for the documents.
- **A separate chat in the Claude app**, as a guide alongside Claude Code: for ideas, explanations, wording many of my prompts, and points for my answers in `PRODUCT.md`, `ARCHITECTURE.md` and this file. The Ana story above is fully mine.
- **The `frontend-design` skill** in Claude Code, for the new colours, font and headline.
- **Web search and page reading** inside Claude Code, for research.
- **Playwright**, run by Claude Code, to test the live site at phone size.

The product itself doesn't use AI.

## Paxel report

I don't have a Paxel report. I ran it four times, on two days. It found my sessions, but each time it rejected them with the same error, "failed integrity checks". I emailed their team about it, and they haven't replied yet. The brief says raw sessions are enough, so I'm submitting those. Without a report, there is no point in it for me to disagree with.
