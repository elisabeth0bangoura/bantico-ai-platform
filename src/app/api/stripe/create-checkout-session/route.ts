import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";

import {
  adminAuth,
  adminDb,
} from "@/lib/firebaseAdmin";

import { stripe } from "@/lib/stripeServer";

/*
 * Bantico sells one plan: Pro, $49/month.
 * Whatever plan/interval the app sends ("team", "pro", ...), checkout
 * always charges this price. The browser never picks the price.
 */
const BANTICO_PLAN = "pro";
const BANTICO_INTERVAL = "month";
const PRO_MONTHLY_FALLBACK = "price_1UCuLjL7DBXgeqF3wsn3i90o";

function getProPriceId(): string {
  return (
    String(process.env.STRIPE_PRICE_PRO_MONTHLY ?? "").trim() ||
    PRO_MONTHLY_FALLBACK
  );
}

export const runtime = "nodejs";

const PRODUCTION_APP_URL = "https://app.bantico.com";

function getBearerToken(request: Request): string | null {
  const authorization = request.headers.get("authorization");

  if (!authorization?.startsWith("Bearer ")) {
    return null;
  }

  return authorization.slice("Bearer ".length).trim();
}

/**
 * Resolve the Bantico app URL safely.
 *
 * Production always uses:
 * https://app.bantico.com
 *
 * Localhost remains available for local testing.
 */
function getAppUrl(request: Request): string {
  const configured = String(
    process.env.NEXT_PUBLIC_APP_URL ?? "",
  )
    .trim()
    .replace(/\/$/, "");

  if (
    configured === "http://localhost:3000" ||
    configured === "http://localhost:3001" ||
    configured === PRODUCTION_APP_URL
  ) {
    return configured;
  }

  const requestOrigin = new URL(request.url).origin;

  if (
    requestOrigin === "http://localhost:3000" ||
    requestOrigin === "http://localhost:3001" ||
    requestOrigin === PRODUCTION_APP_URL
  ) {
    return requestOrigin;
  }

  return PRODUCTION_APP_URL;
}

export async function POST(request: Request) {
  try {
    // ─────────────────────────────────────────
    // 1. Verify the signed-in Firebase user
    // ─────────────────────────────────────────

    const token = getBearerToken(request);

    if (!token) {
      return NextResponse.json(
        {
          error: "Unauthorized",
        },
        {
          status: 401,
        },
      );
    }

    const decoded = await adminAuth.verifyIdToken(token);

    // ─────────────────────────────────────────
    // 2. Read checkout selection
    // ─────────────────────────────────────────

    const body = (await request.json()) as {
      organisationId?: unknown;
      workspaceId?: unknown;
    };

    const organisationId = String(
      body.organisationId ?? "",
    ).trim();

    const workspaceId = String(
      body.workspaceId ?? "",
    ).trim();

    const plan = BANTICO_PLAN;
    const interval = BANTICO_INTERVAL;

    if (!organisationId || !workspaceId) {
      return NextResponse.json(
        {
          error: "Organisation or workspace ID is missing.",
        },
        {
          status: 400,
        },
      );
    }

    // ─────────────────────────────────────────
    // 3. Resolve canonical Bantico workspace
    //
    // Organisation/{organisationId}
    //   /WorkSpace/{workspaceId}
    //     /People/{uid}
    // ─────────────────────────────────────────

    const organisationRef = adminDb
      .collection("Organisation")
      .doc(organisationId);

    const workspaceRef = organisationRef
      .collection("WorkSpace")
      .doc(workspaceId);

    const personRef = workspaceRef
      .collection("People")
      .doc(decoded.uid);

    const [
      organisationSnapshot,
      workspaceSnapshot,
      personSnapshot,
    ] = await Promise.all([
      organisationRef.get(),
      workspaceRef.get(),
      personRef.get(),
    ]);

    if (!organisationSnapshot.exists) {
      console.error(
        "[Stripe Checkout] Organisation not found",
        {
          organisationId,
          workspaceId,
          uid: decoded.uid,
          firebaseProject:
            process.env.FIREBASE_PROJECT_ID ??
            process.env.FIREBASE_ADMIN_PROJECT_ID ??
            process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
        },
      );

      return NextResponse.json(
        {
          error: "Organisation not found",
        },
        {
          status: 404,
        },
      );
    }

    if (!workspaceSnapshot.exists) {
      console.error(
        "[Stripe Checkout] Canonical WorkSpace not found",
        {
          path: `Organisation/${organisationId}/WorkSpace/${workspaceId}`,
          uid: decoded.uid,
          firebaseProject:
            process.env.FIREBASE_PROJECT_ID ??
            process.env.FIREBASE_ADMIN_PROJECT_ID ??
            process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
        },
      );

      return NextResponse.json(
        {
          error: "Bantico WorkSpace not found",
        },
        {
          status: 404,
        },
      );
    }

    const organisationData =
      organisationSnapshot.data() ?? {};

    const workspaceData =
      workspaceSnapshot.data() ?? {};

    const personData =
      personSnapshot.data() ?? {};

    const isOwner =
      organisationData.ownerUid === decoded.uid ||
      workspaceData.ownerUid === decoded.uid;

    const isActivePerson =
      personSnapshot.exists &&
      personData.status !== "inactive" &&
      personData.status !== "disabled" &&
      personData.status !== "removed";

    if (!isOwner && !isActivePerson) {
      return NextResponse.json(
        {
          error: "You do not have access to this Bantico workspace.",
        },
        {
          status: 403,
        },
      );
    }

    // ─────────────────────────────────────────
    // 4. Resolve Stripe Price
    // ─────────────────────────────────────────

    const priceId = getProPriceId();

    // ─────────────────────────────────────────
    // 5. Reuse/create Stripe customer
    // ─────────────────────────────────────────

    const currentBilling =
      workspaceData.billing &&
      typeof workspaceData.billing === "object"
        ? (workspaceData.billing as Record<string, unknown>)
        : {};

    let stripeCustomerId =
      typeof currentBilling.stripeCustomerId === "string"
        ? currentBilling.stripeCustomerId
        : undefined;

    if (!stripeCustomerId) {
      const customer = await stripe.customers.create({
        email: decoded.email ?? undefined,
        name:
          workspaceData.workspaceName ??
          workspaceData.name ??
          decoded.name ??
          undefined,
        metadata: {
          organisationId,
          workspaceId,
          userId: decoded.uid,
        },
      });

      stripeCustomerId = customer.id;

      await workspaceRef.set(
        {
          billing: {
            ...currentBilling,
            stripeCustomerId,
            userId: decoded.uid,
            updatedAt: FieldValue.serverTimestamp(),
          },
        },
        {
          merge: true,
        },
      );
    }

    // ─────────────────────────────────────────
    // 6. Create Stripe Checkout
    //
    // Checkout only creates the Stripe subscription session.
    // Subscription state and sourcing-credit entitlements are handled
    // after Stripe confirms payment.
    // ─────────────────────────────────────────

    const appUrl = getAppUrl(request);

    const metadata = {
      organisationId,
      workspaceId,
      userId: decoded.uid,
      plan,
      interval,
    };

    console.log(
      "[Stripe Checkout] Creating session",
      {
        organisationId,
        workspaceId,
        plan,
        interval,
        appUrl,
      },
    );

    const session =
      await stripe.checkout.sessions.create({
        mode: "subscription",
        customer: stripeCustomerId,
        line_items: [
          {
            price: priceId,
            quantity: 1,
          },
        ],
        success_url:
          `${appUrl}/signup/payment-success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url:
          `${appUrl}/billing`,
        client_reference_id: workspaceId,
        metadata,
        subscription_data: {
          metadata,
        },
        billing_address_collection: "required",
        tax_id_collection: {
          enabled: true,
        },
        customer_update: {
          name: "auto",
          address: "auto",
        },
      });

    if (!session.url) {
      throw new Error(
        "Stripe Checkout did not return a URL.",
      );
    }

    return NextResponse.json({
      url: session.url,
      organisationId,
      workspaceId,
    });
  } catch (error) {
    console.error(
      "[Stripe Checkout]",
      error,
    );

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not create Stripe Checkout session.",
      },
      {
        status: 500,
      },
    );
  }
}