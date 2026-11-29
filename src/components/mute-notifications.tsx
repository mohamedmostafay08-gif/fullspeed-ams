"use client";

import { useState, useTransition } from "react";
import { BellOff, BellRing, Loader2 } from "lucide-react";
import { setNotificationsMute } from "@/app/actions/notifications";
import { useLocale, useT } from "@/lib/i18n/client";
import { isMutedNow } from "@/lib/mute";

const OPTIONS: { minutes: number; label: string }[] = [
  { minutes: 60, label: "ساعة" },
  { minutes: 8 * 60, label: "8 ساعات" },
  { minutes: 24 * 60, label: "يوم" },
  { minutes: -1, label: "لحد ما أرجّعها" },
];

/**
 * Settings card: mute push, sound, vibration and pop-ups for a while (migration 0070).
 * Notifications are still saved and counted on the bell while muted.
 * `muted` is decided on the server at render time so the first paint matches.
 */
export function MuteNotifications({ until: initialUntil, muted: initialMuted }: { until: string | null; muted: boolean }) {
  const t = useT();
  const locale = useLocale();
  const [until, setUntil] = useState(initialUntil);
  const [muted, setMuted] = useState(initialMuted);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<number | null>(null);

  const run = (minutes: number) => {
    setError(null);
    setBusy(minutes);
    start(async () => {
      const r = await setNotificationsMute(minutes);
      setBusy(null);
      if ("error" in r) return setError(r.error);
      setUntil(r.until);
      setMuted(isMutedNow(r.until));
    });
  };

  const untilText =
    until === "infinity"
      ? t("لحد ما ترجّعها")
      : until
        ? t("لحد {0}", new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-GB", { timeZone: "Africa/Cairo", weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(until)))
        : "";

  return (
    <section className="card mb-5 flex flex-wrap items-center gap-4">
      <span className={`grid size-11 shrink-0 place-items-center rounded-2xl ${muted ? "bg-amber-50 text-amber-600" : "bg-zinc-100 text-zinc-500"}`}>
        {muted ? <BellOff size={22} /> : <BellRing size={22} />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-bold">{muted ? t("الإشعارات مكتومة") : t("كتم الإشعارات")}</p>
        <p className="text-sm text-zinc-500">
          {muted
            ? `${untilText} — ${t("مفيش صوت ولا اهتزاز ولا إشعار على الموبايل، بس هتلاقي كل حاجة هنا")}`
            : t("اسكت الصوت والاهتزاز وإشعارات الموبايل لفترة، والإشعارات هتفضل تتسجل هنا")}
        </p>
        {error && <p className="mt-1 text-sm text-rose-600" role="alert">{t(error)}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {muted ? (
          <button onClick={() => run(0)} disabled={pending} className="btn-primary">
            {busy === 0 ? <Loader2 size={16} className="animate-spin" /> : <BellRing size={16} />} {t("رجّع الإشعارات")}
          </button>
        ) : (
          OPTIONS.map((o) => (
            <button key={o.minutes} onClick={() => run(o.minutes)} disabled={pending} className="btn-ghost">
              {busy === o.minutes ? <Loader2 size={16} className="animate-spin" /> : <BellOff size={16} />} {t(o.label)}
            </button>
          ))
        )}
      </div>
    </section>
  );
}
