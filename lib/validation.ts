/**
 * Shared input, payload size, coordinate, and binary file-signature validation helpers.
 */

export async function parseJsonBodyWithLimit<T = Record<string, unknown>>(
  req: Request,
  maxBytes: number
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return { ok: false, status: 413, error: "Ukuran permintaan melebihi batas yang diizinkan." };
    }
  }

  try {
    const rawText = await req.text();
    const byteLength = Buffer.byteLength(rawText, "utf8");
    if (byteLength > maxBytes) {
      return { ok: false, status: 413, error: "Ukuran permintaan melebihi batas yang diizinkan." };
    }
    if (!rawText.trim()) {
      return { ok: false, status: 400, error: "Body permintaan kosong." };
    }
    const parsed = JSON.parse(rawText) as T;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: "Format JSON harus berupa objek." };
    }
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, status: 400, error: "Format JSON tidak valid." };
  }
}

export type SupportedImageInfo = {
  valid: true;
  mime: "image/jpeg" | "image/png" | "image/webp";
  ext: "jpg" | "png" | "webp";
};

/**
 * Verifies actual binary magic bytes of an image buffer (JPEG, PNG, WebP).
 * Prevents MIME spoofing or disguised HTML/SVG uploads.
 */
export function validateImageMagicBytes(
  buffer: Buffer
): SupportedImageInfo | { valid: false } {
  if (!buffer || buffer.length < 12) {
    return { valid: false };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { valid: true, mime: "image/jpeg", ext: "jpg" };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { valid: true, mime: "image/png", ext: "png" };
  }

  // WebP: "RIFF" + 4 bytes + "WEBP"
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { valid: true, mime: "image/webp", ext: "webp" };
  }

  return { valid: false };
}

export function parseDataUrlImage(
  dataUrl: string,
  maxDecodedBytes: number
):
  | { ok: true; buffer: Buffer; mime: "image/jpeg" | "image/png" | "image/webp"; ext: "jpg" | "png" | "webp"; normalizedDataUrl: string }
  | { ok: false; status: number; error: string } {
  if (typeof dataUrl !== "string") {
    return { ok: false, status: 400, error: "Data gambar tidak valid." };
  }

  const match = dataUrl.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) {
    return {
      ok: false,
      status: 400,
      error: "Format gambar harus berupa Data URL JPG, PNG, atau WebP base64 yang valid.",
    };
  }

  const base64Payload = match[2];
  const estimatedBytes = Math.floor((base64Payload.length * 3) / 4);
  if (estimatedBytes > maxDecodedBytes) {
    return {
      ok: false,
      status: 413,
      error: `Ukuran gambar melebihi batas maksimal ${(maxDecodedBytes / (1024 * 1024)).toFixed(1)} MB.`,
    };
  }

  const buffer = Buffer.from(base64Payload, "base64");
  if (buffer.length === 0 || buffer.length > maxDecodedBytes) {
    return {
      ok: false,
      status: 413,
      error: `Ukuran gambar melebihi batas maksimal ${(maxDecodedBytes / (1024 * 1024)).toFixed(1)} MB.`,
    };
  }

  const detected = validateImageMagicBytes(buffer);
  if (!detected.valid) {
    return {
      ok: false,
      status: 400,
      error: "Isi file gambar tidak valid atau rusak. Gunakan JPG, PNG, atau WebP asli.",
    };
  }

  return {
    ok: true,
    buffer,
    mime: detected.mime,
    ext: detected.ext,
    normalizedDataUrl: `data:${detected.mime};base64,${buffer.toString("base64")}`,
  };
}

export function isValidEarthCoordinates(
  coords: unknown
): coords is { lat: number; lng: number } {
  if (!coords || typeof coords !== "object") return false;
  const { lat, lng } = coords as { lat?: unknown; lng?: unknown };
  if (typeof lat !== "number" || typeof lng !== "number") return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  // Reject exact (0, 0) default uninitialized coordinate
  if (lat === 0 && lng === 0) return false;
  return true;
}

export function normalizeIndoPhone(phone?: string | null): string {
  if (!phone) return "";
  const digits = String(phone).replace(/\D/g, "");
  if (digits.startsWith("62")) return digits.slice(2);
  if (digits.startsWith("0")) return digits.slice(1);
  return digits;
}
