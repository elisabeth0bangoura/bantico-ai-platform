package main

// A server accepting an RCPT command does not guarantee delivery.
func classify(valid, mx, smtp, catchAll, deliverable, disabled, full, disposable bool, reachable string, failed bool) (string, string) {
	if !valid {
		return "invalid", "invalid syntax"
	}
	if disposable {
		return "risky", "disposable email provider"
	}
	if failed {
		return "unknown", "verification error or temporary failure"
	}
	if !mx {
		return "unknown", "no confirmed MX record"
	}
	if !smtp {
		return "unknown", "SMTP result unavailable"
	}
	if catchAll {
		return "catch_all", "server accepts arbitrary recipients"
	}
	if full {
		return "risky", "mailbox reported full"
	}
	if disabled {
		return "risky", "mailbox reported disabled"
	}
	if deliverable && reachable == "yes" {
		return "accepted", "SMTP accepted recipient; delivery not guaranteed"
	}
	return "unknown", "mailbox could not be confirmed"
}
