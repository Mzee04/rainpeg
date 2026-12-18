import { NextResponse, type NextRequest } from "next/server";

const COOKIE = "rainpeg_session";

export function middleware(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.delete("x-rainpeg-session");
  const existing = request.cookies.get(COOKIE)?.value ?? "";
  const id = /^[a-f0-9]{32}$/.test(existing) ? existing : randomSessionId();
  headers.set("x-rainpeg-session", id);
  const response = NextResponse.next({ request: { headers } });
  if (id !== existing) {
    response.cookies.set(COOKIE, id, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: process.env.NODE_ENV === "production" || request.headers.get("x-forwarded-proto") === "https",
      maxAge: 60 * 60 * 24 * 30,
    });
  }
  return response;
}

function randomSessionId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|icon.svg).*)"],
};
