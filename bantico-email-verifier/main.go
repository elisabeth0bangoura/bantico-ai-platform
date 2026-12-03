package main

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"net/mail"
	"os"
	"strings"
	"time"

	emailverifier "github.com/AfterShip/email-verifier"
)

type result struct {
	Email     string                `json:"email"`
	Status    string                `json:"status"`
	Reason    string                `json:"reason"`
	Eligible  bool                  `json:"eligible"`
	CheckedAt time.Time             `json:"checked_at"`
	Details   *emailverifier.Result `json:"details,omitempty"`
	SMTPProbe *smtpProbe            `json:"smtp_probe,omitempty"`
}

func main() {
	key, sender, hello := os.Getenv("VERIFIER_API_KEY"), os.Getenv("SMTP_FROM_EMAIL"), os.Getenv("SMTP_HELO_NAME")
	if len(key) < 24 || sender == "" || hello == "" {
		log.Fatal("Set VERIFIER_API_KEY (24+ characters), SMTP_FROM_EMAIL and SMTP_HELO_NAME")
	}
	addr, err := mail.ParseAddress(sender)
	if err != nil || addr.Address != sender {
		log.Fatal("SMTP_FROM_EMAIL must be a plain email address")
	}
	if strings.ContainsAny(hello, " \r\n\t") || !strings.Contains(hello, ".") {
		log.Fatal("SMTP_HELO_NAME must be your real fully-qualified hostname")
	}
	// One active check at a time; the batch client also spaces checks apart.
	slot := make(chan struct{}, 1)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"status":"ok"}`))
	})
	mux.HandleFunc("POST /verify", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+key)) != 1 {
			http.Error(w, `{"error":"unauthorized"}`, 401)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 4096)
		defer r.Body.Close()
		var req struct {
			Email string `json:"email"`
		}
		dec := json.NewDecoder(r.Body)
		dec.DisallowUnknownFields()
		if err := dec.Decode(&req); err != nil {
			http.Error(w, `{"error":"invalid request"}`, 400)
			return
		}
		if err := dec.Decode(new(any)); !errors.Is(err, io.EOF) {
			http.Error(w, `{"error":"invalid request"}`, 400)
			return
		}
		req.Email = strings.TrimSpace(req.Email)
		if len(req.Email) == 0 || len(req.Email) > 254 || strings.ContainsAny(req.Email, "\r\n\x00") {
			http.Error(w, `{"error":"invalid email input"}`, 400)
			return
		}
		select {
		case slot <- struct{}{}:
			defer func() { <-slot }()
		default:
			w.Header().Set("Retry-After", "5")
			http.Error(w, `{"error":"busy"}`, 429)
			return
		}
		v := emailverifier.NewVerifier().DisableSMTPCheck()
		out := result{Email: req.Email, CheckedAt: time.Now().UTC(), Status: "unknown", Reason: "verification did not complete"}
		data, err := v.Verify(req.Email)
		if data != nil {
			out.Details = data
			switch {
			case !data.Syntax.Valid:
				out.Status, out.Reason = "invalid", "invalid syntax"
			case data.Disposable:
				out.Status, out.Reason = "risky", "disposable email provider"
			case err != nil:
				out.Reason = "basic verification failed; retry later"
			case !data.HasMxRecords:
				out.Reason = "no confirmed MX record"
			default:
				// The Go SMTP client supports ASCII mailbox addresses. Do not
				// guess about internationalized or unusual address formats.
				parsed, parseErr := mail.ParseAddress(req.Email)
				ascii := true
				for _, ch := range req.Email {
					if ch > 127 || ch < 33 {
						ascii = false
					}
				}
				if parseErr != nil || parsed.Address != req.Email || !ascii || strings.Count(req.Email, "@") != 1 {
					out.Reason = "unsupported mailbox format for SMTP probe"
				} else {
					probe := checkSMTP(r.Context(), req.Email, sender, hello)
					out.SMTPProbe = &probe
					out.Status, out.Reason = probeVerdict(probe)
				}
			}
		} else if err != nil {
			out.Reason = "basic verification failed; retry later"
		}
		out.Eligible = out.Status == "accepted" && data != nil && !data.RoleAccount
		json.NewEncoder(w).Encode(out)
	})
	bind := os.Getenv("LISTEN_ADDR")
	if bind == "" {
		bind = "127.0.0.1:8080"
	}
	server := &http.Server{Addr: bind, Handler: mux, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 8192}
	log.Printf("Bantico verifier listening on %s", bind)
	log.Fatal(server.ListenAndServe())
}
