"use strict";
// Local test: fake SMTP server + the real probe and HTTP API. No real mail servers involved.
process.env.SMTP_PORT = "2525"; process.env.API_KEY = "k"; process.env.HELO_HOSTNAME = "verify.test"; process.env.MAIL_FROM = "check@verify.test";
const net = require("node:net");
const assert = require("node:assert");
const V = require("./server.js");
V.CONFIG.apiKey = "k"; V.CONFIG.helo = "verify.test"; V.CONFIG.mailFrom = "check@verify.test"; V.CONFIG.providerGapMs = 0;

// Fake server: alice@ok.test exists, catchall domain accepts all, everything else 550 user unknown.
const fake = net.createServer((s) => {
  s.write("220 fake ESMTP\r\n");
  s.on("data", (d) => {
    for (const line of d.toString().split("\r\n").filter(Boolean)) {
      if (/^EHLO/.test(line)) s.write("250-fake\r\n250 OK\r\n");
      else if (/^MAIL FROM/.test(line)) s.write("250 OK\r\n");
      else if (/^RCPT TO:<(.*)>/.test(line)) {
        const to = line.match(/<(.*)>/)[1];
        if (to.endsWith("@catchall.test") || to === "alice@ok.test") s.write("250 Accepted\r\n");
        else if (to === "grey@ok.test") s.write("451 4.7.1 Greylisted, try later\r\n");
        else if (to === "blocked@ok.test") s.write("550 5.7.1 Client host blocked using Spamhaus\r\n");
        else s.write("550 5.1.1 User unknown\r\n");
      } else if (/^QUIT/.test(line)) { s.write("221 bye\r\n"); s.end(); }
    }
  });
});

(async () => {
  await new Promise((r) => fake.listen(2525, "127.0.0.1", r));
  const probe = (e, d) => V.smtpProbe("127.0.0.1", e, `zz123@${d}`).then(V.interpret);
  assert.strictEqual((await probe("alice@ok.test", "ok.test")).result, "valid");
  assert.strictEqual((await probe("bob@ok.test", "ok.test")).result, "invalid");
  assert.strictEqual((await probe("anyone@catchall.test", "catchall.test")).result, "catch_all");
  assert.strictEqual((await probe("grey@ok.test", "ok.test")).result, "unknown");
  assert.strictEqual((await probe("blocked@ok.test", "ok.test")).reason, "verifier_blocked_by_server");
  // Syntax, disposable and no-MX checks via verifyOne (no SMTP needed).
  assert.strictEqual((await V.verifyOne("not-an-email")).reason, "bad_syntax");
  assert.strictEqual((await V.verifyOne("x@mailinator.com")).reason, "disposable_domain");
  // HTTP API auth + validation
  await new Promise((r) => V.server.listen(18080, r));
  const call = (body, key = "k") => fetch("http://127.0.0.1:18080/verify", { method: "POST", headers: { "x-api-key": key, "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.strictEqual((await call({ emails: ["a@b.co"] }, "wrong")).status, 401);
  assert.strictEqual((await call({})).status, 400);
  const ok = await (await call({ emails: ["bad email"] })).json();
  assert.strictEqual(ok.results[0].result, "invalid");
  console.log("all verifier tests passed");
  V.server.close(); fake.close();
})().catch((e) => { console.error(e); process.exit(1); });
