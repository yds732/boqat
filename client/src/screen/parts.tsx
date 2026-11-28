// Small pieces shared by several phases.

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import type { Collision, Idea } from "@idea-collider/shared/protocol";
import { secondsLeft } from "./time";
import { useNow } from "./useScreen";

export function QR({ url, size }: { url: string; size: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(url, { width: size, margin: 2, errorCorrectionLevel: "M", color: { dark: "#000000", light: "#ffffff" } })
      .then((data) => live && setSrc(data))
      .catch(() => live && setSrc(null));
    return () => {
      live = false;
    };
  }, [url, size]);
  return (
    <div className="qr" style={{ width: size, height: size }}>
      {src && <img src={src} width={size} height={size} alt={`QR code for ${url}`} />}
    </div>
  );
}

export function Countdown({ endsAt, className = "" }: { endsAt: number | null; className?: string }) {
  const now = useNow();
  const s = secondsLeft(endsAt, now);
  if (s === null) return null;
  const m = Math.floor(s / 60);
  const text = m > 0 ? `${m}:${String(s % 60).padStart(2, "0")}` : String(s);
  return <div className={`countdown ${s <= 5 ? "urgent" : ""} ${className}`}>{text}</div>;
}

const SOURCE_LABEL: Record<Idea["source"], string | null> = {
  player: null,
  wildcard: "wildcard",
  wikipedia: "from Wikipedia",
  wall: "from the wall",
};

export function Ingredient({ idea }: { idea: Idea }) {
  const label = SOURCE_LABEL[idea.source];
  return (
    <span className={`ingredient src-${idea.source}`}>
      {idea.text}
      {label && <span className="src-tag">{label}</span>}
    </span>
  );
}

/** "a × b" with the AI line under it, used on the wall, in FINAL and REVEAL. */
export function CollisionSummary({ c, size = "m" }: { c: Collision; size?: "s" | "m" | "l" }) {
  return (
    <div className={`summary summary-${size}`}>
      <div className="summary-pair">
        <Ingredient idea={c.a} />
        <span className="times">×</span>
        <Ingredient idea={c.b} />
      </div>
      {c.aiLine && <div className="summary-line">{c.aiLine}</div>}
    </div>
  );
}
