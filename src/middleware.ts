import { NextResponse, type NextRequest } from "next/server";

/**
 * Route protection for app pages (P1-T01).
 * Middleware (edge) only checks the session cookie shape/expiry;
 * cryptographic verification always happens in API routes / getCurrentUser()
 * on the Node server. A forged cookie can open the empty app shell at most —
 * every data endpoint re-verifies the HMAC signature.
 */
const COOKIE = "hp_session";
const PROTECTED_PREFIXES = [
  "/onboarding",
  "/nutrition",
  "/water",
  "/workout",
  "/reports",
  "/settings",
  "/ai",
  "/admin",
];

function hasUnexpiredSession(request: NextRequest): boolean {
  const token = request.cookies.get(COOKIE)?.value;
  if (!token) return false;
  const [body] = token.split(".");
  if (!body) return false;
  try {
    const json = atob(body.replace(/-/g, "+").replace(/_/g, "/"));
    const payload = JSON.parse(json) as { exp?: number };
    return typeof payload.exp === "number" && payload.exp > Date.now();
  } catch {
    return false;
  }
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isProtected =
    pathname === "/" || PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"));
  if (!isProtected) return NextResponse.next();
  if (!hasUnexpiredSession(request)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/",
    "/onboarding/:path*",
    "/nutrition/:path*",
    "/water/:path*",
    "/workout/:path*",
    "/reports/:path*",
    "/settings/:path*",
    "/ai/:path*",
    "/admin/:path*",
  ],
};
