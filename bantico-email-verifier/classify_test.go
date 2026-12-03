package main

import "testing"

func TestClassify(t *testing.T) {
	cases := []struct {
		name                                                               string
		valid, mx, smtp, catchAll, deliverable, disabled, full, disposable bool
		reachable                                                          string
		failed                                                             bool
		want                                                               string
	}{
		{"accepted", true, true, true, false, true, false, false, false, "yes", false, "accepted"},
		{"invalid", false, false, false, false, false, false, false, false, "no", false, "invalid"},
		{"catch-all", true, true, true, true, true, false, false, false, "unknown", false, "catch_all"},
		{"timeout", true, true, false, false, false, false, false, false, "unknown", true, "unknown"},
		{"no MX", true, false, false, false, false, false, false, false, "unknown", false, "unknown"},
		{"policy rejection", true, true, true, false, false, false, false, false, "no", false, "unknown"},
		{"full", true, true, true, false, true, false, true, false, "yes", false, "risky"},
		{"disposable", true, true, true, false, true, false, false, true, "yes", false, "risky"},
	}
	for _, c := range cases {
		got, _ := classify(c.valid, c.mx, c.smtp, c.catchAll, c.deliverable, c.disabled, c.full, c.disposable, c.reachable, c.failed)
		if got != c.want {
			t.Errorf("%s: %s != %s", c.name, got, c.want)
		}
	}
}
