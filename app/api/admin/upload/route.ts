import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { verifyAdminSessionFromRequest } from "@/lib/auth";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";
import { parseDataUrlImage, parseJsonBodyWithLimit, validateImageMagicBytes } from "@/lib/validation";

export const dynamic = "force-dynamic";

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/jpg"];
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB

export async function POST(req: NextRequest) {
  try {
    const isAuthorized = await verifyAdminSessionFromRequest(req);
    if (!isAuthorized) {
      return NextResponse.json(
        { success: false, error: "Akses ditolak: Hanya admin dengan sesi valid yang dapat mengunggah gambar" },
        { status: 401 }
      );
    }

    const clientIp = extractClientIp(req);
    const limit = await checkRateLimit(`admin-upload:${clientIp}`, 30, 60 * 1000);
    if (!limit.allowed) {
      return NextResponse.json(
        { success: false, error: limit.storeUnavailable ? "Layanan rate limit tidak tersedia." : "Terlalu banyak permintaan upload." },
        { status: limit.storeUnavailable ? 503 : 429 }
      );
    }

    const contentType = req.headers.get("content-type") || "";

    // 2A. Multipart Form Data
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file") as File | null;
      const targetFolder = (formData.get("folder") as string) || "products";

      if (!file) {
        return NextResponse.json({ success: false, error: "File gambar tidak ditemukan" }, { status: 400 });
      }

      if (!ALLOWED_TYPES.includes(file.type.toLowerCase())) {
        return NextResponse.json(
          { success: false, error: `Format file ${file.type} tidak didukung. Gunakan JPG, PNG, atau WebP.` },
          { status: 400 }
        );
      }

      if (file.size > MAX_FILE_SIZE) {
        return NextResponse.json(
          { success: false, error: `Ukuran file terlalu besar (${(file.size / (1024 * 1024)).toFixed(1)} MB). Maksimal 5 MB.` },
          { status: 413 }
        );
      }

      const bytes = await file.arrayBuffer();
      const buffer = Buffer.from(bytes);

      const detected = validateImageMagicBytes(buffer);
      if (!detected.valid) {
        return NextResponse.json(
          { success: false, error: "Isi file tidak valid. Hanya gambar JPG, PNG, atau WebP asli yang diizinkan." },
          { status: 400 }
        );
      }

      if (process.env.VERCEL || process.env.NODE_ENV === "production") {
        const dataUrl = `data:${detected.mime};base64,${buffer.toString("base64")}`;
        return NextResponse.json({
          success: true,
          url: dataUrl,
          fileName: file.name,
          size: buffer.length,
          message: "Gambar berhasil diproses untuk penyimpanan cloud",
        });
      }

      const cleanFolder = targetFolder.replace(/[^a-zA-Z0-9_-]/g, "") || "products";
      const uploadDir = path.join(process.cwd(), "public", "uploads", cleanFolder);
      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
      }

      const fileName = `${cleanFolder}_${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${detected.ext}`;
      fs.writeFileSync(path.join(uploadDir, fileName), buffer);

      return NextResponse.json({
        success: true,
        url: `/uploads/${cleanFolder}/${fileName}`,
        fileName,
        size: buffer.length,
        message: "Gambar berhasil diunggah",
      });
    }

    // 2B. JSON Base64
    if (contentType.includes("application/json")) {
      const parsed = await parseJsonBodyWithLimit<{ imageBase64?: string; folder?: string }>(
        req,
        7 * 1024 * 1024
      );
      if (!parsed.ok) {
        return NextResponse.json({ success: false, error: parsed.error }, { status: parsed.status });
      }

      const { imageBase64, folder = "products" } = parsed.data;
      if (!imageBase64) {
        return NextResponse.json({ success: false, error: "Data base64 tidak valid" }, { status: 400 });
      }

      const img = parseDataUrlImage(imageBase64, MAX_FILE_SIZE);
      if (!img.ok) {
        return NextResponse.json({ success: false, error: img.error }, { status: img.status });
      }

      if (process.env.VERCEL || process.env.NODE_ENV === "production") {
        return NextResponse.json({
          success: true,
          url: img.normalizedDataUrl,
          fileName: `studio_${Date.now()}.${img.ext}`,
          size: img.buffer.length,
          message: "Gambar berhasil diproses untuk penyimpanan cloud",
        });
      }

      const cleanFolder = String(folder).replace(/[^a-zA-Z0-9_-]/g, "") || "products";
      const uploadDir = path.join(process.cwd(), "public", "uploads", cleanFolder);
      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
      }

      const fileName = `${cleanFolder}_${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${img.ext}`;
      fs.writeFileSync(path.join(uploadDir, fileName), img.buffer);

      return NextResponse.json({
        success: true,
        url: `/uploads/${cleanFolder}/${fileName}`,
        fileName,
        size: img.buffer.length,
        message: "Gambar berhasil diunggah",
      });
    }

    return NextResponse.json({ success: false, error: "Content-Type tidak didukung" }, { status: 400 });
  } catch (error: unknown) {
    console.error("[admin-upload] Error uploading image:", error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Gagal mengunggah gambar ke server" },
      { status: 500 }
    );
  }
}
