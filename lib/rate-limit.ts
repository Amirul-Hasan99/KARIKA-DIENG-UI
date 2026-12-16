/**
 * Rate Limiter - Production-Safe with Atomic PostgreSQL Backend
 * Fails closed in production if the rate-limit store is unavailable.
 */

import { NextRequest } from "next/server";
import { getDatabaseSql } from "@/lib/db";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
  storeUnavailable?: boolean;
}

export function extractClientIp(request: Request | NextRequest): string {
  const cfIp = request.headers.get("cf-connecting-ip");
  if (cfIp) return cfIp.trim().slice(0, 64);

  const realIp = request.headers.get("x-real-ip");
  if (realIp) return realIp.trim().slice(0, 64);

  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }

  return "local";
}

/**
 * Atomically check and increment rate limit for a key (e.g. "login:1.2.3.4").
 * In production, fails closed if PostgreSQL is unavailable.
 */
export async function checkRateLimit(
  key: string,
  maxAttempts = 8,
  windowMs = 10 * 60 * 1000
): Promise<RateLimitResult> {
  const normalizedKey = key.slice(0, 120);
  const now = Date.now();
  const nextResetAt = now + windowMs;
  const sql = getDatabaseSql();

  if (!sql) {
    if (process.env.NODE_ENV === "production") {
      console.error("[rate-limit] Database unavailable in production; failing closed.");
      return { allowed: false, remaining: 0, resetAt: nextResetAt, storeUnavailable: true };
    }
    return inMemoryRateLimit(normalizedKey, maxAttempts, windowMs);
  }

  try {
    const rows = (await sql`
      INSERT INTO rate_limits (ip, attempts, reset_at)
      VALUES (${normalizedKey}, 1, ${nextResetAt})
      ON CONFLICT (ip) DO UPDATE SET
        attempts = CASE
          WHEN rate_limits.reset_at < ${now} THEN 1
          ELSE rate_limits.attempts + 1
        END,
        reset_at = CASE
          WHEN rate_limits.reset_at < ${now} THEN ${nextResetAt}
          ELSE rate_limits.reset_at
        END
      RETURNING attempts, reset_at
    `) as Array<{ attempts: number | string; reset_at: number | string }>;

    const record = rows[0];
    const attempts = Number(record?.attempts ?? 1);
    const resetAt = Number(record?.reset_at ?? nextResetAt);

    if (attempts > maxAttempts) {
      return {
        allowed: false,
        remaining: 0,
        resetAt,
      };
    }

    return {
      allowed: true,
      remaining: Math.max(0, maxAttempts - attempts),
      resetAt,
    };
  } catch (error) {
    console.error("[rate-limit] Database error:", error);
    if (process.env.NODE_ENV === "production") {
      return { allowed: false, remaining: 0, resetAt: nextResetAt, storeUnavailable: true };
    }
    return inMemoryRateLimit(normalizedKey, maxAttempts, windowMs);
  }
}

/**
 * Reset rate limit for a key (e.g., after successful login)
 */
export async function resetRateLimit(key: string): Promise<void> {
  const normalizedKey = key.slice(0, 120);
  memoryStore.delete(normalizedKey);
  const sql = getDatabaseSql();
  if (!sql) return;

  try {
    await sql`DELETE FROM rate_limits WHERE ip = ${normalizedKey}`;
  } catch (error) {
    console.error("[rate-limit] Failed to reset rate limit:", error);
  }
}

/**
 * Clean up expired rate limit entries
 */
export async function cleanupExpiredRateLimits(): Promise<void> {
  const sql = getDatabaseSql();
  if (!sql) return;

  const now = Date.now();
  try {
    await sql`DELETE FROM rate_limits WHERE reset_at < ${now}`;
  } catch (error) {
    console.error("[rate-limit] Failed to cleanup expired entries:", error);
  }
}

// In-memory fallback for local development only (never used in production)
const memoryStore = new Map<string, { count: number; resetAt: number }>();

function inMemoryRateLimit(
  key: string,
  maxAttempts: number,
  windowMs: number
): RateLimitResult {
  const now = Date.now();
  const attempt = memoryStore.get(key);

  if (!attempt || attempt.resetAt < now) {
    memoryStore.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: maxAttempts - 1, resetAt: now + windowMs };
  }

  if (attempt.count >= maxAttempts) {
    return { allowed: false, remaining: 0, resetAt: attempt.resetAt };
  }

  attempt.count++;
  memoryStore.set(key, attempt);

  return {
    allowed: true,
    remaining: Math.max(0, maxAttempts - attempt.count),
    resetAt: attempt.resetAt,
  };
}
