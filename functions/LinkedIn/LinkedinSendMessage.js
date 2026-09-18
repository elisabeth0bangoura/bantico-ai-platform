const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getApps, initializeApp } = require("firebase-admin/app");
const {
  getFirestore,
  FieldValue,
  Timestamp,
} = require("firebase-admin/firestore");

if (!getApps().length) {
  initializeApp();
}

const db = getFirestore();

const REGION = "europe-west3";

const DEFAULT_DAILY_LIMIT = 30;
const DEFAULT_WEEKLY_LIMIT = 150;
const HARD_DAILY_MAX = 50;
const HARD_WEEKLY_MAX = 250;

function cleanId(value, label) {
  const id = typeof value === "string" ? value.trim() : "";

  if (!id) {
    throw new HttpsError(
      "invalid-argument",
      `${label} is required.`,
    );
  }

  return id;
}

function clampInt(value, fallback, min, max) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.max(
    min,
    Math.min(max, Math.floor(parsed)),
  );
}

function utcDateKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function utcWeekKey(date = new Date()) {
  const copy = new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate(),
    ),
  );

  const day = copy.getUTCDay() || 7;

  copy.setUTCDate(
    copy.getUTCDate() + 4 - day,
  );

  const yearStart = new Date(
    Date.UTC(copy.getUTCFullYear(), 0, 1),
  );

  const week = Math.ceil(
    (
      (
        copy.getTime() -
        yearStart.getTime()
      ) /
        86400000 +
      1
    ) / 7,
  );

  return `${copy.getUTCFullYear()}-W${String(
    week,
  ).padStart(2, "0")}`;
}

function accountRef(
  organisationId,
  workspaceId,
  linkedinAccountId,
) {
  return db.doc(
    `Organisation/${organisationId}/WorkSpace/${workspaceId}/LinkedInAccounts/${linkedinAccountId}`,
  );
}

function usageRef(
  organisationId,
  workspaceId,
  linkedinAccountId,
  bucketId,
) {
  return accountRef(
    organisationId,
    workspaceId,
    linkedinAccountId,
  )
    .collection("MessageUsage")
    .doc(bucketId);
}

function reservationsRef(
  organisationId,
  workspaceId,
  linkedinAccountId,
) {
  return accountRef(
    organisationId,
    workspaceId,
    linkedinAccountId,
  ).collection("MessageReservations");
}

async function readQuotaSettings(
  organisationId,
  workspaceId,
  linkedinAccountId,
) {
  const ref = accountRef(
    organisationId,
    workspaceId,
    linkedinAccountId,
  );

  const snapshot = await ref.get();
  const data = snapshot.data() || {};

  return {
    enabled: data.enabled !== false,

    dailyLimit: clampInt(
      data.dailyLimit,
      DEFAULT_DAILY_LIMIT,
      1,
      HARD_DAILY_MAX,
    ),

    weeklyLimit: clampInt(
      data.weeklyLimit,
      DEFAULT_WEEKLY_LIMIT,
      1,
      HARD_WEEKLY_MAX,
    ),
  };
}

/**
 * Reserve quota BEFORE sending a LinkedIn first-contact message.
 *
 * Defaults:
 * 30/day/account
 * 150/week/account
 *
 * All campaigns sharing the same LinkedIn account share this quota.
 */
const reserveLinkedInMessageQuota = onCall(
  {
    region: REGION,
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "Authentication required.",
      );
    }

    const input = request.data || {};

    const organisationId = cleanId(
      input.organisationId,
      "organisationId",
    );

    const workspaceId = cleanId(
      input.workspaceId,
      "workspaceId",
    );

    const linkedinAccountId = cleanId(
      input.linkedinAccountId,
      "linkedinAccountId",
    );

    const campaignId =
      typeof input.campaignId === "string"
        ? input.campaignId.trim()
        : "";

    const amount = clampInt(
      input.amount,
      1,
      1,
      10,
    );

    const settings =
      await readQuotaSettings(
        organisationId,
        workspaceId,
        linkedinAccountId,
      );

    if (!settings.enabled) {
      throw new HttpsError(
        "failed-precondition",
        "LinkedIn outreach is disabled for this account.",
      );
    }

    const now = new Date();

    const dayKey = utcDateKey(now);
    const weekKey = utcWeekKey(now);

    const dailyRef = usageRef(
      organisationId,
      workspaceId,
      linkedinAccountId,
      `day_${dayKey}`,
    );

    const weeklyRef = usageRef(
      organisationId,
      workspaceId,
      linkedinAccountId,
      `week_${weekKey}`,
    );

    const reservationRef =
      reservationsRef(
        organisationId,
        workspaceId,
        linkedinAccountId,
      ).doc();

    const result =
      await db.runTransaction(
        async (tx) => {
          const [
            dailySnap,
            weeklySnap,
          ] = await Promise.all([
            tx.get(dailyRef),
            tx.get(weeklyRef),
          ]);

          const dailyUsed = Number(
            dailySnap.data()?.count || 0,
          );

          const weeklyUsed = Number(
            weeklySnap.data()?.count || 0,
          );

          if (
            dailyUsed + amount >
            settings.dailyLimit
          ) {
            throw new HttpsError(
              "resource-exhausted",
              `Daily LinkedIn message limit reached (${settings.dailyLimit}).`,
              {
                scope: "daily",
                limit:
                  settings.dailyLimit,
                used: dailyUsed,
                remaining:
                  Math.max(
                    0,
                    settings.dailyLimit -
                      dailyUsed,
                  ),
              },
            );
          }

          if (
            weeklyUsed + amount >
            settings.weeklyLimit
          ) {
            throw new HttpsError(
              "resource-exhausted",
              `Weekly LinkedIn message limit reached (${settings.weeklyLimit}).`,
              {
                scope: "weekly",
                limit:
                  settings.weeklyLimit,
                used: weeklyUsed,
                remaining:
                  Math.max(
                    0,
                    settings.weeklyLimit -
                      weeklyUsed,
                  ),
              },
            );
          }

          tx.set(
            dailyRef,
            {
              bucketType: "day",
              bucketKey: dayKey,
              linkedinAccountId,
              count:
                dailyUsed + amount,
              limit:
                settings.dailyLimit,
              updatedAt:
                FieldValue.serverTimestamp(),
            },
            {
              merge: true,
            },
          );

          tx.set(
            weeklyRef,
            {
              bucketType: "week",
              bucketKey: weekKey,
              linkedinAccountId,
              count:
                weeklyUsed + amount,
              limit:
                settings.weeklyLimit,
              updatedAt:
                FieldValue.serverTimestamp(),
            },
            {
              merge: true,
            },
          );

          tx.set(
            reservationRef,
            {
              organisationId,
              workspaceId,
              linkedinAccountId,
              campaignId:
                campaignId || null,
              amount,
              dayKey,
              weekKey,
              released: false,
              createdAt:
                FieldValue.serverTimestamp(),
              createdBy:
                request.auth.uid,
            },
          );

          return {
            reservationId:
              reservationRef.id,

            dailyUsed:
              dailyUsed + amount,

            dailyLimit:
              settings.dailyLimit,

            dailyRemaining:
              Math.max(
                0,
                settings.dailyLimit -
                  (
                    dailyUsed +
                    amount
                  ),
              ),

            weeklyUsed:
              weeklyUsed + amount,

            weeklyLimit:
              settings.weeklyLimit,

            weeklyRemaining:
              Math.max(
                0,
                settings.weeklyLimit -
                  (
                    weeklyUsed +
                    amount
                  ),
              ),
          };
        },
      );

    return {
      ok: true,
      ...result,
    };
  },
);

/**
 * Release quota when the actual Unipile send failed.
 */
const releaseLinkedInMessageQuota = onCall(
  {
    region: REGION,
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "Authentication required.",
      );
    }

    const input = request.data || {};

    const organisationId = cleanId(
      input.organisationId,
      "organisationId",
    );

    const workspaceId = cleanId(
      input.workspaceId,
      "workspaceId",
    );

    const linkedinAccountId = cleanId(
      input.linkedinAccountId,
      "linkedinAccountId",
    );

    const reservationId = cleanId(
      input.reservationId,
      "reservationId",
    );

    const reservationRef =
      reservationsRef(
        organisationId,
        workspaceId,
        linkedinAccountId,
      ).doc(reservationId);

    return db.runTransaction(
      async (tx) => {
        const reservationSnap =
          await tx.get(
            reservationRef,
          );

        if (
          !reservationSnap.exists
        ) {
          throw new HttpsError(
            "not-found",
            "LinkedIn quota reservation not found.",
          );
        }

        const reservation =
          reservationSnap.data() ||
          {};

        if (
          reservation.released ===
          true
        ) {
          return {
            ok: true,
            alreadyReleased: true,
          };
        }

        const amount = clampInt(
          reservation.amount,
          1,
          1,
          10,
        );

        const dayKey = cleanId(
          reservation.dayKey,
          "reservation.dayKey",
        );

        const weekKey = cleanId(
          reservation.weekKey,
          "reservation.weekKey",
        );

        const dailyRef = usageRef(
          organisationId,
          workspaceId,
          linkedinAccountId,
          `day_${dayKey}`,
        );

        const weeklyRef = usageRef(
          organisationId,
          workspaceId,
          linkedinAccountId,
          `week_${weekKey}`,
        );

        const [
          dailySnap,
          weeklySnap,
        ] = await Promise.all([
          tx.get(dailyRef),
          tx.get(weeklyRef),
        ]);

        const dailyUsed =
          Math.max(
            0,
            Number(
              dailySnap.data()
                ?.count || 0,
            ) - amount,
          );

        const weeklyUsed =
          Math.max(
            0,
            Number(
              weeklySnap.data()
                ?.count || 0,
            ) - amount,
          );

        tx.set(
          dailyRef,
          {
            count: dailyUsed,
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          {
            merge: true,
          },
        );

        tx.set(
          weeklyRef,
          {
            count: weeklyUsed,
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          {
            merge: true,
          },
        );

        tx.set(
          reservationRef,
          {
            released: true,
            releasedAt:
              FieldValue.serverTimestamp(),
            releasedBy:
              request.auth.uid,
          },
          {
            merge: true,
          },
        );

        return {
          ok: true,
          alreadyReleased: false,
          dailyUsed,
          weeklyUsed,
        };
      },
    );
  },
);

/**
 * Read current quota usage for the dashboard.
 */
const getLinkedInMessageQuota = onCall(
  {
    region: REGION,
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "Authentication required.",
      );
    }

    const input = request.data || {};

    const organisationId = cleanId(
      input.organisationId,
      "organisationId",
    );

    const workspaceId = cleanId(
      input.workspaceId,
      "workspaceId",
    );

    const linkedinAccountId = cleanId(
      input.linkedinAccountId,
      "linkedinAccountId",
    );

    const settings =
      await readQuotaSettings(
        organisationId,
        workspaceId,
        linkedinAccountId,
      );

    const now = new Date();

    const dayKey = utcDateKey(now);
    const weekKey = utcWeekKey(now);

    const [
      dailySnap,
      weeklySnap,
    ] = await Promise.all([
      usageRef(
        organisationId,
        workspaceId,
        linkedinAccountId,
        `day_${dayKey}`,
      ).get(),

      usageRef(
        organisationId,
        workspaceId,
        linkedinAccountId,
        `week_${weekKey}`,
      ).get(),
    ]);

    const dailyUsed = Number(
      dailySnap.data()?.count || 0,
    );

    const weeklyUsed = Number(
      weeklySnap.data()?.count || 0,
    );

    return {
      ok: true,

      enabled:
        settings.enabled,

      dailyUsed,

      dailyLimit:
        settings.dailyLimit,

      dailyRemaining:
        Math.max(
          0,
          settings.dailyLimit -
            dailyUsed,
        ),

      weeklyUsed,

      weeklyLimit:
        settings.weeklyLimit,

      weeklyRemaining:
        Math.max(
          0,
          settings.weeklyLimit -
            weeklyUsed,
        ),

      dayKey,
      weekKey,

      now:
        Timestamp.now(),
    };
  },
);

module.exports = {
  reserveLinkedInMessageQuota,
  releaseLinkedInMessageQuota,
  getLinkedInMessageQuota,
};
