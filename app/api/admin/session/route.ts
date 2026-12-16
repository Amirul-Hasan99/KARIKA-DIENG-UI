import { NextRequest, NextResponse } from "next/server";
import { verifyAdminSessionFromRequest } from "@/lib/auth";

/** Validate the admin cookie without querying the orders database. */
export async function GET(request: NextRequest) {
  const isAuthorized = await verifyAdminSessionFromRequest(request);
  if (!isAuthorized) {
    return NextResponse.json(
      { error: "Autentikasi admin diperlukan." },
      { status: 401 }
    );
  }

  return NextResponse.json({ authenticated: true });
}
