"use client";

import {
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  deleteUser,
  getAdditionalUserInfo,
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithCustomToken,
  signInWithPopup,
  signOut,
} from "firebase/auth";
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  query as firestoreQuery,
  where,
} from "firebase/firestore";
import axios from "axios";

import { app, db } from "../../lib/firebaseClient";

const REQUEST_LOGIN_EMAIL_CODE_URL =
  process.env.NEXT_PUBLIC_REQUEST_LOGIN_EMAIL_CODE_URL;
const GET_LOGIN_AUTH_TOKEN_URL =
  process.env.NEXT_PUBLIC_GET_LOGIN_AUTH_TOKEN_URL;

const NO_BANTICO_ACCOUNT_MESSAGE =
  "No Bantico account was found for this email. Please create a new account.";


type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

class NoBanticoAccountError extends Error {
  constructor() {
    super(NO_BANTICO_ACCOUNT_MESSAGE);
    this.name = "NoBanticoAccountError";
  }
}

const ORGANISATION_ID_KEY =
  "bantico.signup.organisationId";
const WORKSPACE_ID_KEY =
  "bantico.signup.workspaceId";

function cleanWorkspaceId(
  value: unknown,
) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function persistWorkspaceIds(
  ids: BanticoWorkspaceContext,
) {
  if (
    typeof window ===
    "undefined"
  ) {
    return;
  }

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_KEY,
      ids.organisationId,
    );
    window.sessionStorage.setItem(
      WORKSPACE_ID_KEY,
      ids.workspaceId,
    );
    window.localStorage.setItem(
      "banticoOrganisationId",
      ids.organisationId,
    );
    window.localStorage.setItem(
      "organisationId",
      ids.organisationId,
    );
    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      ids.workspaceId,
    );
    window.localStorage.setItem(
      "workspaceId",
      ids.workspaceId,
    );
  } catch {
    // Storage must never block auth routing.
  }
}

function readStoredWorkspaceIds():
  BanticoWorkspaceContext {
  if (
    typeof window ===
    "undefined"
  ) {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  try {
    return {
      organisationId:
        window.sessionStorage
          .getItem(
            ORGANISATION_ID_KEY,
          )
          ?.trim() ||
        window.localStorage
          .getItem(
            "banticoOrganisationId",
          )
          ?.trim() ||
        window.localStorage
          .getItem(
            "organisationId",
          )
          ?.trim() ||
        "",
      workspaceId:
        window.sessionStorage
          .getItem(
            WORKSPACE_ID_KEY,
          )
          ?.trim() ||
        window.localStorage
          .getItem(
            "bantico:selectedWorkspaceId",
          )
          ?.trim() ||
        window.localStorage
          .getItem(
            "workspaceId",
          )
          ?.trim() ||
        "",
    };
  } catch {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }
}

function clearStoredWorkspaceIds() {
  if (
    typeof window ===
    "undefined"
  ) {
    return;
  }

  try {
    window.sessionStorage.removeItem(
      ORGANISATION_ID_KEY,
    );
    window.sessionStorage.removeItem(
      WORKSPACE_ID_KEY,
    );
    window.localStorage.removeItem(
      "banticoOrganisationId",
    );
    window.localStorage.removeItem(
      "organisationId",
    );
    window.localStorage.removeItem(
      "bantico:selectedWorkspaceId",
    );
    window.localStorage.removeItem(
      "workspaceId",
    );
  } catch {
    // Storage cleanup must never block auth routing.
  }
}

function isPermissionDenied(
  error: unknown,
) {
  if (
    typeof error !== "object" ||
    error === null ||
    !("code" in error)
  ) {
    return false;
  }

  const code = String(
    (error as { code?: unknown }).code ?? "",
  );

  return code === "permission-denied" ||
    code === "firestore/permission-denied";
}

async function resolveBanticoWorkspaceContext(
  uid: string,
): Promise<BanticoWorkspaceContext> {
  const stored =
    readStoredWorkspaceIds();

  if (
    stored.organisationId &&
    stored.workspaceId
  ) {
    try {
      const storedWorkspace =
        await getDoc(
          doc(
            db,
            "Organisation",
            stored.organisationId,
            "WorkSpace",
            stored.workspaceId,
          ),
        );

      if (
        storedWorkspace.exists()
      ) {
        return stored;
      }

      clearStoredWorkspaceIds();
    } catch (error: unknown) {
      if (!isPermissionDenied(error)) {
        throw error;
      }

      // IDs can belong to a previous test account or removed workspace.
      // Discard them and securely dashboard this authenticated user's access.
      clearStoredWorkspaceIds();
    }
  }

  const organisations =
    await getDocs(
      firestoreQuery(
        collection(
          db,
          "Organisation",
        ),
        where(
          "ownerUid",
          "==",
          uid,
        ),
        limit(5),
      ),
    );

  const selectedWorkspaceHint =
    typeof window !==
    "undefined"
      ? (
          window.localStorage.getItem(
            "bantico:selectedWorkspaceId",
          ) ||
          window.localStorage.getItem(
            "workspaceId",
          ) ||
          ""
        ).trim()
      : "";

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
        organisationData.currentWorkspaceId,
      );

    const workspaceCandidates =
      Array.from(
        new Set(
          [
            selectedWorkspaceHint,
            currentWorkspaceId,
          ].filter(Boolean),
        ),
      );

    for (
      const workspaceId
      of workspaceCandidates
    ) {
      const workspaceSnapshot =
        await getDoc(
          doc(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
            workspaceId,
          ),
        );

      if (
        workspaceSnapshot.exists()
      ) {
        const result = {
          organisationId,
          workspaceId,
        };

        persistWorkspaceIds(
          result,
        );

        return result;
      }
    }

    const workspaces =
      await getDocs(
        firestoreQuery(
          collection(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
          ),
          where(
            "ownerUid",
            "==",
            uid,
          ),
          limit(5),
        ),
      );

    if (
      !workspaces.empty
    ) {
      const result = {
        organisationId,
        workspaceId:
          workspaces.docs[0].id,
      };

      persistWorkspaceIds(
        result,
      );

      return result;
    }
  }

  const people =
    await getDocs(
      firestoreQuery(
        collectionGroup(
          db,
          "People",
        ),
        where(
          "uid",
          "==",
          uid,
        ),
        limit(10),
      ),
    );

  for (
    const personDocument
    of people.docs
  ) {
    const data =
      personDocument.data() as
        Record<string, unknown>;

    const status =
      cleanWorkspaceId(
        data.status,
      ).toLowerCase();

    if (
      status === "disabled" ||
      status === "inactive"
    ) {
      continue;
    }

    const organisationId =
      cleanWorkspaceId(
        data.organisationId,
      ) ||
      cleanWorkspaceId(
        data.organizationId,
      );

    const workspaceId =
      cleanWorkspaceId(
        data.workspaceId,
      ) ||
      cleanWorkspaceId(
        data.workSpaceId,
      );

    if (
      !organisationId ||
      !workspaceId
    ) {
      continue;
    }

    const result = {
      organisationId,
      workspaceId,
    };

    persistWorkspaceIds(
      result,
    );

    return result;
  }

  throw new NoBanticoAccountError();
}

function buildDiscoverUrl(
  uid: string,
  workspace:
    BanticoWorkspaceContext,
) {
  const params =
    new URLSearchParams({
      organisationId:
        workspace.organisationId,
      workspaceId:
        workspace.workspaceId,
      userId:
        uid,
    });

  return `/admin/dashboard?${params.toString()}`;
}

type WorkspaceMembership = {
  id: string;
  businessId: string;
  ownerUid: string;
  role: string;
  status: string;
  accessScope: string;
  projectIds: string[];
  defaultProjectId: string;
};

type InviteContext = {
  isTeamInvite: boolean;
  businessId: string;
  inviteId: string;
  token: string;
  nextUrl: string;
};

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function safeString(value: unknown) {
  return String(value ?? "").trim();
}

function getAxiosError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as
      | { error?: string; message?: string }
      | undefined;

    return (
      data?.error ||
      data?.message ||
      error.message ||
      "Something went wrong."
    );
  }

  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}

function normalizeInternalPath(value: string | null) {
  const path = safeString(value);

  if (!path || !path.startsWith("/") || path.startsWith("//")) {
    return "";
  }

  return path;
}

function getInviteContextFromNext(nextValue: string): InviteContext {
  const cleanNext = normalizeInternalPath(nextValue);

  if (!cleanNext) {
    return {
      isTeamInvite: false,
      businessId: "",
      inviteId: "",
      token: "",
      nextUrl: "",
    };
  }

  try {
    const url = new URL(cleanNext, "https://app.bantico.com");
    const parts = url.pathname.split("/").filter(Boolean);
    const inviteIndex = parts.findIndex(
      (part, index) => part === "invite" && parts[index - 1] === "team",
    );

    if (inviteIndex === -1) {
      return {
        isTeamInvite: false,
        businessId: "",
        inviteId: "",
        token: "",
        nextUrl: cleanNext,
      };
    }

    const businessId = safeString(parts[inviteIndex + 1]);
    const inviteId = safeString(parts[inviteIndex + 2]);
    const token = safeString(url.searchParams.get("token"));

    return {
      isTeamInvite: Boolean(businessId && inviteId && token),
      businessId,
      inviteId,
      token,
      nextUrl: `${url.pathname}${url.search}`,
    };
  } catch {
    return {
      isTeamInvite: false,
      businessId: "",
      inviteId: "",
      token: "",
      nextUrl: cleanNext,
    };
  }
}

function buildUrl(path: string, params: Record<string, string>) {
  const searchParams = new URLSearchParams();

  Object.entries(params).forEach(([key, value]) => {
    if (safeString(value)) {
      searchParams.set(key, safeString(value));
    }
  });

  const query = searchParams.toString();
  return query ? `${path}?${query}` : path;
}

function isActiveStatus(value: unknown) {
  const status = safeString(value || "active").toLowerCase();

  return (
    status !== "inactive" && status !== "deleted" && status !== "removed"
  );
}

async function getOwnerWorkspace(
  uid: string,
): Promise<WorkspaceMembership | null> {
  const businessSnap = await getDoc(doc(db, "businesses", uid));

  if (!businessSnap.exists()) return null;

  const data = businessSnap.data() as any;

  if (!isActiveStatus(data.status)) return null;

  const projectIds = Array.isArray(data.projectIds)
    ? data.projectIds.map(String)
    : [];

  const defaultProjectId =
    safeString(data.currentProjectId) ||
    safeString(data.lastConnectedProjectId) ||
    safeString(data.lastStripeProjectId) ||
    safeString(data.lastStripeSyncProjectId) ||
    safeString(data.onboarding?.currentProjectId) ||
    (projectIds[0] ? String(projectIds[0]) : "");

  return {
    id: uid,
    businessId: uid,
    ownerUid: uid,
    role: "owner",
    status: safeString(data.status || "active"),
    accessScope: "all_projects",
    projectIds: [],
    defaultProjectId,
  };
}

async function getFirstWorkspaceMembership(
  uid: string,
): Promise<WorkspaceMembership | null> {
  const snap = await getDocs(
    collection(db, "users", uid, "WorkspaceMemberships"),
  );

  const memberships = snap.docs
    .map((membershipDoc) => {
      const data = membershipDoc.data() as any;
      const businessId = safeString(
        data.businessId || data.ownerUid || membershipDoc.id,
      );
      const ownerUid = safeString(
        data.ownerUid || data.businessId || membershipDoc.id,
      );

      return {
        id: membershipDoc.id,
        businessId,
        ownerUid,
        role: safeString(data.role || "member"),
        status: safeString(data.status || "active"),
        accessScope: safeString(data.accessScope || "all_projects"),
        projectIds: Array.isArray(data.projectIds)
          ? data.projectIds.map(String)
          : [],
        defaultProjectId:
          safeString(data.defaultProjectId) ||
          safeString(data.currentProjectId) ||
          (Array.isArray(data.projectIds) && data.projectIds[0]
            ? String(data.projectIds[0])
            : ""),
      } satisfies WorkspaceMembership;
    })
    .filter(
      (membership) =>
        membership.businessId && isActiveStatus(membership.status),
    );

  return memberships[0] || null;
}

function GoogleIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-4 w-4"
      viewBox="0 0 2444 2501"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g clipPath="url(#google-clip)">
        <path
          d="M2443.99 1278.22C2443.99 1175.74 2435.67 1100.95 2417.68 1023.4H1247.42V1485.96H1934.33C1920.49 1600.91 1845.7 1774.03 1679.51 1890.35L1677.18 1905.84L2047.19 2192.48L2072.83 2195.04C2308.26 1977.61 2443.99 1657.69 2443.99 1278.22Z"
          fill="#4285F4"
        />
        <path
          d="M1247.42 2496.95C1583.95 2496.95 1866.47 2386.15 2072.83 2195.04L1679.51 1890.35C1574.26 1963.75 1432.99 2014.99 1247.42 2014.99C917.809 2014.99 638.057 1797.57 538.334 1497.04L523.716 1498.28L138.971 1796.04L133.939 1810.03C338.905 2217.19 759.922 2496.95 1247.42 2496.95Z"
          fill="#34A853"
        />
        <path
          d="M538.334 1497.04C512.021 1419.49 496.792 1336.39 496.792 1250.53C496.792 1164.65 512.021 1081.56 536.949 1004.01L536.252 987.491L146.685 684.949L133.939 691.012C49.4625 859.974 0.989746 1049.71 0.989746 1250.53C0.989746 1451.34 49.4625 1641.07 133.939 1810.03L538.334 1497.04Z"
          fill="#FBBC05"
        />
        <path
          d="M1247.42 486.046C1481.47 486.046 1639.34 587.145 1729.37 671.631L2081.14 328.168C1865.1 127.355 1583.95 4.09668 1247.42 4.09668C759.922 4.09668 338.905 283.849 133.939 691.012L536.949 1004.01C638.058 703.481 917.809 486.046 1247.42 486.046Z"
          fill="#EB4335"
        />
      </g>
      <defs>
        <clipPath id="google-clip">
          <rect
            width="2443"
            height="2500"
            fill="white"
            transform="translate(0.989746 0.525391)"
          />
        </clipPath>
      </defs>
    </svg>
  );
}


function MailIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-[17px] w-[17px] shrink-0"
      fill="none"
    >
      <rect
        x="3"
        y="5.5"
        width="18"
        height="13"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path
        d="m4.4 7 7.6 5.7L19.6 7"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BanticoBrandMark() {
  return (
    <div className="bt-brand" aria-label="Bantico">
      <img src="/Bantico_logo.svg" width={29} height={29} alt="" draggable={false} />
      <span>Bantico</span>
    </div>
  );
}

function ChevronMark() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>;
}

function BanticoPixelBlastBackground() {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const CELL = 5;          // grid step in px
    const DOT = 3;           // pixel size inside each cell (gap = CELL - DOT)
    const SCALE = 2.6;       // clouds across the width (higher = smaller clouds)
    const SPEED = 0.06;      // drift speed
    const SPLIT = 0.012;     // how far the colours split on the edges
    const FRINGE: Record<number, string> = {
      7: "#d9d9d9",  // all channels → light grey (Serus gray-400)
      4: "#f6b4d0",  // pink
      2: "#bfe8c4",  // green
      1: "#b9d8ff",  // blue
      6: "#f7dfa0",  // yellow
      3: "#b5e6ea",  // cyan
      5: "#d4c4f7",  // lavender
    };
    // 8x8 Bayer matrix → thresholds 0..1
    const B8 = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38,
      60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25,
      15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21].map((v) => (v + .5) / 64);
    // Small value-noise + fbm for soft cloud shapes.
    const hash = (x: number, y: number) => {
      const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
      return n - Math.floor(n);
    };
    const noise = (x: number, y: number) => {
      const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
      const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
    let t = 0;
    const cloud = (x: number, y: number) => {
      const n = noise(x + t, y - t * .4) * .55 + noise(x * 2.1 - t * .7, y * 2.1 + t * .3) * .3
        + noise(x * 4.3 + t * .5, y * 4.3) * .15;
      return Math.max(0, Math.min(1, (n - .42) * 3.2));   // contrast → clear clouds and empty gaps
    };
    let w = 0, h = 0, raf = 0, last = 0;
    const resize = () => {
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      const cols = Math.ceil(w / CELL), rows = Math.ceil(h / CELL);
      const paths: Record<number, Path2D> = {};
      for (let r = 0; r < rows; r++) {
        const ny = ((r * CELL) / Math.max(w, 1)) * SCALE;
        for (let c = 0; c < cols; c++) {
          const nx = ((c * CELL) / Math.max(w, 1)) * SCALE;
          const th = B8[(c & 7) + (r & 7) * 8];
          const m = (cloud(nx - SPLIT, ny) > th ? 4 : 0) | (cloud(nx, ny) > th ? 2 : 0)
            | (cloud(nx + SPLIT, ny + SPLIT) > th ? 1 : 0);
          if (!m) continue;
          (paths[m] ||= new Path2D()).rect(c * CELL, r * CELL, DOT, DOT);
        }
      }
      for (const key of Object.keys(paths)) {
        ctx.fillStyle = FRINGE[Number(key)];
        ctx.fill(paths[Number(key)]);
      }
    };
    const loop = (now: number) => {
      if (!document.hidden && now - last > 50) {          // ~20 fps is plenty
        t += SPEED * ((now - last) / 50 || 1) * .2; last = now; draw();
      }
      raf = requestAnimationFrame(loop);
    };
    resize();
    draw();
    setShown(true);
    if (!still) raf = requestAnimationFrame(loop);
    const onResize = () => { resize(); draw(); };
    window.addEventListener("resize", onResize);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", onResize); };
  }, []);
  return (
    <div className="bt-pixel-blast" aria-hidden="true">
      <canvas ref={ref} style={{ opacity: shown ? 1 : 0 }} />
    </div>
  );
}



function LoginFallback() {
  return (
    <div className="flex h-screen w-screen items-center justify-center bg-white text-sm text-zinc-500">
      Loading...
    </div>
  );
}

function LoginPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [step, setStep] = useState<"email" | "verify" | "check_inbox">("email");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [authResolved, setAuthResolved] = useState(false);
  const [lastUsedMethod, setLastUsedMethod] = useState<"google" | "email" | null>(null);

  const [err, setErr] = useState<string | null>(null);
  const [digits, setDigits] = useState<string[]>([
    "",
    "",
    "",
    "",
    "",
    "",
  ]);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const verifyingRef = useRef(false);

  useEffect(() => {
    try {
      const previous = window.localStorage.getItem("bantico:lastSignInMethod");
      if (previous === "google" || previous === "email") setLastUsedMethod(previous);
    } catch { /* Login should work even with browser storage disabled. */ }
  }, []);

  function rememberMethod(method: "google" | "email") {
    setLastUsedMethod(method);
    try { window.localStorage.setItem("bantico:lastSignInMethod", method); }
    catch { /* Optional only. */ }
  }

  const auth = useMemo(() => getAuth(app), []);
  const googleProvider = useMemo(() => new GoogleAuthProvider(), []);
  const hasEmailInput = email.trim().length > 0;

  const nextPath = useMemo(
    () => normalizeInternalPath(searchParams.get("next")),
    [searchParams],
  );
  const inviteContext = useMemo(
    () => getInviteContextFromNext(nextPath),
    [nextPath],
  );
  const isTeamInviteLogin = inviteContext.isTeamInvite;

  const loginHint = useMemo(
    () =>
      safeString(
        searchParams.get("login_hint") ||
          searchParams.get("email"),
      ).toLowerCase(),
    [searchParams],
  );

  useEffect(() => {
    let settled = false;
    let unsubscribe =
      () => {};

    unsubscribe =
      onAuthStateChanged(
        auth,
        (user) => {
          if (settled) {
            return;
          }

          settled = true;
          unsubscribe();

          if (user) {
            if (
              isTeamInviteLogin &&
              inviteContext.nextUrl
            ) {
              router.replace(
                inviteContext.nextUrl,
              );
              return;
            }

            if (
              nextPath &&
              !isTeamInviteLogin
            ) {
              router.replace(
                nextPath,
              );
              return;
            }

            void (
              async () => {
                try {
                  const workspace =
                    await resolveBanticoWorkspaceContext(
                      user.uid,
                    );

                  router.replace(
                    buildDiscoverUrl(
                      user.uid,
                      workspace,
                    ),
                  );
                } catch (
                  workspaceError
                ) {
                  console.error(
                    "Failed to resolve workspace for authenticated login redirect:",
                    workspaceError,
                  );

                  if (
                    workspaceError instanceof
                    NoBanticoAccountError
                  ) {
                    await signOut(auth);
                    setErr(
                      NO_BANTICO_ACCOUNT_MESSAGE,
                    );
                  }

                  setAuthResolved(
                    true,
                  );
                }
              }
            )();

            return;
          }

          setAuthResolved(
            true,
          );
        },
      );

    return () => {
      settled = true;
      unsubscribe();
    };
  }, [
    auth,
    inviteContext.nextUrl,
    isTeamInviteLogin,
    nextPath,
    router,
  ]);

  useEffect(() => {
    if (
      isTeamInviteLogin &&
      loginHint &&
      isValidEmail(loginHint)
    ) {
      setEmail((current) => current || loginHint);
    }
  }, [isTeamInviteLogin, loginHint]);

  async function routeAfterLogin(uid: string) {
    if (isTeamInviteLogin && inviteContext.nextUrl) {
      router.replace(inviteContext.nextUrl);
      return;
    }

    if (nextPath && !isTeamInviteLogin) {
      router.replace(nextPath);
      return;
    }

    const workspace =
      await resolveBanticoWorkspaceContext(
        uid,
      );

    router.replace(
      buildDiscoverUrl(
        uid,
        workspace,
      ),
    );
  }

  async function requestLoginCode() {
    const cleanEmail = email.trim().toLowerCase();

    if (!isValidEmail(cleanEmail)) {
      setErr("Please enter a valid email address.");
      return;
    }

    if (!REQUEST_LOGIN_EMAIL_CODE_URL) {
      setErr("Email sign-in is temporarily unavailable. Please try again later.");
      return;
    }

    if (nextPath.startsWith("/team/invite/") && !isTeamInviteLogin) {
      setErr("Invite link is missing required details.");
      return;
    }

    setBusy(true);
    setErr(null);
    verifyingRef.current = false;

    try {
      await axios.post(
        REQUEST_LOGIN_EMAIL_CODE_URL,
        {
          email: cleanEmail,
          authContext: isTeamInviteLogin ? "team_invite" : "login",
          businessId: inviteContext.businessId || undefined,
          ownerUid: inviteContext.businessId || undefined,
          inviteId: inviteContext.inviteId || undefined,
          token: inviteContext.token || undefined,
          next: isTeamInviteLogin ? inviteContext.nextUrl : undefined,
        },
        {
          headers: {
            "Content-Type": "application/json",
          },
        },
      );

      setEmail(cleanEmail);
      setDigits(["", "", "", "", "", ""]);

      if (isTeamInviteLogin) {
        setStep("check_inbox");
      } else {
        setStep("verify");
        window.setTimeout(() => inputRefs.current[0]?.focus(), 50);
      }
    } catch (error: unknown) {
      setErr(getAxiosError(error));
    } finally {
      setBusy(false);
    }
  }

  async function continueWithGoogle() {
    if (busy) return;

    setBusy(true);
    setErr(null);

    try {
      googleProvider.setCustomParameters({
        prompt: "select_account",
        ...(isTeamInviteLogin && (loginHint || email.trim())
          ? { login_hint: loginHint || email.trim().toLowerCase() }
          : {}),
      });
      const credential = await signInWithPopup(auth, googleProvider);

      /*
       * Firebase creates an Auth identity on the first Google sign-in even
       * from /login. That is not a completed Bantico account. Only /signup
       * may continue into Organisation / WorkSpace / People creation.
       */
      if (
        getAdditionalUserInfo(
          credential,
        )?.isNewUser
      ) {
        try {
          await deleteUser(
            credential.user,
          );
        } catch (cleanupError) {
          console.error(
            "Failed to remove provisional login user:",
            cleanupError,
          );
          await signOut(auth);
        }

        setErr(
          NO_BANTICO_ACCOUNT_MESSAGE,
        );
        return;
      }

      rememberMethod("google");
      await routeAfterLogin(credential.user.uid);
    } catch (error: unknown) {
      console.error(
        "Google login failed:",
        error,
      );

      if (
        error instanceof
        NoBanticoAccountError
      ) {
        await signOut(auth);
        setErr(
          NO_BANTICO_ACCOUNT_MESSAGE,
        );
      } else {
        setErr(getAxiosError(error));
      }
    } finally {
      setBusy(false);
    }
  }

  async function verifyCodeAndContinue(codeOverride?: string) {
    const enteredCode = (codeOverride ?? digits.join("")).trim();
    const cleanEmail = email.trim().toLowerCase();

    if (verifyingRef.current) return;

    if (!/^\d{6}$/.test(enteredCode)) {
      setErr("Please enter the 6-digit code.");
      return;
    }

    if (!GET_LOGIN_AUTH_TOKEN_URL) {
      setErr("Verification is temporarily unavailable. Please try again later.");
      return;
    }

    if (nextPath.startsWith("/team/invite/") && !isTeamInviteLogin) {
      setErr("Invite link is missing required details.");
      return;
    }

    verifyingRef.current = true;
    setBusy(true);
    setErr(null);

    try {
      const response = await axios.post(
        GET_LOGIN_AUTH_TOKEN_URL,
        {
          email: cleanEmail,
          code: enteredCode,
          authContext: isTeamInviteLogin ? "team_invite" : "login",
          businessId: inviteContext.businessId || undefined,
          ownerUid: inviteContext.businessId || undefined,
          inviteId: inviteContext.inviteId || undefined,
          token: inviteContext.token || undefined,
        },
        {
          headers: {
            "Content-Type": "application/json",
          },
        },
      );

      const credential = await signInWithCustomToken(
        auth,
        response.data.customToken,
      );

      rememberMethod("email");
      await routeAfterLogin(credential.user.uid);
    } catch (error: unknown) {
      console.error(
        "Email-code login failed:",
        error,
      );

      if (
        error instanceof
        NoBanticoAccountError
      ) {
        await signOut(auth);
        setErr(
          NO_BANTICO_ACCOUNT_MESSAGE,
        );
      } else {
        setErr(getAxiosError(error));
      }
      verifyingRef.current = false;
    } finally {
      setBusy(false);
    }
  }

  async function resendCode() {
    if (busy) return;

    verifyingRef.current = false;
    setDigits(["", "", "", "", "", ""]);
    await requestLoginCode();
  }

  function handleDigitChange(index: number, value: string) {
    const onlyDigit = value.replace(/\D/g, "").slice(-1);
    const nextDigits = [...digits];

    nextDigits[index] = onlyDigit;
    setDigits(nextDigits);
    setErr(null);

    if (onlyDigit && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }

    const joined = nextDigits.join("");

    if (
      joined.length === 6 &&
      !nextDigits.includes("") &&
      !busy &&
      !verifyingRef.current
    ) {
      void verifyCodeAndContinue(joined);
    }
  }

  function handleKeyDown(
    index: number,
    event: KeyboardEvent<HTMLInputElement>,
  ) {
    if (event.key === "Backspace") {
      if (digits[index]) {
        const nextDigits = [...digits];
        nextDigits[index] = "";
        setDigits(nextDigits);
        verifyingRef.current = false;
        return;
      }

      if (index > 0) {
        inputRefs.current[index - 1]?.focus();

        const nextDigits = [...digits];
        nextDigits[index - 1] = "";
        setDigits(nextDigits);
        verifyingRef.current = false;
      }
    }

    if (event.key === "ArrowLeft" && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }

    if (event.key === "ArrowRight" && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault();

    const pasted = event.clipboardData
      .getData("text")
      .replace(/\D/g, "")
      .slice(0, 6);

    if (!pasted) return;

    const nextDigits = ["", "", "", "", "", ""];

    pasted.split("").forEach((character, index) => {
      nextDigits[index] = character;
    });

    setDigits(nextDigits);
    setErr(null);
    verifyingRef.current = false;

    inputRefs.current[
      Math.min(Math.max(pasted.length - 1, 0), 5)
    ]?.focus();

    if (pasted.length === 6 && !busy) {
      void verifyCodeAndContinue(nextDigits.join(""));
    }
  }

  if (!authResolved) {
    return <LoginFallback />;
  }

  if (isTeamInviteLogin && step === "check_inbox") {
    const invitedEmail = email.trim().toLowerCase();

    return (
      <main
        className="relative min-h-screen bg-[#fbfbfb] text-[#252525]"
        style={{
          fontFamily:
            '"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
        }}
      >
        <header className="flex h-[56px] items-center justify-between px-4">
          <button
            type="button"
            onClick={() => router.push("/")}
            className="flex h-7 w-7 items-center justify-center rounded-md outline-none"
            aria-label="Bantico"
          >
            <img
              src="/Bantico_logo.svg"
              alt=""
              className="h-[18px] w-[18px] object-contain"
              draggable={false}
            />
          </button>

          <div className="flex items-center gap-3 text-[12px] text-black/50">
            <span>{invitedEmail}</span>
            <button
              type="button"
              onClick={() => {
                setStep("email");
                setErr(null);
              }}
              className="font-medium text-black/65 transition hover:text-black"
            >
              Log out
            </button>
          </div>
        </header>

        <div className="flex min-h-[calc(100vh-112px)] items-center justify-center px-5 pb-24">
          <div className="w-full max-w-[428px]">
            <h1 className="text-[21px] font-[500] tracking-[-0.025em] text-[#262626]">
              Check your inbox
            </h1>

            <p className="mt-1 max-w-[390px] text-[14px] leading-[1.4] text-black/48">
              To continue, head over to your inbox and click on the verification
              link we just sent you.
            </p>

            {err ? (
              <p
                aria-live="polite"
                className="mt-4 rounded-md bg-red-50 px-3 py-2 text-[12px] leading-5 text-red-600"
              >
                {err}
              </p>
            ) : null}

            <div className="mt-6 flex flex-col gap-2.5">
              <a
                href="https://mail.google.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="relative flex h-[40px] items-center justify-center rounded-[6px] border border-black/[0.09] bg-white px-4 text-[14px] font-[500] text-[#252525] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition hover:bg-black/[0.015]"
              >
                <span className="absolute left-4 flex h-[20px] w-[20px] items-center justify-center overflow-hidden rounded-[3px]">
                  <img
                    src="/Gmail.png"
                    alt=""
                    width={20}
                    height={20}
                    className="h-[20px] w-[20px] object-contain"
                    draggable={false}
                  />
                </span>
                <span>Open Gmail</span>
              </a>

              <a
                href="https://outlook.live.com/mail/"
                target="_blank"
                rel="noopener noreferrer"
                className="relative flex h-[40px] items-center justify-center rounded-[6px] border border-black/[0.09] bg-white px-4 text-[14px] font-[500] text-[#252525] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition hover:bg-black/[0.015]"
              >
                <span className="absolute left-4 flex h-[20px] w-[20px] items-center justify-center">
                  <img
                    src="/outlook.png"
                    alt=""
                    width={20}
                    height={20}
                    className="h-[20px] w-[20px] object-contain"
                    draggable={false}
                  />
                </span>
                <span>Open Outlook</span>
              </a>

              <button
                type="button"
                onClick={() => void resendCode()}
                disabled={busy}
                className="relative flex h-[40px] w-full items-center justify-center rounded-[6px] border-[0.5px] border-black bg-black px-4 text-[14px] font-[500] text-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-[#171717] disabled:cursor-default disabled:opacity-40"
              >
                <span className="absolute left-4 flex items-center justify-center text-white">
                  <MailIcon />
                </span>
                <span>{busy ? "Sending…" : "Resend email"}</span>
              </button>
            </div>
          </div>
        </div>

        <footer className="absolute inset-x-0 bottom-5 flex items-center justify-center gap-8 text-[11px] text-black/40">
          <a
            href="https://bantico.com/terms"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-black/60"
          >
            Terms
          </a>
          <a
            href="https://bantico.com/privacy"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-black/60"
          >
            Privacy
          </a>
          <a
            href="https://bantico.com"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-black/60"
          >
            Support
          </a>
        </footer>
      </main>
    );
  }

  return (
    <main className="bt-auth">
      <BanticoPixelBlastBackground />
      <div className="bt-auth-stack">
        <BanticoBrandMark />
        <section className="bt-auth-card" aria-labelledby="bt-login-heading">
          <header className="bt-card-heading">
            <h1 id="bt-login-heading">{step === "email" ? "Sign in to Bantico" : "Check your email"}</h1>
            <p>{step === "email" ? "Welcome back! Please sign in to continue" : "Enter the verification code to continue"}</p>
          </header>

          {step === "email" ? (
            <>
              <div className="bt-social">
                <div className="bt-social-wrap">
                  <button type="button" className="bt-social-button" onClick={() => void continueWithGoogle()} disabled={busy}>
                    <GoogleIcon /> <span>{busy ? "Connecting…" : "Continue with Google"}</span>
                  </button>
                  {lastUsedMethod === "google" && <span className="bt-last-used">Last used</span>}
                </div>
              </div>

              <div className="bt-divider"><span>or</span></div>
              <form className="bt-form" onSubmit={(event) => { event.preventDefault(); if (!busy) void requestLoginCode(); }}>
                <div className="bt-field">
                  <div className="bt-field-top">
                    <label htmlFor="bt-login-email">Email address</label>
                  </div>
                  <input id="bt-login-email" name="email" type="email" autoComplete="email" inputMode="email"
                    placeholder="Enter your email address" required value={email} disabled={busy}
                    onChange={(event) => { setEmail(event.target.value); setErr(null); }} />
                </div>
                {err && <p role="alert" className="bt-auth-error">{err}</p>}
                <button type="submit" className="bt-cta" disabled={busy}>
                  {busy ? "Sending…" : "Continue"} <ChevronMark />
                </button>
              </form>
            </>
          ) : (
            <form className="bt-form bt-verify-form" onSubmit={(event) => { event.preventDefault(); void verifyCodeAndContinue(); }}>
              <p className="bt-instruction">Enter the 6-digit code sent to <strong>{email.trim().toLowerCase()}</strong>.</p>
              <div className="bt-field">
                <label htmlFor="bt-code-0" className="bt-verify-label">Verification code</label>
                <div className="bt-otp-field">
                  {digits.map((digit, index) => (
                    <input key={index} id={`bt-code-${index}`}
                      ref={(element) => { inputRefs.current[index] = element; }}
                      value={digit} type="text" pattern="[0-9]*" inputMode="numeric" maxLength={1}
                      autoComplete={index === 0 ? "one-time-code" : "off"}
                      aria-label={`Verification digit ${index + 1}`} disabled={busy}
                      onChange={(event) => handleDigitChange(index, event.target.value)}
                      onKeyDown={(event) => handleKeyDown(index, event)} onPaste={handlePaste} />
                  ))}
                </div>
              </div>
              {err && <p role="alert" className="bt-auth-error">{err}</p>}
              <button type="submit" className="bt-cta" disabled={busy || digits.join("").length !== 6}>
                {busy ? "Verifying…" : "Continue"} <ChevronMark />
              </button>
              <div className="bt-otp-tools">
                <button type="button" disabled={busy} onClick={() => { verifyingRef.current = false; setDigits(["", "", "", "", "", ""]); setErr(null); setStep("email"); }}>Change email</button>
                <button type="button" disabled={busy} onClick={() => void resendCode()}>Resend code</button>
              </div>
            </form>
          )}

          <p className="bt-legal">
            By continuing, you agree to Bantico&apos;s <a href="https://bantico.com/terms" rel="noopener noreferrer" target="_blank">Terms of Service</a> and confirm our <a href="https://bantico.com/privacy" rel="noopener noreferrer" target="_blank">Privacy Policy</a>.
          </p>
        </section>
        <div className="bt-auth-footer">Don&apos;t have an account? <a href="/signup">Sign up</a></div>
      </div>
      <style>{CSS}</style>
    </main>
  );

}

export default function LoginPage() {
  return (
    <Suspense fallback={<LoginFallback />}>
      <LoginPageContent />
    </Suspense>
  );
}

const CSS = `
/* Reference sizing: the supplied Serus screenshot is displayed at ~89% browser zoom.
   Use CSS layout dimensions (400px card, 48px controls), NOT screenshot raster pixels. */
.bt-auth,.bt-auth *,.bt-auth *::before,.bt-auth *::after{box-sizing:border-box}
.bt-auth{
  --bt-violet:#b8a4f8;--bt-violet-hover:#a290e5;
  position:relative;isolation:isolate;display:flex;align-items:center;justify-content:center;
  width:100%;min-height:100vh;min-height:100dvh;padding:36px 18px;overflow:hidden;
  background:#f2f2f2;color:#171717;
  font-family:Geist,Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;
  -webkit-font-smoothing:antialiased;
}
.bt-pixel-blast{
  position:absolute;z-index:0;pointer-events:none;
  left:0;right:0;bottom:0;height:56%;
  overflow:hidden;opacity:.70;
  mask-image:linear-gradient(to top,#000 40%,transparent 100%);
  -webkit-mask-image:linear-gradient(to top,#000 40%,transparent 100%);
}
.bt-pixel-blast canvas{display:block;width:100%;height:100%;transition:opacity 1.5s ease}
.bt-auth-stack{
  position:relative;z-index:1;display:flex;flex-direction:column;align-items:center;
  width:400px;max-width:100%;flex-shrink:0;
}
.bt-brand{
  display:flex;align-items:center;justify-content:center;gap:8px;height:32px;
  margin-bottom:24px;color:#171717;font-size:28px;font-weight:450;
  letter-spacing:-1.4px;line-height:32px;
}
.bt-brand img{display:block;width:32px;height:32px;object-fit:contain}
.bt-auth-card{
  width:100%;min-height:510px;display:flex;flex-direction:column;
  padding:32px 39px 30px;background:#fff;
  border:1px solid #ededed;border-radius:16px 16px 9px 9px;
  box-shadow:0 1px 2px #0000000a,0 10px 36px #00000005;
}
.bt-card-heading{text-align:center;min-height:48px}
.bt-card-heading h1{
  margin:0;font-family:inherit;font-size:17px;font-weight:650;
  line-height:25px;letter-spacing:-.18px;color:#171717;
}
.bt-card-heading p{
  margin:1px 0 0;font-size:13px;font-weight:400;line-height:21px;color:#666;
}
.bt-social{display:flex;flex-direction:column;gap:9px;margin-top:26px;width:100%}
.bt-social-wrap{position:relative;width:100%}
.bt-social-button{
  display:flex;width:100%;height:48px;min-height:48px;align-items:center;
  justify-content:center;gap:10px;padding:0 16px;border:1px solid #d9d9d9;
  border-radius:9999px;background:#fff;color:#171717;font-family:inherit;
  font-size:14px;font-weight:500;line-height:20px;white-space:nowrap;cursor:pointer;
  transition:background .18s,border-color .18s,transform .18s;
}
.bt-social-button:hover:not(:disabled){background:#fafafa;border-color:#bcbcbc}
.bt-social-button:active:not(:disabled){transform:scale(.992)}
.bt-social-button svg{display:block;flex:none}
.bt-last-used{
  position:absolute;z-index:1;top:-11px;right:-9px;background:#fff;
  border:1px solid #d9d9d9;border-radius:999px;padding:2px 7px;
  color:#666;font-size:11px;line-height:14px;white-space:nowrap;
}
.bt-divider{
  display:flex;align-items:center;justify-content:center;gap:15px;
  margin-top:24px;height:20px;color:#737373;
  font-size:13px;line-height:20px;text-transform:lowercase;
}
.bt-divider::before,.bt-divider::after{content:"";height:1px;flex:1;background:#ebebeb}
.bt-form{margin-top:28px;display:flex;flex-direction:column;width:100%}
.bt-field{display:flex;flex-direction:column;width:100%}
.bt-field-top{
  display:flex;align-items:center;justify-content:space-between;
  gap:8px;min-height:16px;margin-bottom:6px;
}
.bt-field label{color:#262626;font-size:13px;font-weight:600;line-height:16px}
.bt-field input{
  display:block;width:100%;height:40px;min-height:40px;
  border:1.5px solid #d9d9d9;border-radius:8px;padding:0 12px;background:#fff;
  color:#171717;font:400 14px Geist,Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;
  outline:none;box-shadow:0 0 0 1px #00000004;
  transition:border-color .17s,box-shadow .17s;
}
.bt-field input::placeholder{color:#8f8f8f;opacity:1}
.bt-field input:focus{border-color:#a290e5;box-shadow:0 0 0 3px #b8a4f826}
.bt-field input:disabled{cursor:not-allowed}
.bt-text-link{
  border:0;background:none;padding:0;color:#8b7bd2;text-decoration:none;
  font:500 12px Geist,Inter,sans-serif;cursor:pointer;
}
.bt-text-link:hover{text-decoration:underline;text-underline-offset:2px}
.bt-cta{
  margin-top:31px;display:flex;align-items:center;justify-content:center;gap:8px;
  width:100%;height:48px;min-height:48px;border:0;border-radius:9999px;
  background:var(--bt-violet);color:#171717;font-family:inherit;
  font-size:17px;font-weight:500;line-height:24px;cursor:pointer;
  transition:background .17s,transform .17s;
}
.bt-cta:hover:not(:disabled){background:var(--bt-violet-hover)}
.bt-cta:active:not(:disabled){transform:scale(.992)}
.bt-auth button:disabled{opacity:1;cursor:not-allowed}
.bt-auth button:focus-visible,.bt-auth a:focus-visible{
  outline:2px solid #8b7bd2;outline-offset:3px;
}
.bt-auth-error{margin:8px 0 -8px;color:#cb2a2f;font-size:12px;line-height:17px;overflow-wrap:anywhere}
.bt-legal{
  margin:25px -1px 0;text-align:center;color:#737373;
  font-size:11px;line-height:15px;font-weight:400;
}
.bt-legal a{color:#333;text-decoration:underline;text-underline-offset:2px;font-weight:550}
.bt-auth-footer{
  display:flex;align-items:center;justify-content:center;gap:4px;
  width:100%;height:50px;min-height:50px;margin-top:-1px;
  border:1px solid #e1e1e1;border-top:1px solid #ededed;
  border-radius:0 0 16px 16px;background:#f1f1f1;
  color:#707070;font-size:13px;line-height:20px;
  box-shadow:0 2px 2px #0000000e;
}
.bt-auth-footer a,.bt-auth-footer button{
  appearance:none;border:0;background:transparent;padding:0;color:#8b7bd2;
  text-decoration:none;cursor:pointer;font-family:inherit;font-size:13px;font-weight:500;
}
.bt-auth-footer a:hover,.bt-auth-footer button:hover{text-decoration:underline}
.bt-password-shell{position:relative;width:100%}
.bt-password-shell input{padding-right:43px}
.bt-show-password{
  position:absolute;right:6px;top:50%;transform:translateY(-50%);
  display:grid;place-items:center;width:30px;height:30px;
  border:0;background:transparent;color:#777;cursor:pointer;
}
.bt-show-password svg{display:block}
.bt-otp-field{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px}
.bt-field .bt-otp-field input{
  width:100%;min-width:0;height:48px;min-height:48px;padding:0;
  border-radius:8px;text-align:center;font-size:20px;
}
.bt-otp-tools{display:flex;align-items:center;justify-content:space-between;width:100%;margin-top:17px}
.bt-otp-tools button{
  border:0;background:transparent;padding:0;color:#8b7bd2;
  font:500 12px Geist,Inter,sans-serif;cursor:pointer;
}
.bt-otp-tools button:hover{text-decoration:underline}
.bt-instruction{margin:0 0 12px;color:#666;font-size:12px;line-height:18px;overflow-wrap:anywhere}
 .bt-verify-form{margin-top:46px}
.bt-verify-label{display:block;margin-bottom:13px}
.bt-otp-field input:focus{border-color:#a290e5;box-shadow:0 0 0 3px #b8a4f826}
@media(max-width:450px){
  .bt-auth{padding:24px 14px}
  .bt-auth-stack{width:100%;max-width:400px}
  .bt-auth-card{padding-left:clamp(22px,6vw,39px);padding-right:clamp(22px,6vw,39px)}
}
@media(max-height:720px){.bt-auth{align-items:flex-start;overflow-y:auto}.bt-auth-stack{margin:auto 0}}
@media(prefers-reduced-motion:reduce){.bt-pixel-blast canvas{transition:none}}
`;
