import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { configure, fakeSmtp, fakeWordPress, STAFF } from "./helpers.mjs";
import { fromInstances } from "./processes.mjs";

let wp, smtp;
before(async () => {
  wp = await fakeWordPress();
  smtp = await fakeSmtp();
  configure(wp, smtp);
});
after(() => (wp.close(), smtp.close()));
beforeEach(() => {
  wp.reset();
  smtp.reset();
  wp.delay = 20; // Widens the gap in which unprotected requests would overlap.
});

const pledge = {
  route: "api/payments/swift/initiate",
  body: { amount: 150, donorEmail: "donor@example.test", requestId: "0123456789abcdef0123456789abcdef" },
};
const staff = { "x-admin-token": STAFF.write };

test("the same donation sent to several instances is stored and emailed once", async () => {
  const results = await fromInstances([pledge, pledge, pledge, pledge]);
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200]);
  assert.equal(new Set(results.map((r) => r.body.reference)).size, 1);
  assert.deepEqual(results.map((r) => r.body.email).sort(), ["already_sent", "already_sent", "already_sent", "sent"]);
  assert.equal(wp.records.length, 1);
  assert.equal(smtp.messages.length, 1);
});

test("different donations on several instances do not block each other", async () => {
  const ids = ["a", "b", "c", "d"].map((c) => c.repeat(32));
  const results = await fromInstances(
    ids.map((requestId) => ({ ...pledge, body: { ...pledge.body, requestId, donorEmail: `${requestId[0]}@example.test` } }))
  );
  assert.equal(new Set(results.map((r) => r.body.reference)).size, 4);
  assert.equal(wp.records.length, 4);
  assert.deepEqual(smtp.messages.map((m) => m.to[0]).sort(), ids.map((id) => `${id[0]}@example.test`));
});

test("staff on different instances cannot resend or reconcile the same donation twice", async () => {
  const meta = { method: "mobile_money", status: "pending", amount: "20000", currency: "UGX", donor_email: "donor@example.test" };
  const [first, second] = ["HV-MM-1700000000001", "HV-MM-1700000000002"].map((reference) => wp.add("Older record", { ...meta, reference }));
  const resend = { route: "[locale]/admin/resend", body: { reference: first.meta.reference, force: true }, headers: staff };
  const match = (id) => ({ route: "api/admin/intents/update", body: { id, status: "succeeded", bank_tx_ref: "TX1" }, headers: staff });

  const [a, b, c, d] = await fromInstances([resend, resend, match(first.id), match(second.id)]);
  assert.deepEqual([a.body.email, b.body.email].sort(), ["already_sent", "sent"]);
  assert.equal(smtp.messages.length, 1);
  assert.deepEqual([c.status, d.status].sort(), [200, 409]);
});

test("a request waits for an instance that stopped, then says it is still in progress", async () => {
  const [{ body }] = await fromInstances([pledge]);
  wp.locks.set(`donation:${body.reference}`, { owner: "stopped", expires: Date.now() + 90_000 });
  const [blocked] = await fromInstances([pledge]);
  assert.equal(blocked.status, 503);
  assert.equal(blocked.body.code, "in_progress");

  wp.locks.set(`donation:${body.reference}`, { owner: "stopped", expires: Date.now() - 1 });
  const [recovered] = await fromInstances([pledge]);
  assert.equal(recovered.body.email, "already_sent");
});
