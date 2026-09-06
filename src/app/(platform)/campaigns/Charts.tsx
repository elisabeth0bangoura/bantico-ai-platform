// Charts.tsx

"use client";

import React, { useMemo, useEffect, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  where,
} from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";
import type { Timeline } from "@/components/Home/Top_Stats/page";
import VisitorsChartView, {
  type BucketConfig,
  type FirestoreVisitor,
  type TopSourceInfo,
  type StripePayment,
  type DashboardApiEvent,
} from "./VisitorsChartView";

type ChartsProps = {
  timeline?: Timeline | null;
  rangeStartMs?: number;
  rangeEndMs?: number;
  rangeLabel?: string;
};

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

type ChartLead = {
  id: string;
  username: string;
  avatarUrl: string;
  subreddit: string;
  campaignId: string;
  campaignName: string;
  foundAtMs: number;
  sentAtMs: number;
  replyAtMs: number;
  updatedAtMs: number;
  outreachStatus: string;
  replied: boolean;
  interested: boolean;
  meeting: boolean;
};

type ChartPayment = {
  id: string;
  provider: string;
  status: string;
  amount: number;
  currency: string;
  createdAtMs: number;
  customerName: string;
  customerEmail: string;
  stripeCustomerId: string;
  campaignId: string;
  redditUsername: string;
};

function formatHour(d: Date) {
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatMonthDay(d: Date) {
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

function startOfDay(date: Date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function startOfMonth(date: Date) {
  const d = new Date(date);
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d;
}

function addMinutes(date: Date, minutes: number) {
  return new Date(date.getTime() + minutes * 60_000);
}

function addHours(date: Date, hours: number) {
  return new Date(date.getTime() + hours * 3_600_000);
}

function addDays(date: Date, days: number) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function addMonths(date: Date, months: number) {
  const d = new Date(date);
  d.setMonth(d.getMonth() + months);
  return d;
}

function niceMax(raw: number) {
  if (raw <= 1) return 1;
  if (raw <= 2) return 2;
  if (raw <= 3) return 3;
  if (raw <= 5) return 5;
  if (raw <= 10) return 10;
  if (raw <= 20) return 20;
  if (raw <= 50) return 50;
  if (raw <= 100) return 100;
  return Math.ceil(raw / 25) * 25;
}

function normalizeTimeline(timeline: Timeline | null | undefined): Timeline {
  switch (timeline) {
    case "live":
    case "today":
    case "7 days":
    case "30 days":
    case "90 days":
    case "12 months":
    case "64 months":
      return timeline;
    default:
      return "30 days";
  }
}


function buildExactRangeBucketConfig(
  rangeStartMs: number,
  rangeEndMs: number,
  rangeLabel: string,
): BucketConfig {
  const safeStart =
    Number.isFinite(rangeStartMs)
      ? rangeStartMs
      : Date.now();

  const safeEnd =
    Number.isFinite(rangeEndMs) &&
    rangeEndMs > safeStart
      ? rangeEndMs
      : safeStart + 60 * 60 * 1000;

  const start = new Date(safeStart);
  const end = new Date(safeEnd);

  const durationMs =
    Math.max(
      1,
      safeEnd - safeStart,
    );

  const hourMs =
    60 * 60 * 1000;

  const dayMs =
    24 * hourMs;

  /*
   * Today / Yesterday:
   * Keep the familiar 24-hour chart. Yesterday uses yesterday's actual
   * midnight-to-midnight range instead of silently rendering today.
   */
  if (
    rangeLabel === "Today" ||
    rangeLabel === "Yesterday" ||
    rangeLabel === "24 hours"
  ) {
    const count = 24;

    /*
     * Campaigns uses a rolling 24-hour window.
     * Today / Yesterday keep their calendar-day behavior.
     */
    const rolling =
      rangeLabel ===
      "24 hours";

    const rangeStart =
      rolling
        ? start
        : startOfDay(
            start,
          );

    const bucketMs =
      rolling
        ? durationMs /
          count
        : hourMs;

    return {
      count,
      bucketStart: (index) =>
        rolling
          ? new Date(
              safeStart +
                index *
                  bucketMs,
            )
          : addHours(
              rangeStart,
              index,
            ),
      bucketEnd: (index) =>
        rolling
          ? new Date(
              index ===
              count - 1
                ? safeEnd
                : safeStart +
                    (
                      index +
                      1
                    ) *
                      bucketMs,
            )
          : addHours(
              rangeStart,
              index +
                1,
            ),
      labelFor: (index) =>
        formatHour(
          rolling
            ? new Date(
                safeStart +
                  index *
                    bucketMs,
              )
            : addHours(
                rangeStart,
                index,
              ),
        ),
      pillIndices: [0, 6, 12, 18, 23],
    };
  }

  /*
   * Week / rolling 7 days: daily buckets over the exact selected range.
   */
  if (
    rangeLabel === "This week" ||
    rangeLabel === "7 days"
  ) {
    const count =
      Math.max(
        1,
        Math.min(
          7,
          Math.ceil(
            durationMs /
              dayMs,
          ),
        ),
      );

    const bucketMs =
      durationMs / count;

    return {
      count,
      bucketStart: (index) =>
        new Date(
          safeStart +
            index *
              bucketMs,
        ),
      bucketEnd: (index) =>
        new Date(
          index ===
          count - 1
            ? safeEnd
            : safeStart +
                (
                  index +
                  1
                ) *
                  bucketMs,
        ),
      labelFor: (index) => {
        const date =
          new Date(
            safeStart +
              index *
                bucketMs,
          );

        return [
          "Sun",
          "Mon",
          "Tue",
          "Wed",
          "Thu",
          "Fri",
          "Sat",
        ][date.getDay()];
      },
      pillIndices:
        count <= 4
          ? Array.from(
              {
                length: count,
              },
              (_, index) =>
                index,
            )
          : [
              0,
              Math.floor(
                (
                  count -
                  1
                ) /
                  3,
              ),
              Math.floor(
                (
                  2 *
                  (
                    count -
                    1
                  )
                ) /
                  3,
              ),
              count - 1,
            ],
    };
  }

  /*
   * Month / rolling 30 days: daily buckets.
   */
  if (
    rangeLabel === "This month" ||
    rangeLabel === "30 days"
  ) {
    const count =
      Math.max(
        1,
        Math.min(
          31,
          Math.ceil(
            durationMs /
              dayMs,
          ),
        ),
      );

    const bucketMs =
      durationMs / count;

    return {
      count,
      bucketStart: (index) =>
        new Date(
          safeStart +
            index *
              bucketMs,
        ),
      bucketEnd: (index) =>
        new Date(
          index ===
          count - 1
            ? safeEnd
            : safeStart +
                (
                  index +
                  1
                ) *
                  bucketMs,
        ),
      labelFor: (index) =>
        formatMonthDay(
          new Date(
            safeStart +
              index *
                bucketMs,
          ),
        ),
      pillIndices: [
        0,
        Math.floor(
          (
            count -
            1
          ) /
            4,
        ),
        Math.floor(
          (
            count -
            1
          ) /
            2,
        ),
        Math.floor(
          (
            3 *
            (
              count -
              1
            )
          ) /
            4,
        ),
        count - 1,
      ],
    };
  }

  /*
   * Six months / this year / rolling 12 months: monthly buckets.
   */
  if (
    rangeLabel === "6 months" ||
    rangeLabel === "This year" ||
    rangeLabel === "12 months"
  ) {
    const monthCount =
      rangeLabel ===
      "6 months"
        ? 6
        : rangeLabel ===
            "This year"
          ? Math.max(
              1,
              end.getMonth() +
                1,
            )
          : 12;

    const monthStart =
      startOfMonth(start);

    return {
      count: monthCount,
      bucketStart: (index) =>
        addMonths(
          monthStart,
          index,
        ),
      bucketEnd: (index) =>
        index ===
        monthCount - 1
          ? end
          : addMonths(
              monthStart,
              index + 1,
            ),
      labelFor: (index) => {
        const date =
          addMonths(
            monthStart,
            index,
          );

        return date.toLocaleDateString(
          "en-US",
          {
            month: "short",
          },
        );
      },
      pillIndices:
        monthCount <= 6
          ? Array.from(
              {
                length:
                  monthCount,
              },
              (_, index) =>
                index,
            )
          : [
              0,
              2,
              5,
              8,
              monthCount - 1,
            ],
    };
  }

  /*
   * All time:
   * Reuse a bounded monthly view so the existing chart stays performant.
   * The exact start/end still come from the Insights selector.
   */
  const totalMonths =
    Math.max(
      1,
      (
        end.getFullYear() -
        start.getFullYear()
      ) *
        12 +
        (
          end.getMonth() -
          start.getMonth()
        ) +
        1,
    );

  const count =
    Math.min(
      64,
      totalMonths,
    );

  const monthStart =
    startOfMonth(
      totalMonths > count
        ? addMonths(
            end,
            -(
              count -
              1
            ),
          )
        : start,
    );

  return {
    count,
    bucketStart: (index) =>
      addMonths(
        monthStart,
        index,
      ),
    bucketEnd: (index) =>
      index ===
      count - 1
        ? end
        : addMonths(
            monthStart,
            index + 1,
          ),
    labelFor: (index) => {
      const date =
        addMonths(
          monthStart,
          index,
        );

      return `${date.toLocaleDateString(
        "en-US",
        {
          month: "short",
        },
      )} ${date.getFullYear()}`;
    },
    pillIndices: [
      0,
      Math.floor(
        (
          count -
          1
        ) /
          4,
      ),
      Math.floor(
        (
          count -
          1
        ) /
          2,
      ),
      Math.floor(
        (
          3 *
          (
            count -
            1
          )
        ) /
          4,
      ),
      count - 1,
    ],
  };
}

function sourceColor(label: string) {
  if (
    label.toLowerCase().includes("reddit") ||
    label.toLowerCase().startsWith("r/")
  ) {
    return "#f97316";
  }

  return "#a1a1aa";
}

const ORGANISATION_ID_SESSION_KEY =
  "bantico.signup.organisationId";

const WORKSPACE_ID_SESSION_KEY =
  "bantico.signup.workspaceId";

function readString(value: unknown) {
  return typeof value === "string"
    ? value.trim()
    : "";
}


function readFiniteNumber(value: unknown) {
  if (
    typeof value === "number" &&
    Number.isFinite(value)
  ) {
    return value;
  }

  if (
    typeof value === "string" &&
    value.trim()
  ) {
    const parsed =
      Number(
        value.replace(
          /[,$€£\s]/g,
          "",
        ),
      );

    return Number.isFinite(parsed)
      ? parsed
      : 0;
  }

  return 0;
}

function normalizePaymentAmount(
  data: Record<string, unknown>,
) {
  const explicitMajor =
    readFiniteNumber(
      data.amountMajor ??
      data.amount_major ??
      data.revenue ??
      data.value,
    );

  if (explicitMajor > 0) {
    return explicitMajor;
  }

  const minorAmount =
    readFiniteNumber(
      data.amountTotal ??
      data.amount_total ??
      data.amountReceived ??
      data.amount_received ??
      data.amountPaid ??
      data.amount_paid ??
      data.totalAmount ??
      data.total_amount,
    );

  if (minorAmount > 0) {
    return minorAmount / 100;
  }

  const rawAmount =
    readFiniteNumber(
      data.amount,
    );

  if (
    rawAmount > 0 &&
    (
      data.amountInCents === true ||
      data.amount_in_cents === true ||
      data.minorUnits === true ||
      data.minor_units === true
    )
  ) {
    return rawAmount / 100;
  }

  return rawAmount;
}

function isSuccessfulPaymentStatus(
  status: string,
) {
  const normalized =
    status.toLowerCase();

  return [
    "paid",
    "succeeded",
    "success",
    "completed",
    "complete",
    "captured",
    "settled",
  ].some(
    (value) =>
      normalized === value ||
      normalized.includes(
        value,
      ),
  );
}

function toMillis(value: unknown): number {
  if (!value) return 0;

  if (typeof value === "number") {
    return value < 10_000_000_000
      ? value * 1000
      : value;
  }

  if (typeof value === "string") {
    const numeric = Number(value);

    if (
      value.trim() &&
      Number.isFinite(numeric)
    ) {
      return numeric < 10_000_000_000
        ? numeric * 1000
        : numeric;
    }

    const parsed = Date.parse(value);

    return Number.isNaN(parsed)
      ? 0
      : parsed;
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  if (typeof value === "object") {
    const timestamp =
      value as {
        seconds?: number;
        _seconds?: number;
        toMillis?: () => number;
        toDate?: () => Date;
      };

    if (
      typeof timestamp.toMillis ===
      "function"
    ) {
      return timestamp.toMillis();
    }

    if (
      typeof timestamp.toDate ===
      "function"
    ) {
      return timestamp
        .toDate()
        .getTime();
    }

    const seconds =
      timestamp.seconds ??
      timestamp._seconds;

    if (
      typeof seconds === "number"
    ) {
      return seconds * 1000;
    }
  }

  return 0;
}

function cleanWorkspaceId(
  value: unknown,
) {
  const raw =
    String(value ?? "").trim();

  if (
    !raw ||
    raw === "." ||
    raw === ".." ||
    raw === "/" ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "false" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  try {
    return decodeURIComponent(
      raw,
    );
  } catch {
    return raw;
  }
}

function normalizeRedditUsername(
  value: unknown,
) {
  return readString(value)
    .replace(
      /^https?:\/\/(?:www\.)?reddit\.com\/user\//i,
      "",
    )
    .replace(/^\/?u\//i, "")
    .replace(/^@/, "")
    .replace(/\/+$/, "")
    .trim();
}

function readStoredWorkspaceContext():
  BanticoWorkspaceContext {
  if (
    typeof window === "undefined"
  ) {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    const params =
      new URLSearchParams(
        window.location.search,
      );

    organisationId =
      cleanWorkspaceId(
        params.get(
          "organisationId",
        ),
      ) ||
      cleanWorkspaceId(
        params.get(
          "organizationId",
        ),
      ) ||
      cleanWorkspaceId(
        window.sessionStorage.getItem(
          ORGANISATION_ID_SESSION_KEY,
        ),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem(
          "banticoOrganisationId",
        ),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem(
          "organisationId",
        ),
      );

    workspaceId =
      cleanWorkspaceId(
        params.get(
          "workspaceId",
        ),
      ) ||
      cleanWorkspaceId(
        params.get(
          "workSpaceId",
        ),
      ) ||
      cleanWorkspaceId(
        window.sessionStorage.getItem(
          WORKSPACE_ID_SESSION_KEY,
        ),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem(
          "bantico:selectedWorkspaceId",
        ),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem(
          "workspaceId",
        ),
      );
  } catch {
    // Storage is only a fast path.
  }

  return {
    organisationId,
    workspaceId,
  };
}

function persistWorkspaceContext(
  context: BanticoWorkspaceContext,
) {
  if (
    typeof window === "undefined"
  ) {
    return;
  }

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_SESSION_KEY,
      context.organisationId,
    );

    window.sessionStorage.setItem(
      WORKSPACE_ID_SESSION_KEY,
      context.workspaceId,
    );

    window.localStorage.setItem(
      "banticoOrganisationId",
      context.organisationId,
    );

    window.localStorage.setItem(
      "organisationId",
      context.organisationId,
    );

    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      context.workspaceId,
    );

    window.localStorage.setItem(
      "workspaceId",
      context.workspaceId,
    );
  } catch {
    // Browser storage must not block chart loading.
  }
}

async function resolveWorkspaceContext(
  user: User,
): Promise<BanticoWorkspaceContext> {
  const stored =
    readStoredWorkspaceContext();

  if (
    stored.organisationId &&
    stored.workspaceId
  ) {
    const snapshot =
      await getDoc(
        doc(
          db,
          "Organisation",
          stored.organisationId,
          "WorkSpace",
          stored.workspaceId,
        ),
      );

    if (snapshot.exists()) {
      persistWorkspaceContext(
        stored,
      );

      return stored;
    }
  }

  const organisations =
    await getDocs(
      query(
        collection(
          db,
          "Organisation",
        ),
        where(
          "ownerUid",
          "==",
          user.uid,
        ),
        limit(5),
      ),
    );

  for (
    const organisationDocument
    of organisations.docs
  ) {
    const organisationId =
      organisationDocument.id;

    const organisationData =
      organisationDocument.data() as
        Record<string, unknown>;

    const currentWorkspaceId =
      cleanWorkspaceId(
        organisationData
          .currentWorkspaceId,
      );

    if (currentWorkspaceId) {
      const snapshot =
        await getDoc(
          doc(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
            currentWorkspaceId,
          ),
        );

      if (snapshot.exists()) {
        const context = {
          organisationId,
          workspaceId:
            currentWorkspaceId,
        };

        persistWorkspaceContext(
          context,
        );

        return context;
      }
    }

    const workspaces =
      await getDocs(
        query(
          collection(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
          ),
          where(
            "ownerUid",
            "==",
            user.uid,
          ),
          limit(5),
        ),
      );

    if (!workspaces.empty) {
      const context = {
        organisationId,
        workspaceId:
          workspaces.docs[0].id,
      };

      persistWorkspaceContext(
        context,
      );

      return context;
    }
  }

  throw new Error(
    "Bantico workspace could not be resolved.",
  );
}


function mapChartPayment(
  id: string,
  data: Record<string, unknown>,
): ChartPayment | null {
  const status =
    readString(
      data.status ??
      data.paymentStatus ??
      data.payment_status,
    ).toLowerCase();

  if (
    !isSuccessfulPaymentStatus(
      status,
    )
  ) {
    return null;
  }

  const amount =
    normalizePaymentAmount(
      data,
    );

  const createdAtMs =
    toMillis(
      data.paidAt ??
      data.paid_at ??
      data.succeededAt ??
      data.succeeded_at ??
      data.completedAt ??
      data.completed_at ??
      data.createdAt ??
      data.created_at ??
      data.timestamp ??
      data.updatedAt,
    );

  if (
    amount <= 0 ||
    createdAtMs <= 0
  ) {
    return null;
  }

  return {
    id,
    provider:
      readString(
        data.provider ??
        data.paymentProvider ??
        data.payment_provider,
      ).toLowerCase() ||
      "payment",
    status,
    amount,
    currency:
      readString(
        data.currency,
      ).toUpperCase() ||
      "USD",
    createdAtMs,
    customerName:
      readString(
        data.customerName ??
        data.customer_name ??
        data.name,
      ),
    customerEmail:
      readString(
        data.customerEmail ??
        data.customer_email ??
        data.email,
      ),
    stripeCustomerId:
      readString(
        data.stripeCustomerId ??
        data.stripe_customer_id ??
        data.customerId ??
        data.customer_id,
      ),
    campaignId:
      readString(
        data.campaignId ??
        data.campaign_id,
      ),
    redditUsername:
      normalizeRedditUsername(
        data.redditUsername ??
        data.reddit_username ??
        data.username,
      ),
  };
}

function mapChartLead(
  id: string,
  raw: Record<string, unknown>,
): ChartLead {
  const outreachStatus =
    readString(
      raw.outreachStatus,
    ).toLowerCase();

  const stage =
    readString(
      raw.stage ||
      raw.relationshipStage ||
      raw.status,
    ).toLowerCase();

  const replyStatus =
    readString(
      raw.lastReplyStatus ||
      raw.replyStatus,
    ).toLowerCase();

  const combined =
    `${outreachStatus} ${stage} ${replyStatus}`;

  const foundAtMs =
    toMillis(
      raw.lastFoundAt ||
      raw.foundAt ||
      raw.createdAt ||
      raw.updatedAt,
    );

  const sentAtMs =
    toMillis(
      raw.outreachSentAt ||
      raw.sentAt ||
      raw.lastOutreachAt,
    );

  const replyAtMs =
    toMillis(
      raw.lastReplyAt ||
      raw.latestReplyAt ||
      raw.repliedAt ||
      raw.lastInboundAt,
    );

  const updatedAtMs =
    toMillis(
      raw.updatedAt ||
      raw.lastReplyAt ||
      raw.lastFoundAt ||
      raw.createdAt,
    );

  const replied =
    Boolean(replyAtMs) ||
    combined.includes("replied") ||
    combined.includes("reply") ||
    combined.includes("positive") ||
    combined.includes("interested") ||
    combined.includes("meeting") ||
    combined.includes("booked");

  const interested =
    combined.includes("interested") ||
    combined.includes("positive") ||
    combined.includes("qualified") ||
    combined.includes("pricing") ||
    combined.includes("demo");

  const meeting =
    combined.includes("meeting") ||
    combined.includes("booked");

  return {
    id,
    username:
      normalizeRedditUsername(
        raw.redditUsername ||
        raw.username ||
        raw.displayName,
      ),
    avatarUrl:
      readString(
        raw.avatarUrl ||
        raw.participantPicture ||
        raw.profilePicture ||
        raw.iconImg ||
        raw.snoovatarImg,
      ),
    subreddit:
      readString(
        raw.subreddit,
      ),
    campaignId:
      readString(
        raw.campaignId,
      ),
    campaignName:
      readString(
        raw.campaignName,
      ),
    foundAtMs,
    sentAtMs,
    replyAtMs,
    updatedAtMs,
    outreachStatus:
      outreachStatus ||
      "not_started",
    replied,
    interested,
    meeting,
  };
}

function timestampRecord(
  timestampMs: number,
) {
  if (!timestampMs) {
    return null;
  }

  return {
    seconds:
      Math.floor(
        timestampMs / 1000,
      ),
    nanoseconds: 0,
  };
}

function inBucket(
  timestampMs: number,
  start: Date,
  end: Date,
) {
  if (!timestampMs) {
    return false;
  }

  return (
    timestampMs >=
      start.getTime() &&
    timestampMs <
      end.getTime()
  );
}

function buildRealChartData(
  bucketConfig: BucketConfig,
  leads: ChartLead[],
  payments: ChartPayment[],
  zernioAvatarByUsername: Record<string, string>,
  incomingMessageTimesByUsername: Record<string, number[]>,
) {
  const count =
    bucketConfig.count;

  const effectiveLeads =
    leads.map((lead) => {
      const incomingTimes =
        incomingMessageTimesByUsername[
          lead.username.toLowerCase()
        ] || [];

      const syncedReplyAtMs =
        incomingTimes.find(
          (timestampMs) =>
            timestampMs > 0 &&
            (
              !lead.sentAtMs ||
              timestampMs >= lead.sentAtMs
            ),
        ) || 0;

      const effectiveReplyAtMs =
        syncedReplyAtMs ||
        lead.replyAtMs;

      return {
        ...lead,
        replyAtMs:
          effectiveReplyAtMs,
        replied:
          Boolean(
            effectiveReplyAtMs,
          ) ||
          lead.replied,
      };
    });

  const bucketLabels =
    Array.from(
      {
        length: count,
      },
      (_, index) =>
        bucketConfig.labelFor(
          index,
        ),
    );

  const peopleByBucket =
    Array.from(
      {
        length: count,
      },
      (_, index) => {
        const start =
          bucketConfig.bucketStart(
            index,
          );

        const end =
          bucketConfig.bucketEnd(
            index,
          );

        return effectiveLeads.filter(
          (lead) =>
            inBucket(
              lead.foundAtMs,
              start,
              end,
            ),
        ).length;
      },
    );

  const viewsByBucket =
    Array.from(
      {
        length: count,
      },
      (_, index) => {
        const start =
          bucketConfig.bucketStart(
            index,
          );

        const end =
          bucketConfig.bucketEnd(
            index,
          );

        return effectiveLeads.filter(
          (lead) =>
            inBucket(
              lead.sentAtMs,
              start,
              end,
            ),
        ).length;
      },
    );

  /*
   * Feed real Bantico counts into the existing visual series.
   * No chart geometry / styling is changed.
   */
  const seriesPurple =
    [...peopleByBucket];

  const seriesGray =
    [...viewsByBucket];

  const visitorsByBucket:
    FirestoreVisitor[][] =
      Array.from(
        {
          length: count,
        },
        (_, index) => {
          const start =
            bucketConfig.bucketStart(
              index,
            );

          const end =
            bucketConfig.bucketEnd(
              index,
            );

          return effectiveLeads
            .filter(
              (lead) =>
                inBucket(
                  lead.foundAtMs,
                  start,
                  end,
                ) ||
                inBucket(
                  lead.sentAtMs,
                  start,
                  end,
                ) ||
                (
                  lead.replied &&
                  inBucket(
                    lead.replyAtMs,
                    start,
                    end,
                  )
                ) ||
                (
                  (
                    lead.interested ||
                    lead.meeting
                  ) &&
                  inBucket(
                    lead.updatedAtMs,
                    start,
                    end,
                  )
                ),
            )
            .map(
              (lead) => {
                const foundNow =
                  inBucket(
                    lead.foundAtMs,
                    start,
                    end,
                  );

                const sentNow =
                  inBucket(
                    lead.sentAtMs,
                    start,
                    end,
                  );

                const repliedNow =
                  lead.replied &&
                  inBucket(
                    lead.replyAtMs,
                    start,
                    end,
                  );

                const interestedNow =
                  lead.interested &&
                  inBucket(
                    lead.updatedAtMs,
                    start,
                    end,
                  );

                const meetingNow =
                  lead.meeting &&
                  inBucket(
                    lead.updatedAtMs,
                    start,
                    end,
                  );

                const source =
                  lead.subreddit
                    ? `r/${lead.subreddit.replace(
                        /^r\//i,
                        "",
                      )}`
                    : "Reddit";

                const primaryTime =
                  repliedNow
                    ? lead.replyAtMs
                    : sentNow
                      ? lead.sentAtMs
                      : lead.foundAtMs ||
                        lead.updatedAtMs;

                return {
                  id:
                    lead.id,
                  browser: "",
                  city: "",
                  country: "",
                  countryCode: "",
                  device: "",
                  source,
                  referrer:
                    source,
                  revenue: 0,
                  sessions:
                    sentNow
                      ? 1
                      : 0,
                  events:
                    Number(foundNow) +
                    Number(sentNow) +
                    Number(repliedNow) +
                    Number(interestedNow) +
                    Number(meetingNow),
                  isBuyer: false,
                  pages: [],
                  visitorId:
                    lead.id,
                  utmCampaign:
                    lead.campaignName,
                  utmMedium:
                    "reddit_outreach",
                  utmSource:
                    "Reddit",
                  firstSeen:
                    timestampRecord(
                      lead.foundAtMs,
                    ),
                  lastSeen:
                    timestampRecord(
                      primaryTime,
                    ),
                  updatedAt:
                    timestampRecord(
                      lead.updatedAtMs,
                    ),

                  // Existing tooltip can read these Bantico fields
                  // from the updated VisitorsChartView type.
                  redditUsername:
                    lead.username,
                  redditAvatarUrl:
                    zernioAvatarByUsername[
                      lead.username.toLowerCase()
                    ] ||
                    lead.avatarUrl ||
                    "",
                  avatarUrl:
                    zernioAvatarByUsername[
                      lead.username.toLowerCase()
                    ] ||
                    lead.avatarUrl ||
                    "",
                  subreddit:
                    lead.subreddit,
                  community:
                    lead.subreddit,
                  campaignId:
                    lead.campaignId,
                  campaignName:
                    lead.campaignName,
                  dmSent:
                    sentNow,
                  messageSent:
                    sentNow,
                  contacted:
                    sentNow,
                  replied:
                    repliedNow,
                  positiveReply:
                    interestedNow,
                  interested:
                    interestedNow,
                  replyStatus:
                    meetingNow
                      ? "meeting"
                      : interestedNow
                        ? "interested"
                        : repliedNow
                          ? "replied"
                          : "",
                  outreachStatus:
                    meetingNow
                      ? "meeting"
                      : interestedNow
                        ? "interested"
                        : repliedNow
                          ? "replied"
                          : sentNow
                            ? "sent"
                            : "not_started",
                  intentLabel:
                    meetingNow
                      ? "meeting"
                      : interestedNow
                        ? "interested"
                        : repliedNow
                          ? "replied"
                          : "",
                } as FirestoreVisitor;
              },
            );
        },
      );

  const topSourceByBucket:
    TopSourceInfo[] =
      visitorsByBucket.map(
        (bucket) => {
          const counts =
            new Map<
              string,
              number
            >();

          bucket.forEach(
            (visitor) => {
              const label =
                visitor.source ||
                "Reddit";

              counts.set(
                label,
                (
                  counts.get(
                    label,
                  ) ?? 0
                ) + 1,
              );
            },
          );

          const top =
            Array.from(
              counts.entries(),
            ).sort(
              (
                first,
                second,
              ) =>
                second[1] -
                first[1],
            )[0];

          if (!top) {
            return null;
          }

          return {
            label:
              top[0],
            count:
              top[1],
            color:
              sourceColor(
                top[0],
              ),
          };
        },
      );

  /*
   * Successful payments / closed deals are placed into their exact
   * selected chart bucket. The chart renders them as green conversion
   * markers in Visitors style.
   */
  const paymentsByBucket:
    StripePayment[][] =
      Array.from(
        {
          length: count,
        },
        (_, index) => {
          const start =
            bucketConfig.bucketStart(
              index,
            );

          const end =
            bucketConfig.bucketEnd(
              index,
            );

          return payments
            .filter(
              (payment) =>
                inBucket(
                  payment.createdAtMs,
                  start,
                  end,
                ),
            )
            .map(
              (payment) => ({
                id:
                  payment.id,
                createdAt:
                  new Date(
                    payment.createdAtMs,
                  ).toISOString(),
                amount:
                  payment.amount,
                currency:
                  payment.currency,
                status:
                  payment.status,
                stripeCustomerId:
                  payment.stripeCustomerId,
                source:
                  payment.provider ===
                    "stripe"
                    ? "Stripe"
                    : payment.provider ===
                        "dodo"
                      ? "Dodo"
                      : payment.provider ||
                        "Payment",
                referrer:
                  "Bantico",
                utmSource:
                  "Bantico",
                city: "",
                countryCode: "",
                browser: "",
                customerName:
                  payment.customerName ||
                  undefined,
                customerEmail:
                  payment.customerEmail ||
                  undefined,
              }),
            );
        },
      );

  const buyersByBucket =
    paymentsByBucket.map(
      (bucket) =>
        bucket.length,
    );

  const apiEventsByBucket:
    DashboardApiEvent[][] =
      Array.from(
        {
          length: count,
        },
        () => [],
      );

  const yMaxPurple =
    niceMax(
      Math.max(
        ...seriesPurple,
        0,
      ) || 1,
    );

  const yMaxGray =
    niceMax(
      Math.max(
        ...seriesGray,
        0,
      ) || 1,
    );

  return {
    seriesPurple,
    seriesGray,
    peopleByBucket,
    viewsByBucket,
    yMaxPurple,
    yMaxGray,
    bucketLabels,
    buyersByBucket,
    topSourceByBucket,
    visitorsByBucket,
    paymentsByBucket,
    apiEventsByBucket,
  };
}


export default function Charts({
  timeline: timelineInput,
  rangeStartMs,
  rangeEndMs,
  rangeLabel = "",
}: ChartsProps) {
  const timeline = normalizeTimeline(timelineInput);

  const hasExactRange =
    Number.isFinite(
      rangeStartMs,
    ) &&
    Number.isFinite(
      rangeEndMs,
    ) &&
    Number(
      rangeEndMs,
    ) >
      Number(
        rangeStartMs,
      );

  const [
    workspaceContext,
    setWorkspaceContext,
  ] = useState<
    BanticoWorkspaceContext | null
  >(null);

  const [leads, setLeads] =
    useState<ChartLead[]>([]);

  const [payments, setPayments] =
    useState<ChartPayment[]>([]);

  const [
    zernioAvatarByUsername,
    setZernioAvatarByUsername,
  ] = useState<
    Record<string, string>
  >({});

  const [
    incomingMessageTimesByUsername,
    setIncomingMessageTimesByUsername,
  ] = useState<
    Record<string, number[]>
  >({});

  useEffect(() => {
    let cancelled = false;

    const unsubscribe =
      onAuthStateChanged(
        auth,
        (user) => {
          if (!user) {
            setWorkspaceContext(
              null,
            );
            setLeads([]);
            setPayments([]);
            setZernioAvatarByUsername({});
            setIncomingMessageTimesByUsername({});
            return;
          }

          void resolveWorkspaceContext(
            user,
          )
            .then(
              (context) => {
                if (cancelled) {
                  return;
                }

                setWorkspaceContext(
                  context,
                );
              },
            )
            .catch(
              (error) => {
                if (cancelled) {
                  return;
                }

                console.error(
                  "[Bantico Campaign Chart] Could not resolve workspace:",
                  error,
                );

                setWorkspaceContext(
                  null,
                );
                setLeads([]);
                setPayments([]);
              },
            );
        },
      );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!workspaceContext) {
      return;
    }

    const leadsRef =
      collection(
        db,
        "Organisation",
        workspaceContext.organisationId,
        "WorkSpace",
        workspaceContext.workspaceId,
        "Leads",
      );

    const chatsRef =
      collection(
        db,
        "Organisation",
        workspaceContext.organisationId,
        "WorkSpace",
        workspaceContext.workspaceId,
        "redditChats",
      );

    /*
     * Provider-neutral payment source.
     * Stripe/Dodo webhooks should normalize successful payments into:
     * Organisation/{org}/WorkSpace/{workspace}/Payments/{paymentId}
     */
    const paymentsRef =
      collection(
        db,
        "Organisation",
        workspaceContext.organisationId,
        "WorkSpace",
        workspaceContext.workspaceId,
        "Payments",
      );


    console.debug(
      "[Bantico Campaign Chart] Loading real Leads + Zernio Reddit profile images:",
      `/Organisation/${workspaceContext.organisationId}/WorkSpace/${workspaceContext.workspaceId}`,
    );

    const unsubscribeLeads =
      onSnapshot(
        leadsRef,
        (snapshot) => {
          setLeads(
            snapshot.docs
              .map(
                (document) =>
                  mapChartLead(
                    document.id,
                    document.data() as
                      Record<
                        string,
                        unknown
                      >,
                  ),
              )
              .filter(
                (lead) =>
                  Boolean(
                    lead.username,
                  ),
              ),
          );
        },
        (error) => {
          console.error(
            "[Bantico Campaign Chart] Could not load Leads:",
            error,
          );
        },
      );

    const unsubscribePayments =
      onSnapshot(
        paymentsRef,
        (snapshot) => {
          const nextPayments =
            snapshot.docs
              .map((document) =>
                mapChartPayment(
                  document.id,
                  document.data() as Record<
                    string,
                    unknown
                  >,
                ),
              )
              .filter(
                (
                  payment,
                ): payment is ChartPayment =>
                  payment !== null,
              )
              .sort(
                (
                  first,
                  second,
                ) =>
                  first.createdAtMs -
                  second.createdAtMs,
              );

          setPayments(
            nextPayments,
          );
        },
        (error) => {
          console.debug(
            "[Bantico Campaign Chart] Payments not available yet:",
            error,
          );
          setPayments([]);
        },
      );

    const messageUnsubscribes =
      new Map<
        string,
        () => void
      >();

    const clearMessageListeners =
      () => {
        messageUnsubscribes.forEach(
          (unsubscribe) =>
            unsubscribe(),
        );

        messageUnsubscribes.clear();
      };

    const unsubscribeChats =
      onSnapshot(
        chatsRef,
        (snapshot) => {
          clearMessageListeners();

          const nextAvatars:
            Record<string, string> = {};

          const liveUsernames =
            new Set<string>();

          snapshot.docs.forEach(
            (document) => {
              const data =
                document.data() as
                  Record<
                    string,
                    unknown
                  >;

              const username =
                normalizeRedditUsername(
                  data.participantUsername ||
                  data.redditUsername ||
                  data.username ||
                  data.participantName,
                ).toLowerCase();

              if (!username) {
                return;
              }

              liveUsernames.add(
                username,
              );

              /*
               * participantPicture is the canonical real Reddit profile
               * image synced from Zernio.
               */
              const avatar =
                readString(
                  data.participantPicture,
                );

              if (avatar) {
                nextAvatars[
                  username
                ] = avatar;
              }

              /*
               * Replies are not reliably mirrored onto Lead documents.
               * Zernio sync writes the real message history here:
               * redditChats/{chatId}/messages/{messageId}
               */
              const unsubscribeMessages =
                onSnapshot(
                  collection(
                    document.ref,
                    "messages",
                  ),
                  (
                    messagesSnapshot,
                  ) => {
                    const incomingTimes =
                      messagesSnapshot.docs
                        .map(
                          (
                            messageDocument,
                          ) => {
                            const message =
                              messageDocument.data() as
                                Record<
                                  string,
                                  unknown
                                >;

                            const direction =
                              readString(
                                message.direction,
                              ).toLowerCase();

                            const outgoing =
                              direction ===
                                "outgoing" ||
                              direction ===
                                "sent" ||
                              message.isIncoming ===
                                false ||
                              message.incoming ===
                                false ||
                              message.isMine ===
                                true ||
                              message.fromMe ===
                                true;

                            if (outgoing) {
                              return 0;
                            }

                            return toMillis(
                              message.sentAt ||
                              message.createdAt ||
                              message.timestamp ||
                              message.createdTime ||
                              message.updatedAt,
                            );
                          },
                        )
                        .filter(
                          (
                            timestampMs,
                          ) =>
                            timestampMs >
                            0,
                        )
                        .sort(
                          (
                            first,
                            second,
                          ) =>
                            first -
                            second,
                        );

                    setIncomingMessageTimesByUsername(
                      (current) => ({
                        ...current,
                        [username]:
                          incomingTimes,
                      }),
                    );
                  },
                  (error) => {
                    console.error(
                      `[Bantico Campaign Chart] Could not load Zernio messages for u/${username}:`,
                      error,
                    );
                  },
                );

              messageUnsubscribes.set(
                document.id,
                unsubscribeMessages,
              );
            },
          );

          setZernioAvatarByUsername(
            nextAvatars,
          );

          /*
           * Drop message state for chats that no longer exist in the
           * current workspace snapshot.
           */
          setIncomingMessageTimesByUsername(
            (current) =>
              Object.fromEntries(
                Object.entries(
                  current,
                ).filter(
                  ([username]) =>
                    liveUsernames.has(
                      username,
                    ),
                ),
              ),
          );
        },
        (error) => {
          console.error(
            "[Bantico Campaign Chart] Could not load Zernio Reddit chats:",
            error,
          );
        },
      );

    return () => {
      unsubscribeLeads();
      unsubscribePayments();
      unsubscribeChats();
      clearMessageListeners();
    };
  }, [workspaceContext]);

  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const ms = timeline === "live" ? 10_000 : 60_000;
    const id = window.setInterval(() => setNowMs(Date.now()), ms);

    return () => window.clearInterval(id);
  }, [timeline]);

  const bucketConfig = useMemo<BucketConfig>(() => {
    const now = new Date(nowMs);

    if (
      hasExactRange &&
      typeof rangeStartMs ===
        "number" &&
      typeof rangeEndMs ===
        "number"
    ) {
      return buildExactRangeBucketConfig(
        rangeStartMs,
        rangeEndMs,
        rangeLabel,
      );
    }

    if (timeline === "live") {
      const count = 20;
      const end = new Date(now);
      end.setSeconds(0, 0);

      const start = addMinutes(end, -(count - 1));

      return {
        count,
        bucketStart: (i) => addMinutes(start, i),
        bucketEnd: (i) => addMinutes(start, i + 1),
        labelFor: (i) => formatHour(addMinutes(start, i)),
        pillIndices: [0, 5, 10, 15, 19],
      };
    }

    if (timeline === "today") {
      const count = 24;
      const start = startOfDay(now);

      return {
        count,
        bucketStart: (i) => addHours(start, i),
        bucketEnd: (i) => addHours(start, i + 1),
        labelFor: (i) => formatHour(addHours(start, i)),
        pillIndices: [0, 6, 12, 18, 23],
      };
    }

    if (timeline === "7 days") {
      const count = 7;
      const start = startOfDay(addDays(now, -(count - 1)));

      return {
        count,
        bucketStart: (i) => addDays(start, i),
        bucketEnd: (i) => addDays(start, i + 1),
        labelFor: (i) => {
          const d = addDays(start, i);
          return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()];
        },
        pillIndices: [0, 2, 4, 6],
      };
    }

    if (timeline === "30 days") {
      const count = 30;
      const start = startOfDay(addDays(now, -(count - 1)));

      return {
        count,
        bucketStart: (i) => addDays(start, i),
        bucketEnd: (i) => addDays(start, i + 1),
        labelFor: (i) => {
          const d = addDays(start, i);
          return formatMonthDay(d);
        },
        pillIndices: [0, 7, 14, 21, 29],
      };
    }

    if (timeline === "90 days") {
      const count = 90;
      const start = startOfDay(addDays(now, -(count - 1)));

      return {
        count,
        bucketStart: (i) => addDays(start, i),
        bucketEnd: (i) => addDays(start, i + 1),
        labelFor: (i) => {
          const d = addDays(start, i);
          return formatMonthDay(d);
        },
        pillIndices: [0, 15, 30, 45, 60, 75, 89],
      };
    }

    if (timeline === "12 months") {
      const count = 12;
      const months = [
        "Jan",
        "Feb",
        "Mar",
        "Apr",
        "May",
        "Jun",
        "Jul",
        "Aug",
        "Sep",
        "Oct",
        "Nov",
        "Dec",
      ];

      const start = startOfMonth(addMonths(now, -(count - 1)));

      return {
        count,
        bucketStart: (i) => addMonths(start, i),
        bucketEnd: (i) => addMonths(start, i + 1),
        labelFor: (i) => months[addMonths(start, i).getMonth()],
        pillIndices: [0, 2, 4, 6, 8, 10, 11],
      };
    }

    const count = 64;
    const months = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];

    const start = startOfMonth(addMonths(now, -(count - 1)));

    return {
      count,
      bucketStart: (i) => addMonths(start, i),
      bucketEnd: (i) => addMonths(start, i + 1),
      labelFor: (i) => {
        const d = addMonths(start, i);
        return `${months[d.getMonth()]} ${d.getFullYear()}`;
      },
      pillIndices: [0, 12, 24, 36, 48, 63],
    };
  }, [
    timeline,
    nowMs,
    hasExactRange,
    rangeStartMs,
    rangeEndMs,
    rangeLabel,
  ]);

  const {
    seriesPurple,
    seriesGray,
    peopleByBucket,
    viewsByBucket,
    yMaxPurple,
    yMaxGray,
    bucketLabels,
    buyersByBucket,
    topSourceByBucket,
    visitorsByBucket,
    paymentsByBucket,
    apiEventsByBucket,
  } = useMemo(
    () =>
      buildRealChartData(
        bucketConfig,
        leads,
        payments,
        zernioAvatarByUsername,
        incomingMessageTimesByUsername,
      ),
    [
      bucketConfig,
      leads,
      payments,
      zernioAvatarByUsername,
      incomingMessageTimesByUsername,
    ],
  );

  return (
    <div
      className="relative h-[320px] w-full md:h-[400px]"
      style={{
        touchAction: "pan-y",
      }}
    >
      <VisitorsChartView
        height={400}
        bucketConfig={bucketConfig}
        seriesGray={seriesGray}
        seriesPurple={seriesPurple}
        peopleByBucket={peopleByBucket}
        viewsByBucket={viewsByBucket}
        bucketLabels={bucketLabels}
        buyersByBucket={buyersByBucket}
        topSourceByBucket={topSourceByBucket}
        paymentsByBucket={paymentsByBucket}
        apiEventsByBucket={apiEventsByBucket}
        periodLabel={timeline}
        legendItems={[
          { label: "Leads found", color: "#BBE62C" },
          { label: "DMs sent", color: "#D7D9DF" },
        ]}
        yMin={0}
        yMax={Math.max(
          1,
          yMaxPurple,
          yMaxGray,
        )}
        yMaxPurple={yMaxPurple}
        yMaxGray={yMaxGray}
        horizontalGuides={[
          {
            value:
              Math.max(
                1,
                yMaxPurple,
                yMaxGray,
              ) * 0.9,
            label: "90",
          },
          {
            value:
              Math.max(
                1,
                yMaxPurple,
                yMaxGray,
              ) * 0.5,
            label: "50",
          },
        ]}
        visitorsByBucket={visitorsByBucket}
      />
    </div>
  );
}