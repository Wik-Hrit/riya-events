// Sends made-up events, all at once.
// Usage: npm run send -- 100 https://your-site.vercel.app
import { sendSamples } from "../lib/samples.ts";

const count = Number(process.argv[2] ?? 1);
const start = Date.now();
const saved = await sendSamples(count, process.argv[3] ?? "http://localhost:3000");
console.log(`${saved} of ${count} saved in ${((Date.now() - start) / 1000).toFixed(1)}s.`);
