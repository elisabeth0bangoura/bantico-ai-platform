import { NextResponse } from "next/server";

import {
  getAdminAuth,
  getAdminDb,
} from "@/lib/firebase/admin";

export const runtime = "nodejs";

type SavedBoringAvatarVariant =
  | "marble"
  | "beam"
  | "pixel"
  | "sunset"
  | "ring"
  | "bauhaus";

type SavedBoringAvatar = {
  seed: string;
  colors: string[];
  variant: SavedBoringAvatarVariant;
};

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function getBearerToken(request: Request): string {
  const authorization = clean(request.headers.get("authorization"));

  return authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length).trim()
    : "";
}

function readBoringAvatar(value: unknown): SavedBoringAvatar | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const avatar = value as Record<string, unknown>;

  const seed =
    clean(avatar.seed) ||
    clean(avatar.name);

  const colors = Array.isArray(avatar.colors)
    ? avatar.colors.map(clean).filter(Boolean)
    : [];

  const storedVariant =
    clean(avatar.variant).toLowerCase();

  const variants: SavedBoringAvatarVariant[] = [
    "marble",
    "beam",
    "pixel",
    "sunset",
    "ring",
    "bauhaus",
  ];

  const variant = variants.includes(
    storedVariant as SavedBoringAvatarVariant,
  )
    ? (storedVariant as SavedBoringAvatarVariant)
    : undefined;

  if (!seed || colors.length === 0 || !variant) {
    return undefined;
  }

  return {
    seed,
    colors,
    variant,
  };
}

function readAvatarUrl(
  data: Record<string, unknown>,
): string | undefined {
  const candidates = [
    data.profileImageUrl,
    data.profilePhotoUrl,
    data.photoURL,
    data.photoUrl,
    data.imageUrl,
    data.avatarUrl,
    data.avatar_url,
    data.profilePicture,
    data.profilePictureUrl,
  ];

  for (const candidate of candidates) {
    const value = clean(candidate);

    if (value) {
      return value;
    }
  }

  return undefined;
}

async function findPersonByUid(
  adminDb: ReturnType<typeof getAdminDb>,
  uid: string,
) {
  if (!uid) {
    return undefined;
  }

  const organisations =
    await adminDb
      .collection("Organisation")
      .get();

  for (const organisationDocument of organisations.docs) {
    const workspaces =
      await organisationDocument.ref
        .collection("WorkSpace")
        .get();

    for (const workspaceDocument of workspaces.docs) {
      const personDocument =
        await workspaceDocument.ref
          .collection("People")
          .doc(uid)
          .get();

      if (personDocument.exists) {
        return personDocument;
      }
    }
  }

  return undefined;
}

async function findPersonByEmail(
  adminDb: ReturnType<typeof getAdminDb>,
  email: string,
) {
  const normalizedEmail =
    clean(email).toLowerCase();

  if (!normalizedEmail) {
    return undefined;
  }

  const organisations =
    await adminDb
      .collection("Organisation")
      .get();

  for (const organisationDocument of organisations.docs) {
    const workspaces =
      await organisationDocument.ref
        .collection("WorkSpace")
        .get();

    for (const workspaceDocument of workspaces.docs) {
      const people =
        await workspaceDocument.ref
          .collection("People")
          .get();

      for (const personDocument of people.docs) {
        const data =
          personDocument.data() as Record<string, unknown>;

        const personEmail =
          clean(data.email).toLowerCase();

        const gmailEmail =
          clean(data.gmailEmail).toLowerCase();

        if (
          personEmail === normalizedEmail ||
          gmailEmail === normalizedEmail
        ) {
          return personDocument;
        }
      }
    }
  }

  return undefined;
}

async function callerHasInternalAccess(
  adminDb: ReturnType<typeof getAdminDb>,
  uid: string,
): Promise<boolean> {
  if (!uid) {
    return false;
  }

  const organisations =
    await adminDb
      .collection("Organisation")
      .get();

  for (const organisationDocument of organisations.docs) {
    const workspaces =
      await organisationDocument.ref
        .collection("WorkSpace")
        .get();

    for (const workspaceDocument of workspaces.docs) {
      const personDocument =
        await workspaceDocument.ref
          .collection("People")
          .doc(uid)
          .get();

      if (!personDocument.exists) {
        continue;
      }

      const workspaceData =
        workspaceDocument.data() ?? {};

      const billing =
        workspaceData.billing &&
        typeof workspaceData.billing === "object" &&
        !Array.isArray(workspaceData.billing)
          ? (workspaceData.billing as Record<string, unknown>)
          : undefined;

      if (billing?.internalAccess === true) {
        return true;
      }
    }
  }

  return false;
}

export async function POST(request: Request) {
  try {
    const token =
      getBearerToken(request);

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

    const adminAuth =
      getAdminAuth();

    const adminDb =
      getAdminDb();

    const decoded =
      await adminAuth.verifyIdToken(token);

    const hasInternalAccess =
      await callerHasInternalAccess(
        adminDb,
        decoded.uid,
      );

    if (!hasInternalAccess) {
      return NextResponse.json(
        {
          error: "Forbidden",
        },
        {
          status: 403,
        },
      );
    }

    const body =
      (await request.json()) as {
        userId?: unknown;
        email?: unknown;
      };

    const userId =
      clean(body.userId);

    const email =
      clean(body.email);

    if (!userId && !email) {
      return NextResponse.json(
        {
          error: "Missing userId or email",
        },
        {
          status: 400,
        },
      );
    }

    let personDocument =
      userId
        ? await findPersonByUid(
            adminDb,
            userId,
          )
        : undefined;

    if (!personDocument && email) {
      personDocument =
        await findPersonByEmail(
          adminDb,
          email,
        );
    }

    if (!personDocument) {
      return NextResponse.json(
        {
          error: "People document not found",
        },
        {
          status: 404,
        },
      );
    }

    const personData =
      personDocument.data() as Record<string, unknown>;

    const boringAvatar =
      readBoringAvatar(
        personData.boringAvatar,
      );

    const avatarUrl =
      readAvatarUrl(
        personData,
      );

    return NextResponse.json({
      boringAvatar,
      avatarUrl,
    });
  } catch (error) {
    console.error(
      "[admin/people-avatar] failed:",
      error,
    );

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not load People avatar",
      },
      {
        status: 500,
      },
    );
  }
}
