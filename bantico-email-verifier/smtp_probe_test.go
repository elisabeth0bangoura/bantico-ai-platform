package main

import (
	"errors"
	"net/netip"
	"net/textproto"
	"strings"
	"testing"
)

func TestRecipientReply(t *testing.T) {
	for _, tc := range []struct {
		err  error
		want string
	}{
		{nil, "accepted"}, {&textproto.Error{Code: 550, Msg: "5.1.1 User unknown"}, "missing"},
		{&textproto.Error{Code: 550, Msg: "5.7.1 Policy rejected"}, "unknown"},
		{&textproto.Error{Code: 550, Msg: "Rejected"}, "unknown"},
		{&textproto.Error{Code: 450, Msg: "4.1.1 retry"}, "unknown"},
		{errors.New("timeout"), "unknown"}} {
		if got := recipientReply(tc.err).Outcome; got != tc.want {
			t.Errorf("%v: got %s want %s", tc.err, got, tc.want)
		}
	}
}
func TestProbeVerdict(t *testing.T) {
	a := smtpReply{Outcome: "accepted"}
	m := smtpReply{Outcome: "missing"}
	u := smtpReply{Outcome: "unknown"}
	for _, tc := range []struct {
		p    smtpProbe
		want string
	}{{smtpProbe{}, "unknown"}, {smtpProbe{Recipient: &a, Control: &m}, "accepted"}, {smtpProbe{Recipient: &a, Control: &a}, "catch_all"}, {smtpProbe{Recipient: &a, Control: &u}, "unknown"}, {smtpProbe{Recipient: &a}, "unknown"}, {smtpProbe{Recipient: &m}, "invalid"}, {smtpProbe{Recipient: &u}, "unknown"}} {
		if got, _ := probeVerdict(tc.p); got != tc.want {
			t.Errorf("got %s want %s", got, tc.want)
		}
	}
}
func TestPublicIP(t *testing.T) {
	for _, s := range []string{"127.0.0.1", "10.0.0.1", "169.254.169.254", "::1", "fc00::1", "100.64.0.1", "::ffff:127.0.0.1", "192.0.2.1"} {
		if publicIP(netip.MustParseAddr(s)) {
			t.Errorf("allowed %s", s)
		}
	}
	if !publicIP(netip.MustParseAddr("8.8.8.8")) {
		t.Error("rejected public IP")
	}
}

type fakeSession struct {
	calls   []string
	replies []error
}

func (f *fakeSession) Mail(s string) error { f.calls = append(f.calls, "MAIL "+s); return nil }
func (f *fakeSession) Rcpt(s string) error {
	f.calls = append(f.calls, "RCPT "+s)
	r := f.replies[0]
	f.replies = f.replies[1:]
	return r
}
func (f *fakeSession) Reset() error { f.calls = append(f.calls, "RSET"); return nil }
func (f *fakeSession) Quit() error  { f.calls = append(f.calls, "QUIT"); return nil }
func TestActualRecipientFirst(t *testing.T) {
	f := &fakeSession{replies: []error{nil, &textproto.Error{Code: 550, Msg: "5.1.1 unknown"}}}
	p := probeRecipients(f, smtpProbe{}, "real@example.com", "sender@example.org", "example.com")
	got, _ := probeVerdict(p)
	if got != "accepted" || len(f.calls) != 6 || f.calls[1] != "RCPT real@example.com" || !strings.HasPrefix(f.calls[4], "RCPT bantico-check-") || f.calls[5] != "QUIT" {
		t.Fatalf("%s %v", got, f.calls)
	}
}
func TestNoControlAfterRejection(t *testing.T) {
	f := &fakeSession{replies: []error{&textproto.Error{Code: 550, Msg: "5.7.1 blocked"}}}
	p := probeRecipients(f, smtpProbe{}, "real@example.com", "sender@example.org", "example.com")
	got, _ := probeVerdict(p)
	if got != "unknown" || len(f.calls) != 3 || p.Control != nil {
		t.Fatalf("%s %v", got, f.calls)
	}
}
