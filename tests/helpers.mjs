import http from "node:http";
import net from "node:net";

const listen = (server) =>
  new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

const FRESH = () => ({ records: [], locks: new Map(), creates: 0, updates: 0, mode: "ok", delay: 0, nextId: 1 });

/** In-memory stand-in for WordPress with the humble-vessel-donations plugin. */
export async function fakeWordPress() {
  const wp = FRESH();
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = (status, value, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(JSON.stringify(value));
    };
    if (wp.mode === "error") return send(500, { message: "database password leaked-detail" });
    if (wp.mode === "html") return res.end("<!DOCTYPE html><title>Parked domain</title>");

    if (wp.delay) await new Promise((resolve) => setTimeout(resolve, wp.delay));

    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname.includes("/humble-vessel/v1/locks")) {
      if (wp.mode === "no-plugin") return send(404, { code: "rest_no_route" });
      const { name, owner, ttl } = JSON.parse(body);
      const held = wp.locks.get(name);
      if (url.pathname.endsWith("/release")) {
        if (held?.owner === owner) wp.locks.delete(name);
        return send(200, { released: held?.owner === owner });
      }
      const acquired = !held || held.expires <= Date.now();
      if (acquired) wp.locks.set(name, { owner, expires: Date.now() + ttl * 1000 });
      return send(200, { acquired, records_private: wp.mode !== "public-records" });
    }
    if (!url.pathname.includes("/donation-intents")) return send(200, []); // Gallery, stories and pages.
    const id = Number(url.pathname.match(/donation-intents\/(\d+)$/)?.[1]);
    if (id) {
      const record = wp.records.find((r) => r.id === id);
      if (!record) return send(404, { message: "Invalid post ID." });
      if (req.method === "POST") {
        wp.updates++;
        const { meta } = JSON.parse(body);
        if (wp.mode === "drops-email-state") delete meta.email_state;
        Object.assign(record.meta, meta);
      }
      return send(200, record);
    }
    if (req.method === "POST") {
      const { title, meta, status } = JSON.parse(body);
      wp.creates++;
      if (wp.mode === "interrupted") {
        // The post row was written, then WordPress stopped before saving the details.
        wp.add(title, {}, status);
        return send(500, { message: "interrupted" });
      }
      if (wp.mode === "lost-response") {
        wp.add(title, meta, status);
        return req.socket.destroy();
      }
      return send(201, wp.add(title, wp.mode === "drops-meta" ? {} : meta, status));
    }
    const search = url.searchParams.get("search");
    const filters = wp.mode === "no-plugin" ? [] : ["reference", "bank_tx_ref", "method", "status"];
    const found = wp.records.filter(
      (r) =>
        (!search || r.title.rendered.includes(search)) &&
        (url.searchParams.get("status") || "publish").split(",").includes(r.status) &&
        filters.every((key) => {
          const wanted = url.searchParams.get(`hv_${key}`);
          return !wanted || String(r.meta[key] ?? "").toLowerCase() === wanted.toLowerCase();
        })
    );
    const per = Number(url.searchParams.get("per_page"));
    const page = Number(url.searchParams.get("page") || 1);
    send(200, found.slice((page - 1) * per, page * per), {
      "X-WP-Total": found.length,
      "X-WP-TotalPages": Math.ceil(found.length / per),
    });
  });
  wp.add = (title, meta, status = "publish") => {
    const record = { id: wp.nextId++, status, title: { rendered: title }, meta: { ...meta }, date: "2026-01-01T00:00:00" };
    wp.records.push(record);
    return record;
  };
  wp.reset = () => Object.assign(wp, FRESH());
  wp.url = `http://127.0.0.1:${await listen(server)}`;
  wp.close = () => (server.closeAllConnections(), server.close());
  return wp;
}

/** Accepts mail over SMTP and keeps it in memory. Nothing is delivered. */
export async function fakeSmtp() {
  const smtp = { messages: [], reject: false, dropAfterData: false };
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket)).on("error", () => {});
    let buffer = "";
    let message = null;
    const say = (line) => socket.write(`${line}\r\n`);
    say("220 test");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (let end; (end = buffer.indexOf("\r\n")) >= 0; ) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (message?.inData) {
          if (line !== ".") message.raw += `${line}\n`;
          else {
            smtp.messages.push(message);
            message = null;
            if (smtp.dropAfterData) return socket.destroy(); // Accepted, but the reply is lost.
            say("250 stored");
          }
        } else if (/^EHLO/i.test(line)) socket.write("250-test\r\n250 AUTH PLAIN\r\n");
        else if (/^AUTH/i.test(line)) say("235 ok");
        else if (/^MAIL/i.test(line)) {
          message = { from: line.match(/<(.*?)>/)[1], to: [], raw: "" };
          say("250 ok");
        } else if (/^RCPT/i.test(line)) {
          if (smtp.reject) say("550 no such user donor@example.test");
          else {
            message.to.push(line.match(/<(.*?)>/)[1]);
            say("250 ok");
          }
        } else if (/^DATA/i.test(line)) {
          message.inData = true;
          say("354 go");
        } else if (/^QUIT/i.test(line)) socket.end("221 bye\r\n");
        else say("250 ok");
      }
    });
  });
  smtp.port = await listen(server);
  smtp.reset = () => Object.assign(smtp, { messages: [], reject: false, dropAfterData: false });
  smtp.close = () => {
    for (const socket of sockets) socket.destroy();
    server.close();
  };
  return smtp;
}

export const STAFF = { write: "test-reconcile-token", read: "test-audit-token", resend: "test-auditor-token" };

export function configure(wp, smtp) {
  Object.assign(process.env, {
    NODE_ENV: "production",
    WP_URL: wp.url,
    WP_BASIC_USER: "test-user",
    WP_BASIC_PASS: "test pass",
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(smtp.port),
    SMTP_USER: "test-user",
    SMTP_PASS: "test-pass",
    FROM_EMAIL: "clinic@example.test",
    FROM_NAME: "Test Clinic",
    SWIFT_BANK_NAME: "Test Bank",
    SWIFT_BANK_ADDRESS: "1 Test Street",
    SWIFT_SWIFT_BIC: "TESTUGKA",
    SWIFT_ACCOUNT_NUMBER: "000000",
    SWIFT_BENEFICIARY_NAME: "Test Clinic",
    SWIFT_BENEFICIARY_ADDRESS: "2 Test Street",
    RECONCILE_TOKEN: STAFF.write,
    AUDIT_TOKEN: STAFF.read,
    AUDITOR_TOKEN: STAFF.resend,
    VOLUNTEER_WEBHOOK_SECRET: "test-webhook-secret",
  });
}

export const post = (body, headers = {}) =>
  new Request("http://localhost/test", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

export async function read(res) {
  return { status: res.status, body: await res.json() };
}
