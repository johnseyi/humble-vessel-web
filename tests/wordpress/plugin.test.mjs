// Runs the plugin and the donation routes against a real, throwaway WordPress. Needs Docker.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { configure, fakeSmtp, STAFF } from "../helpers.mjs";
import { fromInstances } from "../processes.mjs";

const site = "http://127.0.0.1:4280";
const compose = (...args) =>
  execFileSync("docker", ["compose", "-f", fileURLToPath(new URL("./compose.yaml", import.meta.url)), ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
const inWordPress = (...args) => compose("exec", "-T", "-u", "www-data", "wordpress", ...args);

let smtp, passwords, legacy;
const get = async (path, role) => {
  const headers = role
    ? { Authorization: `Basic ${Buffer.from(`test-${role}:${passwords[role]}`).toString("base64")}` }
    : {};
  const res = await fetch(site + path, { headers, redirect: "manual" });
  return { status: res.status, text: await res.text() };
};
const call = async (path, body, role = "editor") => {
  const res = await fetch(site + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${Buffer.from(`test-${role}:${passwords[role]}`).toString("base64")}`,
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};
const leaks = (text) => /legacy\d@example\.test|Legacy Donor|HV-MM-1700|MOBILE_MONEY|donor@example\.test/.test(text);
const records = async () =>
  JSON.parse((await get("/wp-json/wp/v2/donation-intents?status=publish,private&per_page=100", "editor")).text);

before(async () => {
  compose("up", "-d", "--wait");
  for (let i = 0; i < 100; i++) {
    if (await fetch(site, { redirect: "manual" }).then(() => true, () => false)) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  inWordPress("sh", "-c", "mkdir -p wp-content/mu-plugins && cp /fixtures/existing-type.php wp-content/mu-plugins/");
  ({ passwords, legacy } = JSON.parse(inWordPress("php", "/fixtures/setup.php")));
  smtp = await fakeSmtp();
  configure({ url: site }, smtp);
  process.env.WP_BASIC_USER = "test-editor";
  process.env.WP_BASIC_PASS = passwords.editor;
}, { timeout: 120_000 });

after(() => {
  smtp?.close();
  compose("down", "--volumes");
});

const pledge = {
  route: "api/payments/swift/initiate",
  body: { amount: 150, donorEmail: "donor@example.test", donorName: "Test Donor", requestId: "0123456789abcdef0123456789abcdef" },
};

test("without the plugin the fixture is public, and the website refuses to store donor details", async () => {
  assert.ok(leaks((await get("/wp-json/wp/v2/donation-intents")).text), "the fixture should start out exposed");
  assert.ok(leaks((await get(`/?p=${legacy[0]}`)).text) || (await get(`/?p=${legacy[0]}`)).status === 301);
  const [refused] = await fromInstances([pledge]);
  assert.equal(refused.body.code, "storage_unavailable");
  assert.equal((await records()).length, 2);
  inWordPress("php", "/fixtures/activate.php");
});

test("the plugin reports a private store with every field available and all records kept", async () => {
  const status = JSON.parse((await get("/wp-json/humble-vessel/v1/status", "editor")).text);
  assert.deepEqual(status, {
    record_type: "intent_record",
    records_private: true,
    records: { publish: 2 },
    fields_missing_from_rest: [],
  });
});

test("the same donation from several instances is stored privately and emailed once", async () => {
  const results = await fromInstances([pledge, pledge, pledge, pledge]);
  assert.deepEqual(results.map((r) => r.body.email).sort(), ["already_sent", "already_sent", "already_sent", "sent"]);
  const created = (await records()).filter((r) => !legacy.includes(r.id));
  assert.equal(created.length, 1);
  assert.equal(created[0].status, "private");
  assert.equal(created[0].meta.reference, results[0].body.reference);
  assert.equal(created[0].meta.email_state, "sent");
  assert.equal(smtp.messages.length, 1);
});

test("staff can still resend and reconcile records made before the plugin", async () => {
  const headers = { "x-admin-token": STAFF.write };
  const match = (id) => ({ route: "api/admin/intents/update", headers, body: { id, status: "succeeded", received_ugx: 20001, bank_tx_ref: "TX1" } });
  const [sent, a, b] = await fromInstances([
    { route: "[locale]/admin/resend", headers, body: { reference: "HV-MM-1700000000001" } },
    match(legacy[0]),
    match(legacy[1]),
  ]);
  assert.equal(sent.body.email, "sent");
  assert.deepEqual(smtp.messages.at(-1).to, ["legacy1@example.test"]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
});

test("only authorised accounts can read donation records", async () => {
  const mine = (await records()).map((r) => r.id);
  const paths = [
    "/wp-json/wp/v2/donation-intents",
    "/wp-json/wp/v2/Donation-Intents",
    "/?rest_route=/wp/v2/donation-intents",
    "/wp-json/wp/v2/donation-intents?hv_reference=HV-MM-1700000000001",
    "/wp-json/wp/v2/search?search=MOBILE_MONEY",
    "/wp-json/wp/v2/search?search=HV-",
    "/?s=MOBILE_MONEY",
    "/?post_type=intent_record",
    "/feed/?post_type=intent_record",
    "/intent_record/mobile_money-ugx-20001/",
    "/wp-sitemap.xml",
    "/wp-sitemap-posts-intent_record-1.xml",
    "/wp-json/humble-vessel/v1/status",
    ...mine.flatMap((id) => [
      `/wp-json/wp/v2/donation-intents/${id}`,
      `/?p=${id}`,
      `/?p=${id}&post_type=intent_record`,
      `/?p=${id}&embed=true`,
      `/wp-json/oembed/1.0/embed?url=${encodeURIComponent(`${site}/?p=${id}`)}`,
    ]),
  ];
  for (const role of [undefined, "subscriber", "author"]) {
    for (const path of paths) {
      const { status, text } = await get(path, role);
      // WordPress repeats the visitor's own search words, so look for the record itself.
      const found = path.startsWith("/?s=") ? /mobile_money-ugx|UGX 2000/.test(text) : leaks(text);
      assert.ok(!found, `${role || "visitor"} can read ${path} (${status})`);
    }
  }
  assert.equal((await get("/wp-json/wp/v2/donation-intents")).status, 401);
  assert.equal((await get("/wp-json/wp/v2/donation-intents", "author")).status, 403);
});

test("a lock has one holder, only that holder can release it, and it expires", async () => {
  const locks = "/wp-json/humble-vessel/v1/locks";
  const owner = (i) => `owner-${String(i).padStart(16, "0")}`;
  const take = (i, ttl = 60) => call(locks, { name: "test", owner: owner(i), ttl });
  const winners = async (ttl) =>
    (await Promise.all(Array.from({ length: 20 }, (_, i) => take(i, ttl)))).flatMap((r, i) => (r.body.acquired ? [i] : []));

  const [first, ...others] = await winners(5);
  assert.notEqual(first, undefined);
  assert.equal(others.length, 0);
  await new Promise((resolve) => setTimeout(resolve, 6100));
  const [second, ...rest] = await winners(60);
  assert.notEqual(second, undefined, "an expired lock can be taken over");
  assert.equal(rest.length, 0, "by one request only");

  const release = (i) => call(`${locks}/release`, { name: "test", owner: owner(i) });
  assert.equal((await release(99)).body.released, false);
  assert.equal((await take(98)).body.acquired, false);
  assert.equal((await release(second)).body.released, true);
  assert.equal((await take(98)).body.acquired, true);
  assert.equal((await call(locks, { name: "x", owner: owner(1), ttl: 60 }, "author")).status, 403);
  assert.equal((await call(locks, { name: "bad name'", owner: owner(1), ttl: 60 })).status, 400);
});
