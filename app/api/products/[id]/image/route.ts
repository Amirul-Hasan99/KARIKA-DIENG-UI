import { NextRequest, NextResponse } from "next/server";
import { getProductRawImageById } from "@/lib/karika-products";

export const dynamic = "force-dynamic";

const ALLOWED_IMAGE_MIMES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif"]);

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!id || !/^[a-zA-Z0-9_-]{1,120}$/.test(id)) {
    return new NextResponse("Invalid product id", { status: 400 });
  }

  try {
    const rawImage = await getProductRawImageById(id);
    if (!rawImage) {
      return NextResponse.redirect(new URL("/images/hero-dieng.jpg", req.url), 302);
    }

    if (rawImage.startsWith("data:image/")) {
      const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(rawImage);
      if (!match) {
        return NextResponse.redirect(new URL("/images/hero-dieng.jpg", req.url), 302);
      }

      const mime = match[1].toLowerCase();
      if (!ALLOWED_IMAGE_MIMES.has(mime)) {
        return new NextResponse("Unsupported image type", { status: 415 });
      }

      const buffer = Buffer.from(match[2], "base64");
      const hasVersion = req.nextUrl.searchParams.has("v");
      return new NextResponse(buffer, {
        status: 200,
        headers: {
          "Content-Type": mime === "image/jpg" ? "image/jpeg" : mime,
          "Content-Length": String(buffer.length),
          "Cache-Control": hasVersion
            ? "public, max-age=86400, s-maxage=86400, immutable"
            : "public, max-age=3600, s-maxage=3600",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (
      (rawImage.startsWith("/") && !rawImage.startsWith("//")) ||
      rawImage.startsWith("https://") ||
      rawImage.startsWith("http://")
    ) {
      return NextResponse.redirect(new URL(rawImage, req.url), 302);
    }

    return NextResponse.redirect(new URL("/images/hero-dieng.jpg", req.url), 302);
  } catch (error) {
    console.error("[product-image] Failed to serve image:", error);
    return new NextResponse("Failed to load image", { status: 500 });
  }
}
