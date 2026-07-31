const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { Resend } = require("resend");
const {
  db,
  RESEND_API_KEY,
  ts,
  getFirstName,
  escapeHtml,
} = require("./shared");

const EMAIL_TYPE = "paid_subscription_welcome";
const LOG_PREFIX = "[sendPaidWelcomeEmail]";

function buildWelcomeEmailHtml({ firstName }) {
  const greeting = firstName ? `Hi ${escapeHtml(firstName)},` : "Hi,";
  const logoUrl = "https://app.bantico.com/Bantico_Logo.png";

  return `
    <div style="margin:0;padding:0;background:#ffffff;color:#111111;font-family:Arial,sans-serif;">
      <div style="max-width:560px;margin:0 auto;padding:36px 24px;">
        <div style="margin-bottom:32px;">
          <img
            src="${logoUrl}"
            width="44"
            height="44"
            alt="Bantico"
            style="display:block;border:0;outline:none;text-decoration:none;width:44px;height:44px;"
          />
        </div>

        <div style="font-size:26px;font-weight:700;line-height:1.25;margin-bottom:18px;color:#111111;">
          Welcome to Bantico
        </div>

        <div style="font-size:15px;line-height:1.7;color:#444444;">
          <p style="margin:0 0 16px;">${greeting}</p>

          <p style="margin:0 0 16px;">
            Your account is active.
          </p>

          <p style="margin:0 0 16px;">
            Bantico helps you turn every shared link into intent data.
          </p>

          <p style="margin:0 0 16px;">
            See which leads, investors, partners, posts, emails, ads, and campaigns drive visits, signups, customers, and revenue after the click.
          </p>

          <p style="margin:0 0 24px;">
            You can also track how your brand appears across AI models, so you know whether AI is mentioning your product and whether that visibility turns into real website traffic, signups, or customers.
          </p>

          <div style="margin:28px 0;">
            <a
              href="https://app.bantico.com/dashboard"
              style="display:inline-block;background:#f000c8;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;padding:13px 18px;border-radius:14px;"
            >
              Open Bantico
            </a>
          </div>

          <p style="margin:0 0 12px;">
            Setup docs:<br />
            <a href="https://docs.bantico.com" style="color:#f000c8;text-decoration:none;font-weight:600;">
              https://docs.bantico.com
            </a>
          </p>

          <p style="margin:24px 0 0;">
            If you need help setting it up, just reply to this email.
          </p>

          <p style="margin:28px 0 0;">
            Elisabeth<br />
            Bantico
          </p>
        </div>
      </div>
    </div>
  `;
}

function buildWelcomeEmailText({ firstName }) {
  const greeting = firstName ? `Hi ${firstName},` : "Hi,";

  return `${greeting}

Welcome to Bantico — your account is active.

Bantico helps you turn every shared link into intent data.

See which leads, investors, partners, posts, emails, ads, and campaigns drive visits, signups, customers, and revenue after the click.

You can also track how your brand appears across AI models, so you know whether AI is mentioning your product and whether that visibility turns into real website traffic, signups, or customers.

Open Bantico:
https://app.bantico.com/dashboard

Setup docs:
https://docs.bantico.com

If you need help setting it up, just reply to this email.

Elisabeth
Bantico`;
}

const sendPaidWelcomeEmail = onDocumentWritten(
  {
    region: "europe-west3",
    document: "businesses/{businessId}",
    secrets: [RESEND_API_KEY],
    maxInstances: 10,
  },
  async (event) => {
    const afterSnap = event.data?.after;

    if (!afterSnap?.exists) return;

    const businessId = event.params.businessId;
    const after = afterSnap.data() || {};

    const plan = after.billing?.plan || {};
    const isActive = plan.status === "active" || plan.state === "active";

    if (!isActive) return;

    const email =
      after.email ||
      after.ownerEmail ||
      after.onboarding?.email ||
      after.onboarding?.ownerEmail ||
      null;

    if (!email) {
      console.warn(`${LOG_PREFIX} missing email`, { businessId });
      return;
    }

    const firstName =
      getFirstName(after.ownerName) ||
      getFirstName(after.onboarding?.ownerName) ||
      getFirstName(after.name);

    const businessRef = db.collection("businesses").doc(businessId);
    const lockRef = businessRef.collection("_emailLocks").doc(EMAIL_TYPE);

    const lockCreated = await db.runTransaction(async (tx) => {
      const businessSnap = await tx.get(businessRef);
      const lockSnap = await tx.get(lockRef);

      const data = businessSnap.data() || {};
      const latestPlan = data.billing?.plan || {};

      const latestIsActive =
        latestPlan.status === "active" || latestPlan.state === "active";

      if (!latestIsActive) return false;

      if (data.billing?.welcomeEmailSentAt || data.welcomeEmailSentAt) {
        return false;
      }

      if (lockSnap.exists) {
        const lock = lockSnap.data() || {};

        if (lock.status === "sending" || lock.status === "sent") {
          return false;
        }
      }

      tx.set(
        lockRef,
        {
          type: EMAIL_TYPE,
          status: "sending",
          email,
          planId: latestPlan.id || null,
          stripeSubscriptionId: latestPlan.stripeSubscriptionId || null,
          createdAt: ts(),
          updatedAt: ts(),
        },
        { merge: true }
      );

      tx.set(
        businessRef,
        {
          billing: {
            welcomeEmailStatus: "sending",
            welcomeEmailQueuedAt: ts(),
            welcomeEmailType: EMAIL_TYPE,
          },
          updatedAt: ts(),
        },
        { merge: true }
      );

      return true;
    });

    if (!lockCreated) {
      console.log(`${LOG_PREFIX} skipped duplicate`, { businessId });
      return;
    }

    const resend = new Resend(RESEND_API_KEY.value());

    const result = await resend.emails.send({
      from: "Bantico <hello@bantico.com>",
      to: email,
      subject: "Welcome to Bantico",
      html: buildWelcomeEmailHtml({ firstName }),
      text: buildWelcomeEmailText({ firstName }),
      reply_to: "hello@bantico.com",
    });

    if (result?.error) {
      console.error(`${LOG_PREFIX} Resend error`, result.error);

      await Promise.all([
        lockRef.set(
          {
            status: "failed",
            error: String(result.error.message || result.error),
            failedAt: ts(),
            updatedAt: ts(),
          },
          { merge: true }
        ),
        businessRef.set(
          {
            billing: {
              welcomeEmailStatus: "failed",
              welcomeEmailError: String(result.error.message || result.error),
              welcomeEmailFailedAt: ts(),
              welcomeEmailQueuedAt: null,
            },
            updatedAt: ts(),
          },
          { merge: true }
        ),
      ]);

      return;
    }

    const resendId = result?.data?.id || null;

    await Promise.all([
      lockRef.set(
        {
          status: "sent",
          resendId,
          sentAt: ts(),
          updatedAt: ts(),
        },
        { merge: true }
      ),
      businessRef.set(
        {
          billing: {
            welcomeEmailStatus: "sent",
            welcomeEmailSentAt: ts(),
            welcomeEmailQueuedAt: null,
            welcomeEmailError: null,
            welcomeEmailType: EMAIL_TYPE,
            welcomeEmailResendId: resendId,
          },
          updatedAt: ts(),
        },
        { merge: true }
      ),
    ]);

    console.log(`${LOG_PREFIX} sent`, {
      businessId,
      email,
      resendId,
      planId: plan.id || null,
      internalTest: plan.internalTest === true,
    });
  }
);

module.exports = { sendPaidWelcomeEmail };