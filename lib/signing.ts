import { createHmac, timingSafeEqual } from "node:crypto";

// We sign each delivery afresh, because a sender's own signature expires within minutes.
export function signDelivery(id: string, time: string, body: string, secret: string) {
  return `v1,${createHmac("sha256", secret).update(`${id}.${time}.${body}`).digest("base64")}`;
}

// Compares in constant time, so the response time gives nothing away.
export function isSame(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
