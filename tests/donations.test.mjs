import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { configure, fakeSmtp, fakeWordPress, post, read, STAFF } from "./helpers.mjs";

const { POST: startMobile } = await import("@/app/api/payments/mobile-money/initiate/route");
const { POST: startSwift } = await import("@/app/api/payments/swift/initiate/route");
const { POST: mobilePdf } = await import("@/app/api/payments/mobile-money/pdf/route");
const { POST: swiftPdf } = await import("@/app/api/payments/swift/pdf/route");
const { POST: resend } = await import("@/app/[locale]/admin/resend/route");
const { POST: update } = await import("@/app/api/admin/intents/update/route");
const { GET: list } = await import("@/app/api/admin/reconcile/list/route");
const adminAuth = await import("@/app/api/admin/auth/route");
const { POST: volunteerWebhook } = await import("@/app/api/volunteer/webhook/route");
const { POST: volunteerApply } = await import("@/app/[locale]/volunteer/apply/route");
const { resetLimits } = await import("@/lib/ratelimit");
const { cleanName } = await import("@/lib/donations");

let wp, smtp, logs;
const realError = console.error;

before(async () => {
  wp = await fakeWordPress();
  smtp = await fakeSmtp();
});
after(() => {
  console.error = realError;
  wp.close();
  smtp.close();
});
beforeEach(() => {
  wp.reset();
  smtp.reset();
  configure(wp, smtp);
  resetLimits();
  logs = [];
  console.error = (...args) => logs.push(JSON.stringify(args));
});

const donor = "donor@example.test";
const requestId = "0123456789abcdef0123456789abcdef";
const mobile = (extra = {}) => ({ amount: 50000, currency: "UGX", donorEmail: donor, cadence: "one_time", requestId, ...extra });
const swift = (extra = {}) => ({ amount: 150, currency: "USD", donorEmail: donor, donorName: "Test Donor", cadence: "monthly", requestId, ...extra });
const staff = (token) => ({ "x-admin-token": token });
const record = (meta = {}, title = "MOBILE_MONEY UGX 20000") =>
  wp.add(title, { reference: "HV-MM-1700000000000", method: "mobile_money", status: "pending", amount: "20000", currency: "UGX", donor_email: donor, ...meta });

// ---------------------------------------------------------------- donations

test("mobile money donation is stored, then emailed from the stored record", async () => {
  const { status, body } = await read(await startMobile(post(mobile())));
  assert.equal(status, 200);
  assert.match(body.reference, /^HV-MM-[0-9A-Z]{10}$/);
  assert.equal(body.email, "sent");

  const [saved] = wp.records;
  assert.ok(saved.title.rendered.includes(body.reference));
  assert.equal(saved.meta.amount, "50000");
  assert.equal(saved.meta.merchant_code, "6890724");
  assert.equal(saved.meta.mm_email_sent, "1");

  const [mail] = smtp.messages;
  assert.deepEqual(mail.to, [donor]);
  assert.equal(mail.from, "clinic@example.test");
  assert.ok(mail.raw.includes(body.reference));
  assert.match(mail.raw, /application\/pdf/);
});

test("mobile money donation works without an email address", async () => {
  const { body } = await read(await startMobile(post(mobile({ donorEmail: undefined }))));
  assert.equal(body.email, "not_requested");
  assert.equal(wp.creates, 1);
  assert.equal(smtp.messages.length, 0);
});

test("SWIFT donation is stored and emailed without returning bank details", async () => {
  const { status, body } = await read(await startSwift(post(swift())));
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(body).sort(), ["email", "ok", "reference"]);
  assert.equal(wp.records[0].meta.status, "issued_instructions");
  assert.equal(wp.records[0].meta.recurring_cadence, "monthly");
  assert.match(smtp.messages[0].raw, /Hello Test Donor/);
});

test("sender, recipient list, wording and attachments cannot be set by the request", async () => {
  await startSwift(
    post(swift({ from: "x@evil.test", to: "y@evil.test", subject: "Injected", instructions: "Injected", merchantCode: "111", pdfBytesBase64: "SW5qZWN0ZWQ=", reference: "HV-INJECTED" }))
  );
  assert.equal(smtp.messages.length, 1);
  assert.deepEqual(smtp.messages[0].to, [donor]);
  assert.doesNotMatch(smtp.messages[0].raw, /evil|Injected|INJECTED|SW5qZWN0ZWQ/);
});

test("names cannot add links, markup or headers", () => {
  assert.equal(cleanName("Amina\r\nBcc: x"), "Amina Bcc: x");
  assert.equal(cleanName("Visit https://evil.test"), "");
  assert.equal(cleanName("evil.test"), "");
  assert.equal(cleanName("<b>Amina</b>"), "b Amina /b");
  assert.equal(cleanName("J. O'Neil-Achéng"), "J. O'Neil-Achéng");
  assert.equal(cleanName({}), "");
  assert.equal(cleanName("a".repeat(500)).length, 80);
});

test("names outside the PDF font still produce an email", async () => {
  const { body } = await read(await startSwift(post(swift({ donorName: "李雷" }))));
  assert.equal(body.email, "sent");
});

const badInput = {
  "zero amount": mobile({ amount: 0 }),
  "negative amount": mobile({ amount: -5 }),
  "text amount": mobile({ amount: "lots" }),
  "array amount": mobile({ amount: [500] }),
  "fractional shillings": mobile({ amount: 10.5 }),
  "huge amount": mobile({ amount: 1e15 }),
  "wrong currency": mobile({ currency: "USD" }),
  "invalid email": mobile({ donorEmail: "nope" }),
  "several recipients": mobile({ donorEmail: "a@example.test,b@example.test" }),
  "recipient list trick": mobile({ donorEmail: "a,b@example.test" }),
  "email with a line break": mobile({ donorEmail: "a@example.test\r\nBcc: b@example.test" }),
  "unknown frequency": mobile({ cadence: "hourly" }),
  "invalid request id": mobile({ requestId: "short" }),
  "broken JSON": "{",
  "JSON array": "[]",
};
for (const [name, body] of Object.entries(badInput)) {
  test(`rejects ${name}`, async () => {
    const res = await read(await startMobile(post(body)));
    assert.equal(res.status, 400);
    assert.equal(wp.creates + smtp.messages.length, 0);
  });
}

test("SWIFT requires an email address and the $100 minimum", async () => {
  assert.equal((await startSwift(post(swift({ donorEmail: "" })))).status, 400);
  assert.equal((await startSwift(post(swift({ amount: 99 })))).status, 400);
  assert.equal((await startMobile(post("x".repeat(20_000)))).status, 413);
  assert.equal(wp.creates, 0);
});

// ---------------------------------------------------------------- duplicates

test("a retry returns the same donation without a second record or email", async () => {
  const first = await read(await startMobile(post(mobile())));
  const second = await read(await startMobile(post(mobile())));
  assert.equal(second.body.reference, first.body.reference);
  assert.equal(second.body.email, "already_sent");
  assert.equal(wp.creates, 1);
  assert.equal(smtp.messages.length, 1);
});

test("simultaneous submissions create one record and one email", async () => {
  const results = await Promise.all(Array.from({ length: 5 }, () => startSwift(post(swift())).then(read)));
  assert.equal(new Set(results.map((r) => r.body.reference)).size, 1);
  assert.equal(wp.creates, 1);
  assert.equal(smtp.messages.length, 1);
});

test("an interrupted save is completed by the retry, not duplicated", async () => {
  wp.mode = "interrupted";
  assert.equal((await startMobile(post(mobile()))).status, 503);
  assert.equal(smtp.messages.length, 0);

  wp.mode = "ok";
  const retry = await read(await startMobile(post(mobile())));
  assert.equal(retry.body.email, "sent");
  assert.equal(wp.records.length, 1);
  assert.equal(wp.records[0].meta.reference, retry.body.reference);
  assert.equal(wp.records[0].meta.donor_email, donor);
});

test("completing an interrupted record keeps details staff have already changed", async () => {
  await startMobile(post(mobile()));
  Object.assign(wp.records[0].meta, { status: "succeeded", notes: "Paid", locale: "" });
  assert.equal((await startMobile(post(mobile()))).status, 200);
  assert.equal(wp.records[0].meta.status, "succeeded");
  assert.equal(wp.records[0].meta.notes, "Paid");
});

test("when WordPress saves but its reply is lost, the lock is kept and the retry finds the record", async () => {
  wp.mode = "lost-response";
  assert.equal((await startMobile(post(mobile()))).status, 503);
  assert.equal(wp.locks.size, 1);

  wp.mode = "ok";
  wp.locks.clear(); // the lock expires
  assert.equal((await read(await startMobile(post(mobile())))).body.email, "sent");
  assert.equal(wp.records.length, 1);
  assert.equal(wp.locks.size, 0);
});

test("an email with a lost confirmation is reported as unconfirmed and never repeated automatically", async () => {
  smtp.dropAfterData = true;
  assert.equal((await read(await startSwift(post(swift())))).body.email, "unconfirmed");
  assert.equal(smtp.messages.length, 1);

  smtp.dropAfterData = false;
  const retry = await read(await startSwift(post(swift())));
  assert.equal(retry.body.email, "unconfirmed");
  assert.equal(smtp.messages.length, 1);

  const { reference } = retry.body;
  const refused = await read(await resend(post({ reference }, staff(STAFF.resend))));
  assert.equal(refused.body.code, "email_unconfirmed");
  assert.equal((await read(await resend(post({ reference, force: true }, staff(STAFF.resend))))).body.email, "sent");
  assert.equal(smtp.messages.length, 2);
  assert.equal(wp.records[0].meta.email_state, "sent");
});

test("no email is sent when the attempt cannot be recorded first", async () => {
  wp.mode = "drops-email-state";
  assert.equal((await read(await startSwift(post(swift())))).body.email, "failed");
  assert.equal(smtp.messages.length, 0);
});

test("one bank transaction cannot confirm two donations by accident", async () => {
  const [a, b] = [record(), record({ reference: "HV-MM-1700000000001" })];
  const pay = (id, extra) => update(post({ id, status: "succeeded", bank_tx_ref: "TX1", ...extra }, staff(STAFF.write)));
  const results = await Promise.all([pay(a.id), pay(b.id)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);

  const other = results[0].status === 409 ? a : b;
  assert.equal((await read(await pay(other.id, { bank_tx_ref: "tx1" }))).body.code, "duplicate_transaction");
  assert.equal(other.meta.status, "pending");
  assert.equal((await pay(other.id, { allowSharedTransaction: true })).status, 200);
});

// ------------------------------------------------------------------ privacy

test("new records are private and do not store the donor's network address", async () => {
  await startMobile(post(mobile(), { "x-real-ip": "203.0.113.9" }));
  assert.equal(wp.records[0].status, "private");
  assert.ok(!JSON.stringify(wp.records).includes("203.0.113.9"));
});

for (const mode of ["no-plugin", "public-records"]) {
  test(`donor details are never sent to WordPress when it is not protecting them (${mode})`, async () => {
    wp.mode = mode;
    const { status, body } = await read(await startMobile(post(mobile())));
    assert.equal(status, 503);
    assert.equal(body.code, "storage_unavailable");
    assert.equal(wp.creates, 0);
    assert.equal(wp.locks.size, 0);
  });
}

test("a missing plugin is reported as unavailable, not as an unknown donation", async () => {
  record();
  wp.mode = "no-plugin";
  assert.equal((await mobilePdf(post({ reference: "HV-MM-9999999999" }))).status, 503);
});

test("public pages do not read donation records", () => {
  const allowed = /^(app\/api\/|app\/\[locale\]\/(admin|donate\/donate-success)\/|lib\/)/;
  const readers = ["app", "components", "lib"]
    .flatMap((dir) => readdirSync(dir, { recursive: true }).map((file) => `${dir}/${file}`))
    .filter((file) => /\.tsx?$/.test(file) && /wp-intents|lib\/donations|donation-intents/.test(readFileSync(file, "utf8")));
  assert.ok(readers.length > 0);
  assert.deepEqual(readers.filter((file) => !allowed.test(file)), []);
});

test("a request id cannot be reused for different details", async () => {
  await startMobile(post(mobile()));
  assert.equal((await startMobile(post(mobile({ amount: 1000 })))).status, 409);
  assert.equal((await startMobile(post(mobile({ donorEmail: "other@example.test" })))).status, 409);
  assert.equal(wp.creates, 1);
  assert.equal(smtp.messages.length, 1);
});

test("separate donations with the same details stay separate", async () => {
  await startMobile(post(mobile()));
  await startMobile(post(mobile({ requestId: "fedcba9876543210fedcba9876543210" })));
  assert.equal(wp.creates, 2);
});

// ---------------------------------------------------------------- failures

test("an email failure keeps the record and is reported honestly, then a retry sends it", async () => {
  smtp.reject = true;
  const failed = await read(await startMobile(post(mobile())));
  assert.equal(failed.status, 200);
  assert.equal(failed.body.email, "failed");
  assert.equal(wp.creates, 1);
  assert.notEqual(wp.records[0].meta.mm_email_sent, "1");

  smtp.reject = false;
  const retried = await read(await startMobile(post(mobile())));
  assert.equal(retried.body.email, "sent");
  assert.equal(wp.creates, 1);
});

for (const mode of ["error", "html", "drops-meta"]) {
  test(`no success or email when WordPress storage fails (${mode})`, async () => {
    wp.mode = mode;
    for (const res of [await startMobile(post(mobile())), await startSwift(post(swift()))]) {
      const { status, body } = await read(res);
      assert.equal(status, 503);
      assert.equal(body.ok, false);
      assert.equal(body.reference, undefined);
      assert.doesNotMatch(JSON.stringify(body), /leaked-detail/);
    }
    assert.equal(smtp.messages.length, 0);
  });
}

test("an unreachable WordPress address is reported as unavailable", async () => {
  process.env.WP_URL = "http://127.0.0.1:1";
  const { status, body } = await read(await startMobile(post(mobile())));
  assert.equal(status, 503);
  assert.equal(body.code, "storage_unavailable");
});

test("logs never contain donor details, credentials or upstream messages", async () => {
  smtp.reject = true;
  await startSwift(post(swift()));
  wp.mode = "error";
  await startMobile(post(mobile()));
  assert.ok(logs.length >= 2);
  assert.doesNotMatch(logs.join("\n"), /donor@|Test Donor|test-pass|test-user|leaked-detail/);
});

// ---------------------------------------------------------------- documents

test("PDFs are only produced for stored donations of the same method", async () => {
  const { body } = await read(await startMobile(post(mobile())));
  const ok = await mobilePdf(post({ reference: body.reference, merchantCode: "111", amount: 1 }));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "application/pdf");
  assert.equal(Buffer.from(await ok.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");

  assert.equal((await swiftPdf(post({ reference: body.reference }))).status, 404);
  assert.equal((await mobilePdf(post({ reference: "HV-MM-NOTSTORED1" }))).status, 404);
  assert.equal((await mobilePdf(post({ reference: "../../etc" }))).status, 400);
  wp.mode = "error";
  assert.equal((await mobilePdf(post({ reference: body.reference }))).status, 503);
});

// ---------------------------------------------------------------- staff access

test("staff operations reject missing, wrong and under-privileged tokens", async () => {
  const { id, meta } = record();
  const listReq = (headers) => new Request("http://localhost/api/admin/reconcile/list", { headers });

  for (const headers of [{}, staff("wrong"), { cookie: "hv_admin=wrong" }]) {
    assert.equal((await resend(post({ reference: meta.reference }, headers))).status, 401);
    assert.equal((await update(post({ id, status: "succeeded" }, headers))).status, 401);
    assert.equal((await list(listReq(headers))).status, 401);
  }
  assert.equal((await update(post({ id, status: "succeeded" }, staff(STAFF.read)))).status, 401);
  assert.equal((await update(post({ id, status: "succeeded" }, staff(STAFF.resend)))).status, 401);
  assert.equal((await resend(post({ reference: meta.reference }, staff(STAFF.read)))).status, 401);
  assert.equal((await list(listReq(staff(STAFF.resend)))).status, 401);
  assert.equal(wp.updates + smtp.messages.length, 0);

  assert.equal((await list(listReq(staff(STAFF.read)))).status, 200);
  assert.equal((await list(listReq({ cookie: `a=b; hv_admin=${STAFF.write}` }))).status, 200);
});

test("staff access is closed when no tokens are configured", async () => {
  for (const name of ["RECONCILE_TOKEN", "AUDIT_TOKEN", "AUDITOR_TOKEN"]) process.env[name] = "";
  const { id } = record();
  for (const headers of [{}, staff(""), staff("undefined"), { cookie: "hv_admin=" }]) {
    assert.equal((await update(post({ id, status: "succeeded" }, headers))).status, 401);
  }
});

test("staff can resend to the stored address, including for older records", async () => {
  const { meta } = record({ amount: "20000" });
  const bearer = { authorization: `Bearer ${STAFF.resend}` };

  assert.equal((await resend(post({ reference: meta.reference, email: "other@example.test" }, bearer))).status, 409);
  assert.equal(smtp.messages.length, 0);

  assert.equal((await read(await resend(post({ reference: meta.reference }, bearer)))).body.email, "sent");
  assert.deepEqual(smtp.messages[0].to, [donor]);
  assert.equal((await read(await resend(post({ reference: meta.reference }, bearer)))).body.email, "already_sent");
  assert.equal(smtp.messages.length, 1);
  assert.equal((await read(await resend(post({ reference: meta.reference, force: true }, bearer)))).body.email, "sent");
  assert.equal(smtp.messages.length, 2);
});

test("resend never falls back to a different donation", async () => {
  record({ reference: "HV-MM-1700000000001" }, "HV-MM-1700000000002 lookalike title");
  const res = await resend(post({ reference: "HV-MM-1700000000002" }, staff(STAFF.write)));
  assert.equal(res.status, 404);
  assert.equal(smtp.messages.length, 0);
});

test("resend reports delivery failures and incomplete records", async () => {
  const { meta } = record();
  smtp.reject = true;
  assert.equal((await resend(post({ reference: meta.reference }, staff(STAFF.write)))).status, 502);
  record({ reference: "HV-MM-1700000000009", amount: "" });
  assert.equal((await resend(post({ reference: "HV-MM-1700000000009" }, staff(STAFF.write)))).status, 422);
});

test("reconciling twice changes nothing, and later changes need a correction", async () => {
  const { id } = record();
  const done = { id, status: "succeeded", received_ugx: 20000, bank_tx_ref: "TX1" };
  assert.equal((await read(await update(post(done, staff(STAFF.write))))).body.changed, true);
  assert.equal((await read(await update(post(done, staff(STAFF.write))))).body.changed, false);
  assert.equal(wp.updates, 1);

  assert.equal((await update(post({ ...done, bank_tx_ref: "TX2" }, staff(STAFF.write)))).status, 409);
  assert.equal((await update(post({ id, notes: "Checked" }, staff(STAFF.write)))).status, 200);
  assert.equal((await update(post({ id, bank_tx_ref: "TX2", allowCorrection: true }, staff(STAFF.write)))).status, 200);
});

test("competing reconciliations cannot both succeed", async () => {
  const { id } = record();
  const results = await Promise.all(
    ["TX1", "TX2"].map((tx) => update(post({ id, status: "succeeded", bank_tx_ref: tx }, staff(STAFF.write))))
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
});

test("invalid reconciliation input is rejected", async () => {
  const { id } = record();
  for (const body of [{ status: "succeeded" }, { id: "1/../2", status: "failed" }, { id, status: "paid!" }, { id, received_ugx: -1 }, { id, received_ugx: null }, { id }]) {
    assert.equal((await update(post(body, staff(STAFF.write)))).status, 400);
  }
  assert.equal(wp.updates, 0);
});

test("CSV export keeps existing records and neutralises formulas", async () => {
  record({ notes: '=HYPERLINK("x")' });
  const res = await list(new Request("http://localhost/x?format=csv", { headers: staff(STAFF.read) }));
  const csv = await res.text();
  assert.match(csv, /HV-MM-1700000000000/);
  assert.match(csv, /"'=HYPERLINK/);
  assert.match(res.headers.get("cache-control"), /no-store/);
});

test("staff sign-in sets a protected cookie and only redirects within the site", async () => {
  const form = (values) => new Request("https://clinic.test/api/admin/auth", { method: "POST", body: new URLSearchParams(values) });
  const ok = await adminAuth.POST(form({ token: STAFF.read, redirect: "/lg/admin/reconcile" }));
  assert.equal(ok.headers.get("location"), "https://clinic.test/lg/admin/reconcile");
  assert.match(ok.headers.get("set-cookie"), /HttpOnly/i);
  assert.match(ok.headers.get("set-cookie"), /Secure/i);

  for (const redirect of ["https://evil.test/", "//evil.test", "/\\evil.test", "javascript:alert(1)"]) {
    const res = await adminAuth.POST(form({ token: STAFF.read, redirect }));
    assert.equal(new URL(res.headers.get("location")).origin, "https://clinic.test");
  }
  assert.equal((await adminAuth.POST(form({ token: "wrong" }))).headers.get("set-cookie"), null);
});

// ---------------------------------------------------------------- abuse limits

test("donation requests are limited per address and per recipient", async () => {
  let id = 0;
  const attempt = (ip, extra) =>
    startMobile(post(mobile({ requestId: `request-number-${String(id++).padStart(4, "0")}`, ...extra }), { "x-real-ip": ip }));

  for (let i = 0; i < 5; i++) assert.equal((await attempt(`10.0.0.${i}`)).status, 200);
  assert.equal((await attempt("10.0.0.99", { donorEmail: donor.toUpperCase() })).status, 429);
  assert.equal(smtp.messages.length, 5);

  for (let i = 0; i < 20; i++) assert.equal((await attempt("10.1.1.1", { donorEmail: undefined })).status, 200);
  assert.equal((await attempt("10.1.1.1", { donorEmail: undefined })).status, 429);
  assert.equal((await attempt("10.1.1.2", { donorEmail: undefined })).status, 200);
});

test("staff sign-in attempts are limited", async () => {
  const guess = () => adminAuth.GET(new Request("https://clinic.test/api/admin/auth?token=guess"));
  for (let i = 0; i < 10; i++) assert.equal((await guess()).status, 303);
  assert.equal((await guess()).status, 429);
});

// ---------------------------------------------------------------- production configuration

test("missing settings close the feature and do not reveal which setting is missing", async () => {
  for (const name of ["WP_URL", "WP_BASIC_USER", "WP_BASIC_PASS"]) {
    configure(wp, smtp);
    process.env[name] = "";
    const { status, body } = await read(await startMobile(post(mobile())));
    assert.equal(status, 503);
    assert.doesNotMatch(JSON.stringify(body), /WP_/);
  }
  configure(wp, smtp);
  process.env.SWIFT_ACCOUNT_NUMBER = "";
  assert.equal((await startSwift(post(swift()))).status, 503);
  assert.equal(wp.creates, 0);
});

test("WordPress credentials are not sent over an unencrypted connection", async () => {
  process.env.WP_URL = "http://cms.example.test";
  assert.equal((await startMobile(post(mobile()))).status, 503);
  assert.ok(logs.some((line) => line.includes("configuration_invalid")));
});

test("missing mail settings are reported as an email failure", async () => {
  process.env.FROM_EMAIL = "";
  const { body } = await read(await startMobile(post(mobile())));
  assert.equal(body.email, "failed");
  assert.equal(wp.creates, 1);
});

test("test and internal email endpoints no longer exist", () => {
  for (const route of ["payments/dev/test-intent", "notify/email", "notifications/email/receipt", "payments/mobile-money/email", "payments/swift/email"]) {
    assert.equal(existsSync(new URL(`../app/api/${route}/route.ts`, import.meta.url)), false, route);
  }
});

test("volunteer webhook requires its secret, and is closed without one", async () => {
  const send = (headers) => volunteerWebhook(post({ data: { first_name: "Test", last_name: "Volunteer", email: "v@example.test", interest_area: ["Medical", "Outreach"] } }, headers));
  assert.equal((await send({})).status, 403);
  assert.equal(smtp.messages.length, 0);
  assert.equal((await send({ "x-webhook-secret": "test-webhook-secret" })).status, 200);
  assert.deepEqual(smtp.messages[0].to, ["clinic@example.test"]);
  assert.match(smtp.messages[0].raw, /Interest: Medical, Outreach/);
  process.env.VOLUNTEER_WEBHOOK_SECRET = "";
  assert.equal((await send({})).status, 503);
});

test("volunteer form has no hard-coded production address", async () => {
  process.env.WP_URL = "";
  assert.equal((await volunteerApply(post({ first: "Test" }))).status, 503);
});
