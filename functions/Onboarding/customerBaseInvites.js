"use strict";

const {
  createHash,
  randomBytes,
  timingSafeEqual,
} = require("node:crypto");

const {
  getApps,
  initializeApp,
} = require("firebase-admin/app");

const {
  getAuth,
} = require("firebase-admin/auth");

const {
  FieldValue,
  Timestamp,
  getFirestore,
} = require("firebase-admin/firestore");

const {
  defineSecret,
} = require("firebase-functions/params");

const {
  HttpsError,
  onCall,
} = require("firebase-functions/v2/https");

const {
  Resend,
} = require("resend");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();
const adminAuth = getAuth();

const RESEND_API_KEY =
  defineSecret("RESEND_API_KEY");

const APP_URL =
  "https://app.bantico.com";

const INTERNAL_ADMIN_ORGANISATION_ID =
  "LuUuaL9YM31ZVwrbyWpj";

const INTERNAL_ADMIN_WORKSPACE_ID =
  "SqHlkmTgPE0LHIvFOgeB";

const INTERNAL_INVITE_TEST_EMAIL =
  "ebang087@gmail.com";

const INVITE_EXPIRY_MS =
  7 * 24 * 60 * 60 * 1000;

function cleanString(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function normalizeEmail(value) {
  return cleanString(value)
    .toLowerCase();
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
    normalizeEmail(value)
  );
}

function escapeHtml(value) {
  return cleanString(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function hasInternalAdminClaim(authContext) {
  const token =
    authContext &&
    typeof authContext === "object" &&
    authContext.token &&
    typeof authContext.token === "object"
      ? authContext.token
      : {};

  return (
    token.internalAdmin === true ||
    token.internalAccess === true ||
    token.admin === true
  );
}

function hasInternalAccessFlag(data) {
  const source =
    data &&
    typeof data === "object"
      ? data
      : {};

  const billing =
    source.billing &&
    typeof source.billing === "object"
      ? source.billing
      : {};

  return (
    source.internalAccess === true ||
    billing.internalAccess === true
  );
}

async function isInternalBanticoAdmin(
  authContext
) {
  const uid =
    cleanString(
      authContext?.uid
    );

  if (!uid) {
    return false;
  }

  /*
   * First choice: verified Firebase custom claim.
   */
  if (
    hasInternalAdminClaim(
      authContext
    )
  ) {
    return true;
  }

  /*
   * Canonical internal Bantico workspace check.
   *
   * This is deliberately an exact document lookup rather than a
   * collectionGroup query. It cannot accidentally select a customer
   * workspace and it does not require a Firestore collection-group index.
   */
  const organisationRef =
    db
      .collection("Organisation")
      .doc(
        INTERNAL_ADMIN_ORGANISATION_ID
      );

  const workspaceRef =
    organisationRef
      .collection("WorkSpace")
      .doc(
        INTERNAL_ADMIN_WORKSPACE_ID
      );

  const personRef =
    workspaceRef
      .collection("People")
      .doc(uid);

  const [
    organisationSnapshot,
    workspaceSnapshot,
    personSnapshot,
  ] =
    await Promise.all([
      organisationRef.get(),
      workspaceRef.get(),
      personRef.get(),
    ]);

  if (
    !organisationSnapshot.exists ||
    !workspaceSnapshot.exists
  ) {
    return false;
  }

  const organisationData =
    organisationSnapshot.data() || {};

  const workspaceData =
    workspaceSnapshot.data() || {};

  if (
    cleanString(
      organisationData.ownerUid
    ) === uid ||
    cleanString(
      workspaceData.ownerUid
    ) === uid
  ) {
    return true;
  }

  if (!personSnapshot.exists) {
    return false;
  }

  const personData =
    personSnapshot.data() || {};

  const status =
    cleanString(
      personData.status
    ).toLowerCase();

  return (
    personData.active !== false &&
    ![
      "disabled",
      "inactive",
      "removed",
    ].includes(status)
  );
}

function getWorkspaceRef(
  organisationId,
  workspaceId
) {
  return db
    .collection("Organisation")
    .doc(organisationId)
    .collection("WorkSpace")
    .doc(workspaceId);
}

function getInviteId(
  organisationId,
  workspaceId
) {
  return createHash("sha256")
    .update(
      `${organisationId}:${workspaceId}`
    )
    .digest("hex");
}

function hashInviteToken(token) {
  return createHash("sha256")
    .update(token)
    .digest("hex");
}

function tokenMatches(
  suppliedToken,
  storedHash
) {
  const suppliedHash =
    hashInviteToken(
      suppliedToken
    );

  const expected =
    Buffer.from(
      cleanString(storedHash),
      "hex"
    );

  const actual =
    Buffer.from(
      suppliedHash,
      "hex"
    );

  return (
    expected.length === actual.length &&
    expected.length > 0 &&
    timingSafeEqual(
      expected,
      actual
    )
  );
}

function readOwnerProfile(
  workspaceData,
  organisationData
) {
  const workspaceProfile =
    workspaceData?.pendingOwnerProfile &&
    typeof workspaceData.pendingOwnerProfile === "object"
      ? workspaceData.pendingOwnerProfile
      : {};

  const organisationProfile =
    organisationData?.pendingOwnerProfile &&
    typeof organisationData.pendingOwnerProfile === "object"
      ? organisationData.pendingOwnerProfile
      : {};

  const source = {
    ...organisationProfile,
    ...workspaceProfile,
  };

  const firstName =
    cleanString(source.firstName);

  const lastName =
    cleanString(source.lastName);

  const fullName =
    cleanString(source.fullName) ||
    [firstName, lastName]
      .filter(Boolean)
      .join(" ");

  return {
    firstName,
    lastName,
    fullName,
    professionalRole:
      cleanString(
        source.professionalRole
      ),
    professionalRoleLabel:
      cleanString(
        source.professionalRoleLabel
      ),
  };
}

function getCompanyName(
  workspaceData,
  organisationData
) {
  return (
    cleanString(
      workspaceData?.companyName
    ) ||
    cleanString(
      workspaceData?.businessName
    ) ||
    cleanString(
      workspaceData?.workspaceName
    ) ||
    cleanString(
      workspaceData?.name
    ) ||
    cleanString(
      organisationData?.companyName
    ) ||
    cleanString(
      organisationData?.businessName
    ) ||
    cleanString(
      organisationData?.name
    ) ||
    "your workspace"
  );
}

function buildInviteUrl({
  inviteId,
  inviteToken,
}) {
  const params =
    new URLSearchParams({
      inviteId,
      token:
        inviteToken,
    });

  return (
    `${APP_URL}/activate/customer?` +
    params.toString()
  );
}

function buildInviteEmailHtml({
  companyName,
  ownerName,
  inviteUrl,
  isTest = false,
}) {
  const safeCompany =
    escapeHtml(companyName);

  const safeName =
    escapeHtml(ownerName);

  const safeInviteUrl =
    escapeHtml(inviteUrl);

  const greeting =
    safeName
      ? `Hey ${safeName},`
      : "Hey,";

  const preheader =
    isTest
      ? "This is a Bantico customer invitation test."
      : `Your ${safeCompany} dashboard is ready.`;

  const actionLabel =
    isTest
      ? "Open the test activation page"
      : "Open your dashboard";

  const introCopy =
    isTest
      ? `I wanted to send myself the exact invitation experience before using it with customers. This is the same email layout a customer will receive for their ${safeCompany} workspace.`
      : `I’ve set up your ${safeCompany} dashboard so you can see the work I’m doing for you in one place. You don’t need to manage anything manually. I’m handling the outreach and the work on my side.`;

  const secondCopy =
    isTest
      ? `The activation link below is running in safe test mode. It will let me verify the invitation and onboarding flow without changing workspace ownership.`
      : `The dashboard is mainly there so you can follow what’s happening without me constantly sending you DMs and spamming you with updates 😄. I’m sending this invitation to the email address I received from your Stripe payment.`;

  const footerCopy =
    isTest
      ? "This is an internal Bantico test email. No customer workspace ownership will be changed."
      : "You’re receiving this because I created a Bantico dashboard for your customer acquisition work.";

  return `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html dir="ltr" lang="en">
  <head>
    <meta content="width=device-width" name="viewport" />
    <meta content="text/html; charset=UTF-8" http-equiv="Content-Type" />
    <meta name="x-apple-disable-message-reformatting" />
    <meta content="IE=edge" http-equiv="X-UA-Compatible" />
    <meta content="telephone=no,address=no,email=no,date=no,url=no" name="format-detection" />
    <title>${preheader}</title>
  </head>

  <body
    dir="ltr"
    lang="en"
    style="margin:0;padding:0;background:#ffffff;color:#2b2b2d;font-family:Inter,ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif"
  >
    <div
      style="display:none;overflow:hidden;line-height:1px;opacity:0;max-height:0;max-width:0"
      data-skip-in-text="true"
    >
      ${preheader}
    </div>

    <table
      border="0"
      width="100%"
      cellpadding="0"
      cellspacing="0"
      role="presentation"
      align="center"
      style="width:100%;border-collapse:collapse"
    >
      <tbody>
        <tr>
          <td
            align="center"
            style="margin:0;padding:44px 28px 36px"
          >
            <table
              align="left"
              width="100%"
              border="0"
              cellpadding="0"
              cellspacing="0"
              role="presentation"
              style="max-width:600px;width:100%;border-collapse:collapse;color:#2b2b2d"
            >
              <tbody>
                <tr>
                  <td
                    style="margin:0;padding:0;font-size:15px;line-height:24px;font-weight:400"
                  >
                    <p style="margin:0;padding:0">
                      ${greeting}
                    </p>

                    <p style="margin:21px 0 0;padding:0">
                      ${introCopy}
                    </p>

                    <p style="margin:21px 0 0;padding:0">
                      ${secondCopy}
                    </p>

                    <p style="margin:24px 0 0;padding:0">
                      <a
                        href="${safeInviteUrl}"
                        rel="noopener noreferrer"
                        target="_blank"
                        style="display:inline-block;background:#18181B;color:#FFFFFF;text-decoration:none;font-size:14px;line-height:20px;font-weight:600;padding:10px 16px;border-radius:8px"
                      >
                        ${actionLabel}
                      </a>
                    </p>

                    <p style="margin:21px 0 0;padding:0">
                      ${isTest
                        ? "If this opens correctly, the email invitation and activation route are working."
                        : "If anything is unclear or you notice something you want me to change, just reply to this email."}
                    </p>

                    <p style="margin:21px 0 0;padding:0">
                      Elisabeth
                    </p>

                    <p
                      style="margin:42px 0 0;padding:0;font-size:12px;line-height:18px;color:#9CA3AF;text-align:left"
                    >
                      ${footerCopy}
                      <br />
                      <span style="color:#4966CE">Bantico</span>, 20 Wenlock Road, London N1 7GU, England
                    </p>
                  </td>
                </tr>
              </tbody>
            </table>
          </td>
        </tr>
      </tbody>
    </table>
  </body>
</html>`;
}

async function restoreInviteAfterSendFailure({
  inviteRef,
  previousInviteSnapshot,
}) {
  try {
    if (previousInviteSnapshot?.exists) {
      await inviteRef.set(
        previousInviteSnapshot.data() || {},
        { merge: false }
      );
    } else {
      await inviteRef.delete();
    }
  } catch (restoreError) {
    console.error(
      "[sendCustomerBaseInviteEmail] Could not restore prior invite after send failure:",
      restoreError
    );
  }
}

const sendCustomerBaseInviteEmail =
  onCall(
    {
      region:
        "europe-west3",
      timeoutSeconds:
        60,
      memory:
        "256MiB",
      maxInstances:
        20,
      secrets: [
        RESEND_API_KEY,
      ],
    },
    async (request) => {
      if (!request.auth) {
        throw new HttpsError(
          "unauthenticated",
          "You must be signed in."
        );
      }

      let internalAdmin = false;

      try {
        internalAdmin =
          await isInternalBanticoAdmin(
            request.auth
          );
      } catch (error) {
        const message =
          cleanString(
            error?.message
          ) ||
          String(error);

        console.error(
          "[sendCustomerBaseInviteEmail] internal-admin verification failed:",
          message
        );

        throw new HttpsError(
          "internal",
          `Could not verify Bantico internal access: ${message}`,
          {
            stage:
              "internal_admin_verification",
            originalError:
              message,
          }
        );
      }

      if (!internalAdmin) {
        throw new HttpsError(
          "permission-denied",
          "Only Bantico internal admins can send customer invitations."
        );
      }

      const data =
        request.data &&
        typeof request.data ===
          "object"
          ? request.data
          : {};

      const organisationId =
        cleanString(
          data.organisationId ||
          data.organizationId
        );

      const workspaceId =
        cleanString(
          data.workspaceId ||
          data.workSpaceId
        );

      const testOnly =
        data.testOnly === true;

      if (
        !organisationId ||
        !workspaceId
      ) {
        throw new HttpsError(
          "invalid-argument",
          "organisationId and workspaceId are required."
        );
      }

      const organisationRef =
        db
          .collection("Organisation")
          .doc(organisationId);

      const workspaceRef =
        getWorkspaceRef(
          organisationId,
          workspaceId
        );

      const [
        organisationSnapshot,
        workspaceSnapshot,
      ] =
        await Promise.all([
          organisationRef.get(),
          workspaceRef.get(),
        ]);

      if (
        !organisationSnapshot.exists ||
        !workspaceSnapshot.exists
      ) {
        throw new HttpsError(
          "not-found",
          "The customer organisation or workspace could not be found."
        );
      }

      const organisationData =
        organisationSnapshot.data() || {};

      const workspaceData =
        workspaceSnapshot.data() || {};

      const ownerEmail =
        testOnly
          ? INTERNAL_INVITE_TEST_EMAIL
          : normalizeEmail(
              workspaceData.pendingOwnerEmail ||
              organisationData.pendingOwnerEmail ||
              workspaceData.ownerEmail ||
              organisationData.ownerEmail
            );

      if (!isValidEmail(ownerEmail)) {
        throw new HttpsError(
          "failed-precondition",
          "This customer base does not have a valid owner email."
        );
      }

      const workspaceOnboarding =
        workspaceData.customerOnboarding &&
        typeof workspaceData.customerOnboarding ===
          "object"
          ? workspaceData.customerOnboarding
          : {};

      const organisationOnboarding =
        organisationData.customerOnboarding &&
        typeof organisationData.customerOnboarding ===
          "object"
          ? organisationData.customerOnboarding
          : {};

      const existingOwnerUid =
        cleanString(
          workspaceData.ownerUid ||
          organisationData.ownerUid
        );

      const awaitingOwnerClaim =
        workspaceOnboarding
          .awaitingOwnerClaim !== false &&
        organisationOnboarding
          .awaitingOwnerClaim !== false;

      const isAlreadyClaimed =
        !testOnly &&
        Boolean(existingOwnerUid) &&
        !awaitingOwnerClaim;

      const companyName =
        getCompanyName(
          workspaceData,
          organisationData
        );

      const ownerProfile =
        readOwnerProfile(
          workspaceData,
          organisationData
        );

      /*
       * Resend access email for an already-claimed customer.
       *
       * Do NOT move the workspace back into pending onboarding and do NOT
       * change ownerUid. We simply rotate the invite token and send a fresh
       * dashboard link. claimCustomerBaseInvite already knows how to handle a
       * claimed invite by minting a new Firebase custom token for the existing
       * owner after validating this token.
       */
      if (isAlreadyClaimed) {
        let claimedUserRecord;

        try {
          claimedUserRecord =
            await adminAuth.getUser(
              existingOwnerUid
            );
        } catch (error) {
          throw new HttpsError(
            "failed-precondition",
            "The Firebase account for this customer workspace could not be found.",
            {
              originalError:
                error?.message ||
                String(error),
            }
          );
        }

        if (
          normalizeEmail(
            claimedUserRecord.email
          ) !== ownerEmail
        ) {
          throw new HttpsError(
            "failed-precondition",
            "The active workspace owner no longer matches this customer email."
          );
        }

        const inviteId =
          getInviteId(
            organisationId,
            workspaceId
          );

        const inviteRef =
          db
            .collection(
              "CustomerBaseInvites"
            )
            .doc(inviteId);

        const previousInviteSnapshot =
          await inviteRef.get();

        const inviteToken =
          randomBytes(32)
            .toString("base64url");

        const tokenHash =
          hashInviteToken(
            inviteToken
          );

        const expiresAtMs =
          Date.now() +
          INVITE_EXPIRY_MS;

        const inviteUrl =
          buildInviteUrl({
            inviteId,
            inviteToken,
          });

        await inviteRef.set(
          {
            id:
              inviteId,
            organisationId,
            workspaceId,
            email:
              ownerEmail,
            companyName,
            ownerProfile,
            invitedUserUid:
              existingOwnerUid,
            claimedByUid:
              existingOwnerUid,
            tokenHash,
            status:
              "claimed",
            expiresAt:
              Timestamp.fromMillis(
                expiresAtMs
              ),
            expiresAtMs,
            createdByUid:
              request.auth.uid,
            updatedAt:
              FieldValue
                .serverTimestamp(),
            createdAt:
              previousInviteSnapshot.exists
                ? previousInviteSnapshot
                    .data()
                    ?.createdAt ||
                  FieldValue
                    .serverTimestamp()
                : FieldValue
                    .serverTimestamp(),
            sendCount:
              Number(
                previousInviteSnapshot
                  .data()
                  ?.sendCount ||
                0
              ) + 1,
          },
          {
            merge:
              false,
          }
        );

        const resendApiKey =
          RESEND_API_KEY.value();

        if (!resendApiKey) {
          await restoreInviteAfterSendFailure({
            inviteRef,
            previousInviteSnapshot,
          });

          throw new HttpsError(
            "failed-precondition",
            "RESEND_API_KEY is not configured."
          );
        }

        const resend =
          new Resend(
            resendApiKey
          );

        const ownerName =
          ownerProfile.firstName ||
          ownerProfile.fullName;

        let resendResult;

        try {
          resendResult =
            await resend.emails.send({
              from:
                "Bantico <hello@bantico.com>",
              to: [
                ownerEmail,
              ],
              subject:
                `Your ${companyName} dashboard is ready`,
              html:
                buildInviteEmailHtml({
                  companyName,
                  ownerName,
                  inviteUrl,
                }),
              text:
`${ownerName ? `Hi ${ownerName},\n\n` : ""}Here is a fresh link to your ${companyName} dashboard.

Open your dashboard:
${inviteUrl}

If the previous link did not work, please use this new one instead.

If anything is unclear, just reply to this email.

Elisabeth`,
            });
        } catch (error) {
          await restoreInviteAfterSendFailure({
            inviteRef,
            previousInviteSnapshot,
          });

          throw new HttpsError(
            "internal",
            "Could not resend the customer invitation email.",
            {
              originalError:
                error?.message ||
                String(error),
            }
          );
        }

        if (resendResult?.error) {
          await restoreInviteAfterSendFailure({
            inviteRef,
            previousInviteSnapshot,
          });

          throw new HttpsError(
            "internal",
            "Could not resend the customer invitation email.",
            {
              originalError:
                resendResult.error
                  .message ||
                JSON.stringify(
                  resendResult.error
                ),
            }
          );
        }

        await inviteRef.set(
          {
            resendId:
              resendResult?.data
                ?.id ||
              null,
            emailedAt:
              FieldValue
                .serverTimestamp(),
            updatedAt:
              FieldValue
                .serverTimestamp(),
          },
          {
            merge:
              true,
          }
        );

        return {
          success:
            true,
          resent:
            true,
          alreadyClaimed:
            true,
          inviteId,
          organisationId,
          workspaceId,
          email:
            ownerEmail,
          uid:
            existingOwnerUid,
          inviteStatus:
            "claimed",
          expiresAtMs,
        };
      }

      let invitedUserRecord =
        null;

      if (!testOnly) {
        try {
          invitedUserRecord =
            await adminAuth
              .getUserByEmail(
                ownerEmail
              );
        } catch (error) {
          if (
            error?.code !==
            "auth/user-not-found"
          ) {
            throw new HttpsError(
              "internal",
              "Could not verify the customer Firebase account.",
              {
                stage:
                  "firebase_user_lookup",
                originalError:
                  error?.message ||
                  String(error),
              }
            );
          }

          try {
            invitedUserRecord =
              await adminAuth
                .createUser({
                  email:
                    ownerEmail,
                  emailVerified:
                    false,
                  displayName:
                    ownerProfile.fullName ||
                    undefined,
                });
          } catch (createError) {
            throw new HttpsError(
              "internal",
              "Could not create the customer Firebase account.",
              {
                stage:
                  "firebase_user_create",
                originalError:
                  createError?.message ||
                  String(
                    createError
                  ),
              }
            );
          }
        }

        if (
          ownerProfile.fullName &&
          !invitedUserRecord
            ?.displayName
        ) {
          try {
            invitedUserRecord =
              await adminAuth
                .updateUser(
                  invitedUserRecord.uid,
                  {
                    displayName:
                      ownerProfile.fullName,
                  }
                );
          } catch (updateError) {
            console.error(
              "[sendCustomerBaseInviteEmail] Could not add display name to customer Auth user:",
              updateError
            );
          }
        }

        const invitedUid =
          cleanString(
            invitedUserRecord?.uid
          );

        if (!invitedUid) {
          throw new HttpsError(
            "internal",
            "Firebase did not return a customer user ID."
          );
        }

        const personRef =
          workspaceRef
            .collection("People")
            .doc(invitedUid);

        try {
          await db.runTransaction(
            async (
              transaction
            ) => {
              const [
                freshOrganisationSnapshot,
                freshWorkspaceSnapshot,
                personSnapshot,
              ] =
                await Promise.all([
                  transaction.get(
                    organisationRef
                  ),
                  transaction.get(
                    workspaceRef
                  ),
                  transaction.get(
                    personRef
                  ),
                ]);

              if (
                !freshOrganisationSnapshot.exists ||
                !freshWorkspaceSnapshot.exists
              ) {
                throw new HttpsError(
                  "not-found",
                  "The existing customer workspace no longer exists."
                );
              }

              const freshOrganisation =
                freshOrganisationSnapshot
                  .data() || {};

              const freshWorkspace =
                freshWorkspaceSnapshot
                  .data() || {};

              const freshExpectedEmail =
                normalizeEmail(
                  freshWorkspace
                    .pendingOwnerEmail ||
                  freshOrganisation
                    .pendingOwnerEmail ||
                  freshWorkspace
                    .ownerEmail ||
                  freshOrganisation
                    .ownerEmail
                );

              if (
                freshExpectedEmail !==
                ownerEmail
              ) {
                throw new HttpsError(
                  "failed-precondition",
                  "The customer owner email changed before the invitation was sent."
                );
              }

              const freshOwnerUid =
                cleanString(
                  freshWorkspace
                    .ownerUid ||
                  freshOrganisation
                    .ownerUid
                );

              const freshWorkspaceOnboarding =
                freshWorkspace
                  .customerOnboarding &&
                typeof freshWorkspace
                  .customerOnboarding ===
                    "object"
                  ? freshWorkspace
                      .customerOnboarding
                  : {};

              const freshOrganisationOnboarding =
                freshOrganisation
                  .customerOnboarding &&
                typeof freshOrganisation
                  .customerOnboarding ===
                    "object"
                  ? freshOrganisation
                      .customerOnboarding
                  : {};

              const freshAwaitingOwnerClaim =
                freshWorkspaceOnboarding
                  .awaitingOwnerClaim !==
                    false &&
                freshOrganisationOnboarding
                  .awaitingOwnerClaim !==
                    false;

              if (
                freshOwnerUid &&
                (
                  freshOwnerUid !==
                    invitedUid ||
                  !freshAwaitingOwnerClaim
                )
              ) {
                throw new HttpsError(
                  "failed-precondition",
                  "This customer base already has an active owner."
                );
              }

              const freshPendingOwnerUid =
                cleanString(
                  freshWorkspace
                    .pendingOwnerUid ||
                  freshOrganisation
                    .pendingOwnerUid
                );

              if (
                freshPendingOwnerUid &&
                freshPendingOwnerUid !==
                  invitedUid
              ) {
                throw new HttpsError(
                  "failed-precondition",
                  "This customer workspace is already assigned to a different pending owner."
                );
              }

              const invitedPerson = {
                id:
                  invitedUid,
                personId:
                  invitedUid,
                uid:
                  invitedUid,
                organisationId,
                workspaceId,
                firstName:
                  ownerProfile
                    .firstName,
                lastName:
                  ownerProfile
                    .lastName,
                fullName:
                  ownerProfile
                    .fullName,
                email:
                  ownerEmail,
                role:
                  "owner",
                isOwner:
                  true,
                active:
                  false,
                status:
                  "invited",
                inviteStatus:
                  "pending",
                customerAccessStatus:
                  "pending",
                professionalRole:
                  ownerProfile
                    .professionalRole,
                professionalRoleLabel:
                  ownerProfile
                    .professionalRoleLabel,
                profileType:
                  "none",
                updatedAt:
                  FieldValue
                    .serverTimestamp(),
              };

              if (
                !personSnapshot.exists
              ) {
                invitedPerson.createdAt =
                  FieldValue
                    .serverTimestamp();
              }

              transaction.set(
                personRef,
                invitedPerson,
                {
                  merge:
                    true,
                }
              );

              const pendingOwnerUpdate = {
                pendingOwnerUid:
                  invitedUid,
                pendingOwnerEmail:
                  ownerEmail,
                "customerOnboarding.pendingOwnerUid":
                  invitedUid,
                "customerOnboarding.invitedUserUid":
                  invitedUid,
                "customerOnboarding.awaitingOwnerClaim":
                  true,
                "customerOnboarding.customerAccessStatus":
                  "pending",
                updatedAt:
                  FieldValue
                    .serverTimestamp(),
              };

              transaction.update(
                organisationRef,
                pendingOwnerUpdate
              );

              transaction.update(
                workspaceRef,
                pendingOwnerUpdate
              );
            }
          );
        } catch (error) {
          if (
            error instanceof
              HttpsError
          ) {
            throw error;
          }

          throw new HttpsError(
            "internal",
            "Could not assign the Firebase customer user to the existing workspace.",
            {
              stage:
                "pending_workspace_assignment",
              originalError:
                error?.message ||
                String(error),
            }
          );
        }
      }

      if (testOnly) {
        /*
         * Internal email-preview mode.
         *
         * Only an internal-access Bantico Organisation/WorkSpace can use it.
         * It sends the real invitation email layout to the workspace owner,
         * but it does NOT create an invite, change ownerUid, or touch
         * customerOnboarding.
         */
        if (
          organisationId !==
            INTERNAL_ADMIN_ORGANISATION_ID ||
          workspaceId !==
            INTERNAL_ADMIN_WORKSPACE_ID
        ) {
          throw new HttpsError(
            "permission-denied",
            "Test invitations are only available for the Bantico internal workspace."
          );
        }

        const resendApiKey =
          RESEND_API_KEY.value();

        if (!resendApiKey) {
          throw new HttpsError(
            "failed-precondition",
            "RESEND_API_KEY is not configured."
          );
        }

        const resend =
          new Resend(
            resendApiKey
          );

        const ownerName =
          ownerProfile.firstName ||
          ownerProfile.fullName;

        const testUrl =
          `${APP_URL}/activate/customer?test=1`;

        let testResult;

        try {
          testResult =
            await resend.emails.send({
              from:
                "Bantico <hello@bantico.com>",
              to: [
                INTERNAL_INVITE_TEST_EMAIL,
              ],
              subject:
                `Your ${companyName} dashboard is ready`,
              html:
                buildInviteEmailHtml({
                  companyName,
                  ownerName,
                  inviteUrl:
                    testUrl,
                  /*
                   * Safe preview mode must look exactly like the real
                   * customer email. Only the URL remains test-only.
                   */
                  isTest:
                    false,
                }),
              text:
`${ownerName ? `Hi ${ownerName},\n\n` : ""}I’ve set up your ${companyName} dashboard so you can see the work I’m doing for you in one place.

You don’t need to manage anything manually — I’m handling the outreach and the work on my side. The dashboard is mainly there so you can follow what’s happening without me constantly sending you DMs and spamming you with updates 😄

I’m sending this invitation to the email address I received from your Stripe payment.

Open your dashboard:
${testUrl}

If anything is unclear or you notice something you want me to change, just reply to this email.

Elisabeth`,
            });
        } catch (error) {
          const providerMessage =
            cleanString(
              error?.message
            ) ||
            String(error);

          console.error(
            "[sendCustomerBaseInviteEmail] test Resend request failed:",
            providerMessage
          );

          throw new HttpsError(
            "internal",
            `Resend could not send the test invitation: ${providerMessage}`,
            {
              stage:
                "resend_request",
              originalError:
                providerMessage,
            }
          );
        }

        if (testResult?.error) {
          const providerMessage =
            cleanString(
              testResult.error
                .message
            ) ||
            JSON.stringify(
              testResult.error
            );

          console.error(
            "[sendCustomerBaseInviteEmail] test Resend response error:",
            providerMessage
          );

          throw new HttpsError(
            "internal",
            `Resend could not send the test invitation: ${providerMessage}`,
            {
              stage:
                "resend_response",
              originalError:
                providerMessage,
            }
          );
        }

        return {
          success:
            true,
          testOnly:
            true,
          organisationId,
          workspaceId,
          email:
            INTERNAL_INVITE_TEST_EMAIL,
          inviteStatus:
            "test_sent",
        };
      }

      const inviteId =
        getInviteId(
          organisationId,
          workspaceId
        );

      const inviteRef =
        db
          .collection(
            "CustomerBaseInvites"
          )
          .doc(inviteId);

      const previousInviteSnapshot =
        await inviteRef.get();

      const inviteToken =
        randomBytes(32)
          .toString("base64url");

      const tokenHash =
        hashInviteToken(
          inviteToken
        );

      const expiresAtMs =
        Date.now() +
        INVITE_EXPIRY_MS;

      const inviteUrl =
        buildInviteUrl({
          inviteId,
          inviteToken,
        });

      /*
       * Write only the token HASH before sending. The raw token exists only
       * in the email URL. A resend rotates the token and invalidates old links.
       */
      await inviteRef.set(
        {
          id:
            inviteId,
          organisationId,
          workspaceId,
          email:
            ownerEmail,
          companyName,
          ownerProfile,
          invitedUserUid:
            cleanString(
              invitedUserRecord?.uid
            ),
          tokenHash,
          status:
            "sending",
          expiresAt:
            Timestamp.fromMillis(
              expiresAtMs
            ),
          expiresAtMs,
          createdByUid:
            request.auth.uid,
          updatedAt:
            FieldValue
              .serverTimestamp(),
          createdAt:
            previousInviteSnapshot.exists
              ? previousInviteSnapshot
                  .data()
                  ?.createdAt ||
                FieldValue
                  .serverTimestamp()
              : FieldValue
                  .serverTimestamp(),
          sendCount:
            Number(
              previousInviteSnapshot
                .data()
                ?.sendCount ||
              0
            ) + 1,
        },
        {
          merge:
            false,
        }
      );

      const resendApiKey =
        RESEND_API_KEY.value();

      if (!resendApiKey) {
        await restoreInviteAfterSendFailure({
          inviteRef,
          previousInviteSnapshot,
        });

        throw new HttpsError(
          "failed-precondition",
          "RESEND_API_KEY is not configured."
        );
      }

      const resend =
        new Resend(
          resendApiKey
        );

      const ownerName =
        ownerProfile.firstName ||
        ownerProfile.fullName;

      let resendResult;

      try {
        resendResult =
          await resend.emails.send({
            from:
              "Bantico <hello@bantico.com>",
            to: [
              ownerEmail,
            ],
            subject:
              `Your ${companyName} dashboard is ready`,
            html:
              buildInviteEmailHtml({
                companyName,
                ownerName,
                inviteUrl,
              }),
            text:
`${ownerName ? `Hi ${ownerName},\n\n` : ""}I’ve set up your ${companyName} dashboard so you can see the work I’m doing for you in one place.

You don’t need to manage anything manually — I’m handling the outreach and the work on my side. The dashboard is mainly there so you can follow what’s happening without me constantly sending you DMs and spamming you with updates 😄

I’m sending this invitation to the email address I received from your Stripe payment.

Open your dashboard:
${inviteUrl}

If anything is unclear or you notice something you want me to change, just reply to this email.

Elisabeth`,
          });
      } catch (error) {
        await restoreInviteAfterSendFailure({
          inviteRef,
          previousInviteSnapshot,
        });

        throw new HttpsError(
          "internal",
          "Could not send the customer invitation email.",
          {
            originalError:
              error?.message ||
              String(error),
          }
        );
      }

      if (resendResult?.error) {
        await restoreInviteAfterSendFailure({
          inviteRef,
          previousInviteSnapshot,
        });

        throw new HttpsError(
          "internal",
          "Could not send the customer invitation email.",
          {
            originalError:
              resendResult.error
                .message ||
              JSON.stringify(
                resendResult.error
              ),
          }
        );
      }

      const updateBatch =
        db.batch();

      updateBatch.update(
        inviteRef,
        {
          status:
            "sent",
          resendId:
            resendResult?.data
              ?.id ||
            null,
          emailedAt:
            FieldValue
              .serverTimestamp(),
          updatedAt:
            FieldValue
              .serverTimestamp(),
        }
      );

      const onboardingUpdate = {
        "customerOnboarding.inviteStatus":
          "sent",
        "customerOnboarding.inviteId":
          inviteId,
        "customerOnboarding.inviteSentAt":
          FieldValue
            .serverTimestamp(),
        "customerOnboarding.awaitingOwnerClaim":
          true,
        "customerOnboarding.customerAccessStatus":
          "pending",
      };

      updateBatch.update(
        organisationRef,
        onboardingUpdate
      );

      updateBatch.update(
        workspaceRef,
        onboardingUpdate
      );

      await updateBatch.commit();

      return {
        success:
          true,
        inviteId,
        organisationId,
        workspaceId,
        email:
          ownerEmail,
        uid:
          cleanString(
            invitedUserRecord?.uid
          ),
        inviteStatus:
          "sent",
        expiresAtMs,
      };
    }
  );

const claimCustomerBaseInvite =
  onCall(
    {
      region:
        "europe-west3",
      timeoutSeconds:
        60,
      memory:
        "256MiB",
      maxInstances:
        50,
    },
    async (request) => {
      const data =
        request.data &&
        typeof request.data ===
          "object"
          ? request.data
          : {};

      const inviteId =
        cleanString(
          data.inviteId
        );

      const inviteToken =
        cleanString(
          data.token
        );

      if (
        !inviteId ||
        !inviteToken
      ) {
        throw new HttpsError(
          "invalid-argument",
          "This customer invitation link is invalid."
        );
      }

      const inviteRef =
        db
          .collection(
            "CustomerBaseInvites"
          )
          .doc(inviteId);

      const inviteSnapshot =
        await inviteRef.get();

      if (!inviteSnapshot.exists) {
        throw new HttpsError(
          "not-found",
          "This customer invitation could not be found."
        );
      }

      const invite =
        inviteSnapshot.data() || {};

      const status =
        cleanString(
          invite.status
        ).toLowerCase();

      if (
        status !== "sent" &&
        status !== "sending" &&
        status !== "claimed"
      ) {
        throw new HttpsError(
          "failed-precondition",
          "This invitation is not active."
        );
      }

      const expiresAtMs =
        Number(
          invite.expiresAtMs
        ) || 0;

      if (
        !expiresAtMs ||
        Date.now() >
          expiresAtMs
      ) {
        throw new HttpsError(
          "deadline-exceeded",
          "This invitation has expired. Ask Bantico to send a new invitation."
        );
      }

      if (
        !tokenMatches(
          inviteToken,
          invite.tokenHash
        )
      ) {
        throw new HttpsError(
          "permission-denied",
          "This invitation link is invalid."
        );
      }

      const organisationId =
        cleanString(
          invite.organisationId
        );

      const workspaceId =
        cleanString(
          invite.workspaceId
        );

      const email =
        normalizeEmail(
          invite.email
        );

      if (
        !organisationId ||
        !workspaceId ||
        !isValidEmail(email)
      ) {
        throw new HttpsError(
          "failed-precondition",
          "This invitation is missing its customer workspace information."
        );
      }

      const organisationRef =
        db
          .collection("Organisation")
          .doc(organisationId);

      const workspaceRef =
        getWorkspaceRef(
          organisationId,
          workspaceId
        );

      const [
        organisationSnapshot,
        workspaceSnapshot,
      ] =
        await Promise.all([
          organisationRef.get(),
          workspaceRef.get(),
        ]);

      if (
        !organisationSnapshot.exists ||
        !workspaceSnapshot.exists
      ) {
        throw new HttpsError(
          "not-found",
          "The customer workspace no longer exists."
        );
      }

      const organisationData =
        organisationSnapshot.data() || {};

      const workspaceData =
        workspaceSnapshot.data() || {};

      const expectedEmail =
        normalizeEmail(
          workspaceData.pendingOwnerEmail ||
          organisationData.pendingOwnerEmail ||
          workspaceData.ownerEmail ||
          organisationData.ownerEmail
        );

      if (
        !expectedEmail ||
        expectedEmail !== email
      ) {
        throw new HttpsError(
          "failed-precondition",
          "This invitation no longer matches the customer owner email."
        );
      }

      /*
       * If this invitation was already claimed successfully, allow the same
       * still-valid invitation URL to restore the customer's Firebase session.
       *
       * This is intentionally limited to the exact user already assigned to
       * this invitation and the exact existing Organisation / WorkSpace.
       * The token has already been verified above and remains valid only until
       * the invitation expires or a resend rotates it.
       */
      if (status === "claimed") {
        const claimedUid =
          cleanString(
            invite.claimedByUid ||
            invite.invitedUserUid ||
            workspaceData.ownerUid ||
            organisationData.ownerUid
          );

        if (!claimedUid) {
          throw new HttpsError(
            "failed-precondition",
            "This claimed invitation does not have an assigned customer user."
          );
        }

        let claimedUserRecord;

        try {
          claimedUserRecord =
            await adminAuth.getUser(
              claimedUid
            );
        } catch (error) {
          throw new HttpsError(
            "failed-precondition",
            "The Firebase account for this claimed invitation could not be found.",
            {
              originalError:
                error?.message ||
                String(error),
            }
          );
        }

        if (
          normalizeEmail(
            claimedUserRecord.email
          ) !== email
        ) {
          throw new HttpsError(
            "failed-precondition",
            "The claimed Firebase account no longer matches this customer email."
          );
        }

        const customToken =
          await adminAuth
            .createCustomToken(
              claimedUid,
              {
                organisationId,
                workspaceId,
                role:
                  "owner",
              }
            );

        return {
          success:
            true,
          alreadyClaimed:
            true,
          customToken,
          uid:
            claimedUid,
          email,
          organisationId,
          workspaceId,
          ownerProfile: {
            ...readOwnerProfile(
              workspaceData,
              organisationData
            ),
            email,
            role:
              "owner",
          },
          next:
            "/signup/connect-reddit",
        };
      }

      const existingOwnerUid =
        cleanString(
          workspaceData.ownerUid ||
          organisationData.ownerUid
        );

      const pendingOwnerUid =
        cleanString(
          workspaceData.pendingOwnerUid ||
          organisationData.pendingOwnerUid ||
          invite.invitedUserUid
        );

      const workspaceOnboarding =
        workspaceData.customerOnboarding &&
        typeof workspaceData.customerOnboarding ===
          "object"
          ? workspaceData.customerOnboarding
          : {};

      const organisationOnboarding =
        organisationData.customerOnboarding &&
        typeof organisationData.customerOnboarding ===
          "object"
          ? organisationData.customerOnboarding
          : {};

      const awaitingOwnerClaim =
        workspaceOnboarding
          .awaitingOwnerClaim !== false &&
        organisationOnboarding
          .awaitingOwnerClaim !== false;

      if (
        existingOwnerUid &&
        (
          existingOwnerUid !==
            pendingOwnerUid ||
          !awaitingOwnerClaim
        )
      ) {
        throw new HttpsError(
          "failed-precondition",
          "This customer workspace already has an active owner."
        );
      }

      const inviteOwnerProfile =
        invite.ownerProfile &&
        typeof invite.ownerProfile ===
          "object"
          ? invite.ownerProfile
          : {};

      const currentOwnerProfile =
        readOwnerProfile(
          workspaceData,
          organisationData
        );

      const ownerProfile = {
        firstName:
          cleanString(
            inviteOwnerProfile.firstName
          ) ||
          currentOwnerProfile
            .firstName,
        lastName:
          cleanString(
            inviteOwnerProfile.lastName
          ) ||
          currentOwnerProfile
            .lastName,
        fullName:
          cleanString(
            inviteOwnerProfile.fullName
          ) ||
          currentOwnerProfile
            .fullName,
        professionalRole:
          cleanString(
            inviteOwnerProfile
              .professionalRole
          ) ||
          currentOwnerProfile
            .professionalRole,
        professionalRoleLabel:
          cleanString(
            inviteOwnerProfile
              .professionalRoleLabel
          ) ||
          currentOwnerProfile
            .professionalRoleLabel,
      };

      if (!ownerProfile.fullName) {
        ownerProfile.fullName =
          [
            ownerProfile.firstName,
            ownerProfile.lastName,
          ]
            .filter(Boolean)
            .join(" ");
      }

      let userRecord;
      let createdAuthUser = false;

      const stagedUid =
        cleanString(
          invite.invitedUserUid ||
          pendingOwnerUid
        );

      if (stagedUid) {
        try {
          userRecord =
            await adminAuth
              .getUser(
                stagedUid
              );
        } catch (error) {
          if (
            error?.code !==
            "auth/user-not-found"
          ) {
            throw new HttpsError(
              "internal",
              "Could not verify the invited Firebase account.",
              {
                originalError:
                  error?.message ||
                  String(error),
              }
            );
          }

          userRecord =
            null;
        }

        if (
          userRecord &&
          normalizeEmail(
            userRecord.email
          ) !== email
        ) {
          throw new HttpsError(
            "failed-precondition",
            "The invited Firebase account no longer matches this customer email."
          );
        }
      }

      if (!userRecord) {
        try {
          userRecord =
            await adminAuth
              .getUserByEmail(
                email
              );
        } catch (error) {
          if (
            error?.code !==
            "auth/user-not-found"
          ) {
            throw new HttpsError(
              "internal",
              "Could not verify the customer account.",
              {
                originalError:
                  error?.message ||
                  String(error),
              }
            );
          }

          /*
           * Backwards compatibility for invitations sent before the
           * send-time Firebase provisioning change.
           */
          userRecord =
            await adminAuth
              .createUser({
                email,
                emailVerified:
                  false,
                displayName:
                  ownerProfile.fullName ||
                  undefined,
              });

          createdAuthUser = true;
        }
      }

      if (!userRecord.emailVerified) {
        userRecord =
          await adminAuth
            .updateUser(
              userRecord.uid,
              {
                emailVerified:
                  true,
                displayName:
                  ownerProfile.fullName ||
                  userRecord
                    .displayName ||
                  undefined,
              }
            );
      } else if (
        ownerProfile.fullName &&
        !userRecord.displayName
      ) {
        userRecord =
          await adminAuth
            .updateUser(
              userRecord.uid,
              {
                displayName:
                  ownerProfile.fullName,
              }
            );
      }

      const uid =
        userRecord.uid;

      if (
        stagedUid &&
        uid !== stagedUid
      ) {
        throw new HttpsError(
          "failed-precondition",
          "This invitation is assigned to a different Firebase user."
        );
      }

      const personRef =
        workspaceRef
          .collection("People")
          .doc(uid);

      try {
        await db.runTransaction(
          async (
            transaction
          ) => {
            const [
              freshInviteSnapshot,
              freshOrganisationSnapshot,
              freshWorkspaceSnapshot,
              personSnapshot,
            ] =
              await Promise.all([
                transaction.get(
                  inviteRef
                ),
                transaction.get(
                  organisationRef
                ),
                transaction.get(
                  workspaceRef
                ),
                transaction.get(
                  personRef
                ),
              ]);

            if (
              !freshInviteSnapshot.exists ||
              !freshOrganisationSnapshot.exists ||
              !freshWorkspaceSnapshot.exists
            ) {
              throw new HttpsError(
                "not-found",
                "This customer invitation is no longer available."
              );
            }

            const freshInvite =
              freshInviteSnapshot.data() || {};

            const freshStatus =
              cleanString(
                freshInvite.status
              ).toLowerCase();

            if (
              freshStatus !== "sent" &&
              freshStatus !== "sending"
            ) {
              throw new HttpsError(
                "failed-precondition",
                "This invitation is no longer active."
              );
            }

            const freshExpiresAtMs =
              Number(
                freshInvite.expiresAtMs
              ) || 0;

            if (
              !freshExpiresAtMs ||
              Date.now() >
                freshExpiresAtMs
            ) {
              throw new HttpsError(
                "deadline-exceeded",
                "This invitation has expired."
              );
            }

            if (
              !tokenMatches(
                inviteToken,
                freshInvite.tokenHash
              )
            ) {
              throw new HttpsError(
                "permission-denied",
                "This invitation link is invalid."
              );
            }

            const freshOrganisation =
              freshOrganisationSnapshot.data() || {};

            const freshWorkspace =
              freshWorkspaceSnapshot.data() || {};

            const freshExpectedEmail =
              normalizeEmail(
                freshWorkspace.pendingOwnerEmail ||
                freshOrganisation.pendingOwnerEmail ||
                freshWorkspace.ownerEmail ||
                freshOrganisation.ownerEmail
              );

            if (
              freshExpectedEmail !==
              email
            ) {
              throw new HttpsError(
                "failed-precondition",
                "The customer owner email changed after this invitation was sent."
              );
            }

            const freshOwnerUid =
              cleanString(
                freshWorkspace.ownerUid ||
                freshOrganisation.ownerUid
              );

            const freshPendingOwnerUid =
              cleanString(
                freshWorkspace.pendingOwnerUid ||
                freshOrganisation.pendingOwnerUid ||
                freshInvite.invitedUserUid
              );

            const freshWorkspaceOnboarding =
              freshWorkspace
                .customerOnboarding &&
              typeof freshWorkspace
                .customerOnboarding ===
                  "object"
                ? freshWorkspace
                    .customerOnboarding
                : {};

            const freshOrganisationOnboarding =
              freshOrganisation
                .customerOnboarding &&
              typeof freshOrganisation
                .customerOnboarding ===
                  "object"
                ? freshOrganisation
                    .customerOnboarding
                : {};

            const freshAwaitingOwnerClaim =
              freshWorkspaceOnboarding
                .awaitingOwnerClaim !==
                  false &&
              freshOrganisationOnboarding
                .awaitingOwnerClaim !==
                  false;

            if (
              freshOwnerUid &&
              (
                freshOwnerUid !==
                  uid ||
                !freshAwaitingOwnerClaim
              )
            ) {
              throw new HttpsError(
                "failed-precondition",
                "This customer workspace has already been claimed."
              );
            }

            if (
              freshPendingOwnerUid &&
              freshPendingOwnerUid !==
                uid
            ) {
              throw new HttpsError(
                "failed-precondition",
                "This invitation is assigned to a different pending workspace owner."
              );
            }

            const personData = {
              id:
                uid,
              personId:
                uid,
              uid,
              organisationId,
              workspaceId,
              firstName:
                ownerProfile.firstName,
              lastName:
                ownerProfile.lastName,
              fullName:
                ownerProfile.fullName,
              email,
              role:
                "owner",
              isOwner:
                true,
              active:
                true,
              status:
                "active",
              inviteStatus:
                "claimed",
              customerAccessStatus:
                "active",
              professionalRole:
                ownerProfile
                  .professionalRole,
              professionalRoleLabel:
                ownerProfile
                  .professionalRoleLabel,
              profileType:
                "none",
              updatedAt:
                FieldValue
                  .serverTimestamp(),
            };

            if (!personSnapshot.exists) {
              personData.createdAt =
                FieldValue
                  .serverTimestamp();
            }

            transaction.set(
              personRef,
              personData,
              {
                merge:
                  true,
              }
            );

            const claimedOnboardingUpdate = {
              "customerOnboarding.awaitingOwnerClaim":
                false,
              "customerOnboarding.customerAccessStatus":
                "active",
              "customerOnboarding.inviteStatus":
                "claimed",
              "customerOnboarding.inviteId":
                inviteId,
              "customerOnboarding.claimedAt":
                FieldValue
                  .serverTimestamp(),
              "customerOnboarding.nextStep":
                "connect_reddit",
              "customerOnboarding.awaitingRedditConnection":
                true,
              ownerUid:
                uid,
              ownerEmail:
                email,
              pendingOwnerUid:
                FieldValue
                  .delete(),
              "customerOnboarding.pendingOwnerUid":
                FieldValue
                  .delete(),
              "customerOnboarding.invitedUserUid":
                uid,
              pendingOwnerEmail:
                FieldValue
                  .delete(),
              pendingOwnerProfile:
                FieldValue
                  .delete(),
              updatedAt:
                FieldValue
                  .serverTimestamp(),
            };

            transaction.update(
              organisationRef,
              claimedOnboardingUpdate
            );

            transaction.update(
              workspaceRef,
              claimedOnboardingUpdate
            );

            transaction.update(
              inviteRef,
              {
                status:
                  "claimed",
                invitedUserUid:
                  uid,
                claimedByUid:
                  uid,
                claimedAt:
                  FieldValue
                    .serverTimestamp(),
                updatedAt:
                  FieldValue
                    .serverTimestamp(),
              }
            );
          }
        );
      } catch (error) {
        /*
         * Avoid leaving an orphan Firebase Auth account if this claim was the
         * operation that created it but the workspace transaction failed.
         */
        if (createdAuthUser) {
          try {
            await adminAuth
              .deleteUser(
                uid
              );
          } catch (
            cleanupError
          ) {
            console.error(
              "[claimCustomerBaseInvite] Could not remove orphan auth user:",
              cleanupError
            );
          }
        }

        if (
          error instanceof
          HttpsError
        ) {
          throw error;
        }

        throw new HttpsError(
          "internal",
          "Could not activate this customer workspace.",
          {
            originalError:
              error?.message ||
              String(error),
          }
        );
      }

      const customToken =
        await adminAuth
          .createCustomToken(
            uid,
            {
              organisationId,
              workspaceId,
              role:
                "owner",
            }
          );

      return {
        success:
          true,
        customToken,
        uid,
        email,
        organisationId,
        workspaceId,
        ownerProfile: {
          ...ownerProfile,
          email,
          role:
            "owner",
        },
        next:
          "/signup/connect-reddit",
      };
    }
  );

module.exports = {
  sendCustomerBaseInviteEmail,
  claimCustomerBaseInvite,
};
