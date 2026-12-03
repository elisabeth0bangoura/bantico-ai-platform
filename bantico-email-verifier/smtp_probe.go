package main

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"net/smtp"
	"net/textproto"
	"regexp"
	"sort"
	"strings"
	"time"
)

type smtpReply struct {
	Code    int    `json:"code,omitempty"`
	Message string `json:"message,omitempty"`
	Outcome string `json:"outcome"`
}
type smtpProbe struct {
	MX        string     `json:"mx,omitempty"`
	Recipient *smtpReply `json:"recipient,omitempty"`
	Control   *smtpReply `json:"control,omitempty"`
	Error     string     `json:"error,omitempty"`
}

// Only explicit mailbox-not-found enhanced codes count as missing. Policy
// failures, generic 550 replies and temporary errors are inconclusive.
var missingMailbox = regexp.MustCompile(`^5\.1\.1(?:\s|$)`)

func recipientReply(err error) smtpReply {
	if err == nil {
		return smtpReply{Outcome: "accepted", Message: "RCPT accepted (2xx)"}
	}
	var reply *textproto.Error
	if errors.As(err, &reply) {
		outcome := "unknown"
		if reply.Code == 550 && missingMailbox.MatchString(strings.TrimSpace(reply.Msg)) {
			outcome = "missing"
		}
		return smtpReply{Code: reply.Code, Message: reply.Msg, Outcome: outcome}
	}
	return smtpReply{Message: err.Error(), Outcome: "unknown"}
}
func probeVerdict(p smtpProbe) (string, string) {
	if p.Recipient == nil {
		return "unknown", "SMTP session could not be established"
	}
	switch p.Recipient.Outcome {
	case "missing":
		return "invalid", "recipient rejected with explicit mailbox-not-found code (550 5.1.1)"
	case "accepted":
		if p.Control != nil {
			switch p.Control.Outcome {
			case "accepted":
				return "catch_all", "recipient and random control address both accepted; mailbox not confirmed"
			case "missing":
				return "accepted", "recipient accepted and random control rejected as nonexistent; delivery not guaranteed"
			}
		}
		return "unknown", "recipient accepted but catch-all probe inconclusive"
	default:
		return "unknown", "recipient check inconclusive; policy rejection or temporary failure possible"
	}
}

// Never dial internal addresses or special-use ranges supplied by a DNS record.
var prohibited = []netip.Prefix{
	netip.MustParsePrefix("100.64.0.0/10"), netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"), netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"), netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"), netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("64:ff9b::/96"), netip.MustParsePrefix("64:ff9b:1::/48"),
	netip.MustParsePrefix("2002::/16"), netip.MustParsePrefix("2001::/32"),
}

func publicIP(a netip.Addr) bool {
	a = a.Unmap()
	if !a.IsGlobalUnicast() || a.IsPrivate() || a.IsLoopback() || a.IsLinkLocalUnicast() {
		return false
	}
	for _, p := range prohibited {
		if p.Contains(a) {
			return false
		}
	}
	return true
}

func checkSMTP(ctx context.Context, address, sender, hello string) smtpProbe {
	var p smtpProbe
	_, domain, ok := strings.Cut(address, "@")
	if !ok || strings.Contains(domain, "@") || domain == "" {
		p.Error = "unsupported address"
		return p
	}
	ctx, cancel := context.WithTimeout(ctx, 35*time.Second)
	defer cancel()
	deadline, _ := ctx.Deadline()
	mx, err := net.DefaultResolver.LookupMX(ctx, domain)
	if err != nil || len(mx) == 0 {
		p.Error = "MX lookup failed or no MX records"
		return p
	}
	sort.SliceStable(mx, func(i, j int) bool { return mx[i].Pref < mx[j].Pref })
	host := strings.TrimSuffix(mx[0].Host, ".")
	if host == "" {
		p.Error = "null MX: domain does not accept mail"
		return p
	}
	p.MX = host
	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		p.Error = "MX address lookup failed"
		return p
	}
	var conn net.Conn
	for _, ip := range ips {
		if !publicIP(ip) {
			continue
		}
		d := net.Dialer{Timeout: 8 * time.Second}
		conn, err = d.DialContext(ctx, "tcp", net.JoinHostPort(ip.String(), "25"))
		if err == nil {
			break
		}
	}
	if conn == nil {
		p.Error = "no reachable public MX address"
		return p
	}
	defer conn.Close()
	_ = conn.SetDeadline(deadline)
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	c, err := smtp.NewClient(conn, host)
	if err != nil {
		p.Error = "SMTP greeting: " + err.Error()
		return p
	}
	defer c.Close()
	if err = c.Hello(hello); err != nil {
		p.Error = "SMTP HELO: " + err.Error()
		return p
	}
	if ok, _ := c.Extension("STARTTLS"); ok {
		if err = c.StartTLS(&tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}); err != nil {
			p.Error = "SMTP TLS: " + err.Error()
			return p
		}
	}
	return probeRecipients(c, p, address, sender, domain)
}

type smtpSession interface {
	Mail(string) error
	Rcpt(string) error
	Reset() error
	Quit() error
}

func probeRecipients(c smtpSession, p smtpProbe, address, sender, domain string) smtpProbe {
	defer c.Quit()
	if err := c.Mail(sender); err != nil {
		p.Error = "SMTP MAIL FROM: " + err.Error()
		return p
	}
	reply := recipientReply(c.Rcpt(address))
	p.Recipient = &reply
	if reply.Outcome != "accepted" {
		return p
	}
	if err := c.Reset(); err != nil {
		p.Error = "SMTP RSET: " + err.Error()
		return p
	}
	if err := c.Mail(sender); err != nil {
		p.Error = "SMTP control MAIL FROM: " + err.Error()
		return p
	}
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		p.Error = fmt.Sprintf("control generation: %v", err)
		return p
	}
	control := recipientReply(c.Rcpt("bantico-check-" + hex.EncodeToString(b) + "@" + domain))
	p.Control = &control
	return p
}
