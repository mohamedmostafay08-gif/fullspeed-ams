"use client";

import { useMemo, useState } from "react";
import { useLocale, useT } from "@/lib/i18n/client";
import { placeName, VEHICLES, type Governorate, type Region } from "@/lib/types";

export type InterviewQualify = { governorateId: string; regionId: string; vehicle: string };

/**
 * Area and vehicle asked right where the interview is booked: the «interview» status rule
 * (migration 0060) needs them, and leads from LineCRM come without them.
 * The inputs are named, so a plain <form> sends them; onChange feeds a form built by hand.
 */
export function InterviewFields({
  governorates,
  regions,
  initial,
  required,
  onChange,
}: {
  governorates: Governorate[];
  regions: Region[];
  initial: { governorateId: number | null; regionId: number | null; vehicle: string | null };
  required: string[];
  onChange?: (v: InterviewQualify) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [v, setV] = useState<InterviewQualify>({
    governorateId: initial.governorateId ? String(initial.governorateId) : "",
    regionId: initial.regionId ? String(initial.regionId) : "",
    vehicle: initial.vehicle ?? "",
  });
  const areas = useMemo(() => regions.filter((r) => String(r.governorate_id) === v.governorateId), [regions, v.governorateId]);
  const set = (patch: Partial<InterviewQualify>) => {
    const next = { ...v, ...patch };
    setV(next);
    onChange?.(next);
  };
  const star = (f: string) => (required.includes(f) ? " *" : "");

  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="block">
        <span className="label">{t("المحافظة")}{star("governorate_id")}</span>
        <select name="governorate_id" className="input" value={v.governorateId} required={required.includes("governorate_id")} onChange={(e) => set({ governorateId: e.target.value, regionId: "" })}>
          <option value="">—</option>
          {governorates.map((g) => <option key={g.id} value={g.id}>{placeName(g, locale)}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="label">{t("المنطقة")}{star("region_id")}</span>
        <select name="region_id" className="input" value={v.regionId} disabled={!v.governorateId} required={required.includes("region_id")} onChange={(e) => set({ regionId: e.target.value })}>
          <option value="">—</option>
          {areas.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
        </select>
      </label>
      <label className="block sm:col-span-2">
        <span className="label">{t("المركبة")}{star("vehicle")}</span>
        <select name="vehicle" className="input" value={v.vehicle} required={required.includes("vehicle")} onChange={(e) => set({ vehicle: e.target.value })}>
          <option value="">—</option>
          {VEHICLES.map((x) => <option key={x} value={x}>{t(x)}</option>)}
        </select>
      </label>
    </div>
  );
}
