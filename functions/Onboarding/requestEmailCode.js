const { onRequest } = require("firebase-functions/v2/https");
const { Resend } = require("resend");

const {
  db,
  RESEND_API_KEY,
  normalizeEmail,
  isValidEmail,
  generateCode,
  getBody,
  ts,
} = require("./shared");

const requestEmailCode = onRequest(
  {
    region: "europe-west3",
    secrets: [RESEND_API_KEY],
    maxInstances: 10,
    invoker: "public",
    cors: true,
  },
  async (req, res) => {
    try {
      if (req.method !== "POST") {
        return res.status(405).json({
          error: "Method not allowed.",
        });
      }

      const body = getBody(req);

      const email = normalizeEmail(
        body.email || "",
      );

      if (!isValidEmail(email)) {
        return res.status(400).json({
          error: "Invalid email.",
        });
      }

      const now = Date.now();

      const ref = db
        .collection("emailOtp")
        .doc(email);

      const snap = await ref.get();

      const prev = snap.exists
        ? snap.data()
        : null;

      if (
        prev &&
        prev.lastSentAtMs &&
        now - prev.lastSentAtMs < 30_000
      ) {
        return res.status(429).json({
          error:
            "Please wait before requesting another code.",
        });
      }

      const code = generateCode();

      await ref.set(
        {
          email,
          code,
          expiresAtMs:
            now +
            10 * 60 * 1000,
          lastSentAtMs: now,
          updatedAt: ts(),
          used: false,
        },
        {
          merge: true,
        },
      );

      const resend =
        new Resend(
          RESEND_API_KEY.value(),
        );

      const sendResult =
        await resend.emails.send({
          from:
            "Bantico <hello@bantico.com>",
          to: email,
          subject:
            "Your Bantico verification code",
          html: `
            <div style="font-family:Arial,sans-serif;padding:24px;color:#111;">
              <div style="font-size:28px;font-weight:700;margin-bottom:18px;">
                Bantico
              </div>

              <div style="font-size:18px;margin-bottom:10px;">
                Verify your email
              </div>

              <div style="font-size:14px;line-height:1.6;color:#555;margin-bottom:22px;">
                Enter this 6-digit code to complete your sign up.
              </div>

              <div style="font-size:42px;font-weight:700;letter-spacing:8px;margin:20px 0;">
                ${code}
              </div>

              <div style="font-size:14px;color:#777;">
                Valid for 10 minutes. Do not share this code.
              </div>
            </div>
          `,
        });

      if (
        sendResult &&
        sendResult.error
      ) {
        console.error(
          "Resend error:",
          sendResult.error,
        );

        return res
          .status(500)
          .json({
            error:
              "Failed to send verification code.",
          });
      }

      return res
        .status(200)
        .json({
          ok: true,
        });
    } catch (err) {
      console.error(
        "requestEmailCode error:",
        err,
      );

      return res
        .status(500)
        .json({
          error:
            "Failed to send code.",
          details:
            err.message,
        });
    }
  },
);

module.exports = {
  requestEmailCode,
};
