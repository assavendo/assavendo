import { isAllowedImageUrl } from "@/lib/images";
import { allow } from "@/lib/rate-limit";
import { safeFetch } from "@/lib/safe-fetch";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
const MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);

export async function GET(request: Request) {
  if (!(await allow("media-image", 60, 60))) return NextResponse.json({ error: "Trop de requêtes image. Réessayez dans un instant." }, { status: 429 });
  const raw = new URL(request.url).searchParams.get("url");
  if (!raw || !isAllowedImageUrl(raw)) return NextResponse.json({ error: "Image non autorisée." }, { status: 400 });

  try {
    // safeFetch valide les DNS et l'adresse connectée, suit uniquement les redirections
    // vers les hôtes images allowlistés et borne le flux en octets, pas seulement son header.
    const image = await safeFetch(raw, {
      maxBytes: MAX_BYTES,
      timeoutMs: 8000,
      totalTimeoutMs: 12000,
      maxRedirects: 3,
      httpsOnly: true,
      binary: true,
      accept: "image/avif,image/webp,image/apng,image/*;q=0.8",
      redirectAllowed: (url) => isAllowedImageUrl(url.toString()),
    });
    const contentType = (image.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    if (image.status < 200 || image.status >= 300) return NextResponse.json({ error: "Image distante indisponible." }, { status: 502 });
    if (!IMAGE_TYPES.has(contentType)) return NextResponse.json({ error: "Format d'image non pris en charge." }, { status: 415 });
    if (image.truncated || !image.bytes?.length || image.bytes.length > MAX_BYTES) return NextResponse.json({ error: "Image trop volumineuse." }, { status: 413 });

    const body = new Uint8Array(image.bytes.length);
    body.set(image.bytes);
    return new NextResponse(body.buffer as ArrayBuffer, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(image.bytes.length),
        "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch {
    return NextResponse.json({ error: "Image distante indisponible." }, { status: 502 });
  }
}
