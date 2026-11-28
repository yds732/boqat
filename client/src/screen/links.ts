/**
 * The take-home page for the DONE QR code: /s/<sessionId> on the same host as joinUrl.
 * ScreenState has no sessionId yet, so until the contract adds one this falls back to joinUrl.
 */
export function takeHomeUrl(joinUrl: string, sessionId: string | undefined): string {
  if (!sessionId) return joinUrl;
  const path = `/s/${encodeURIComponent(sessionId)}`;
  try {
    return new URL(path, joinUrl).toString();
  } catch {
    return path;
  }
}
