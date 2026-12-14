import net from "node:net";
import { isBlockedIp } from "./ip.ts";

const blockedSuffixes = [".localhost", ".local", ".internal", ".home.arpa", ".lan", ".intranet", ".corp", ".private"];

/** External navigation only: canonical HTTPS URL, no credentials, internal host or nonstandard port. */
export function safeExternalHttpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return null;
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (!host || host === "localhost" || blockedSuffixes.some((suffix) => host.endsWith(suffix))) return null;
    if (net.isIP(host) ? isBlockedIp(host) : !host.includes(".")) return null;
    return url.href;
  } catch {
    return null;
  }
}
