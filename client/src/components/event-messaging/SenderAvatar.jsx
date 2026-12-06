import { useEffect, useState } from "react";

function safeAvatarUrl(value) {
  if (typeof value !== "string" || value.length > 4096) return "";
  const url = value.trim();
  if (/[\u0000-\u0020\u007f\\]/.test(url)) return "";
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  try {
    const parsed = new URL(url);
    return ["https:", "http:"].includes(parsed.protocol) && !parsed.username && !parsed.password ? url : "";
  } catch { return ""; }
}

function initials(name) {
  const words = (typeof name === "string" ? name : "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toLocaleUpperCase();
  return `${words[0][0]}${words[words.length - 1][0]}`.toLocaleUpperCase();
}

export default function SenderAvatar({ name, avatarUrl, className = "", fallbackClassName = "" }) {
  const src = safeAvatarUrl(avatarUrl);
  const [failedSrc, setFailedSrc] = useState("");

  useEffect(() => {
    setFailedSrc("");
  }, [src]);

  return (
    <span
      data-testid="event-message-avatar"
      aria-hidden="true"
      className={`grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-full ${className}`}
    >
      {src && failedSrc !== src ? (
        <img
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          className="h-full w-full rounded-full object-cover"
          onError={() => setFailedSrc(src)}
        />
      ) : (
        <span className={`grid h-full w-full place-items-center rounded-full text-[10px] font-semibold ${fallbackClassName}`}>
          {initials(name)}
        </span>
      )}
    </span>
  );
}
