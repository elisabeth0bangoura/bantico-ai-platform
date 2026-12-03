# Bantico Email Verifier
Standalone internal service using the MIT-licensed AfterShip email-verifier v1.5.0 (https://github.com/AfterShip/email-verifier). No paid API or actual message transmission. No changes to the existing Bantico backend. The library is retrieved during the Docker build; source is not vendored.

## Start
1. Copy `.env.example` to `.env`. Choose a random API secret (`openssl rand -hex 32`), a real sender address on a domain you control and a real EHLO hostname. Do not use a customer's warmed outreach mailbox for verification. Keep `.env` private.
2. Check outbound TCP 25 on the host (e.g. `nc -vz -w 5 gmail-smtp-in.l.google.com 25`). If blocked, ask your hosting provider about its approved SMTP policy. Port 587 is not a substitute for direct MX checks.
3. Run `docker compose up --build -d`. The service binds to localhost on port 8080.
4. Check `curl http://127.0.0.1:8080/health` (process health only, not SMTP reachability).

Single check:
```
export VERIFIER_API_KEY='your actual secret'
curl -X POST http://127.0.0.1:8080/verify \
 -H "Authorization: Bearer $VERIFIER_API_KEY" \
 -H 'Content-Type: application/json' \
 -d '{"email":"a-real-address-you-are-authorized-to-check@example.com"}'
```

Bulk: export your lead workbook as CSV (preserve first name, last name, source URL and all other fields). Then:
```
python3 bulk.py contacts.csv verified.csv --email-column 'Work Email'
```
Use the exact CSV column name. Output is written incrementally, preserves original columns, and never overwrites an existing file. Duplicate email addresses in a run reuse the first result. The runner is sequential and spaces checks by at least 3 seconds by default. It never sends email. A network timeout, rate limit or unavailable mailbox result is unknown, not invalid. Use a new output filename to retry unknown rows.

## Meaning of results
- accepted: positive SMTP recipient result and no detected catch-all; not proof of actual delivery or consent. Role accounts are not automatically eligible.
- invalid: syntax invalid.
- catch_all: hold; mailbox cannot be confirmed individually.
- risky: disposable, full or disabled mailbox.
- unknown: DNS/SMTP failed, inconclusive, policy rejection, no MX, or server did not confirm recipient. Do not auto-send.
- missing: no address in CSV.
The classifier deliberately does not convert an ambiguous SMTP rejection into invalid. Keep source validation independent of deliverability and comply with applicable outreach and opt-out requirements.

## Deploy securely
Use only for authorized business-contact verification. Keep the service internal, behind authentication; never expose it publicly. Use a separate isolated worker network, deny outbound access to private, link-local, metadata and internal addresses including DNS-rebinding paths (enforce at egress firewall; application does not implement a safe custom SMTP dialer). Allow only required public DNS and SMTP egress. Add a job queue and per-domain limits before production volume. Use your own legitimate sender identity; respect remote server throttling and policy. SMTP verification can be inaccurate and is not guaranteed to reduce all bounces. AWS may block TCP 25 by default; request an approved restriction removal if needed. No per-email API charges; compute/network hosting costs can still apply.

## Test status
Classifier unit tests and Python syntax checked locally. The Go dependency could not be fetched in the creation environment; the full Go build, Docker build and live SMTP tests have not been performed. Docker build runs unit tests and compiles the service after resolving dependencies. Test using mailboxes you control before deployment. Review upstream releases and pin the resolved image/dependency checksums before production.
