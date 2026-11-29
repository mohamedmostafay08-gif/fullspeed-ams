import { PageHeader } from "@/components/app-shell";
import { NotificationsList } from "@/components/notifications-list";
import { requireRole, VIEWERS } from "@/lib/auth";
import { getT } from "@/lib/i18n/server";
import { PushSettings } from "@/components/pwa";
import { getPushPublicKey } from "@/lib/push";
import { MuteNotifications } from "@/components/mute-notifications";
import { isMutedNow } from "@/lib/mute";

export default async function AdminNotificationsPage() {
  const t = await getT();
  const profile = await requireRole(...VIEWERS);
  return (
    <>
      <PageHeader title={t("الإشعارات")} />
      <PushSettings publicKey={await getPushPublicKey()} />
      <MuteNotifications until={profile.notifications_muted_until ?? null} muted={isMutedNow(profile.notifications_muted_until)} />
      <NotificationsList userId={profile.id} />
    </>
  );
}
