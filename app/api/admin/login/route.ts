import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, extractClientIp, resetRateLimit } from "@/lib/rate-limit";

const COOKIE = "dioleh2_admin_session";
const MAX_AGE_SECONDS = 8 * 60 * 60;

function constantTimeTextMatch(left: string, right: string) {
  const a = createHash("sha256").update(left).digest();
  const b = createHash("sha256").update(right).digest();
  return timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  const requestOrigin = request.headers.get("origin");
  if (requestOrigin) {
    let parsedOrigin: URL;
    try {
      parsedOrigin = new URL(requestOrigin);
    } catch {
      return NextResponse.json({ error: "Permintaan tidak valid." }, { status: 403 });
    }

    const expectedOrigin = request.nextUrl;
    const isLocalDevelopment = process.env.NODE_ENV !== "production";
    const localHosts = new Set(["localhost", "127.0.0.1", "::1"]);
    const sameLocalDevelopmentOrigin =
      isLocalDevelopment &&
      localHosts.has(parsedOrigin.hostname) &&
      localHosts.has(expectedOrigin.hostname) &&
      parsedOrigin.protocol === expectedOrigin.protocol &&
      parsedOrigin.port === expectedOrigin.port;

    if (parsedOrigin.origin !== expectedOrigin.origin && !sameLocalDevelopmentOrigin) {
      return NextResponse.json({ error: "Permintaan tidak valid." }, { status: 403 });
    }
  }
  const key = process.env.ADMIN_SESSION_SECRET;
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  
  if (!key || !username || !password) {
    return NextResponse.json({ error: "Konfigurasi server tidak lengkap." }, { status: 500 });
  }
  
  const ip = extractClientIp(request);
  const rateKey = `login:${ip}`;
  
  // Rate Limit check
  const rateLimit = await checkRateLimit(rateKey, 8);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: rateLimit.storeUnavailable ? "Layanan autentikasi sementara tidak tersedia." : "Terlalu banyak percobaan. Coba lagi nanti." },
      { status: rateLimit.storeUnavailable ? 503 : 429 }
    );
  }

  try {
    if (Number(request.headers.get("content-length") || 0) > 4096) return NextResponse.json({ error: "Permintaan terlalu besar." }, { status: 413 });
    const body = await request.json();
    const suppliedUsername = typeof body.username === "string" ? body.username : "";
    const suppliedPassword = typeof body.password === "string" ? body.password : "";
    if (!constantTimeTextMatch(suppliedUsername, username) || !constantTimeTextMatch(suppliedPassword, password)) {
      return NextResponse.json({ error: "Username atau password tidak cocok." }, { status: 401 });
    }
    
    // Reset rate limit on success
    await resetRateLimit(rateKey);

    const now = Date.now();
    const payload = Buffer.from(JSON.stringify({ sub: username, exp: Math.floor(now / 1000) + MAX_AGE_SECONDS })).toString("base64url");
    const signature = createHmac("sha256", key).update(payload).digest("base64url");
    const response = NextResponse.json({ success: true });
    response.cookies.set(COOKIE, `${payload}.${signature}`, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
    });
    return response;
  } catch {
    return NextResponse.json({ error: "Format permintaan tidak valid." }, { status: 400 });
  }
}
