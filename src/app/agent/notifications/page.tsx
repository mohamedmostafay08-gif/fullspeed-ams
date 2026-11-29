import { PageHeader } from "@/components/app-shell";
import { NotificationsList } from "@/components/notifications-list";
import { getViewAs, requireAgent } from "@/lib/view-as";
import { MuteNotifications } from "@/components/mute-notifications";
import { isMutedNow } from "@/lib/mute";
import { getT } from "@/lib/i18n/server";
import { PushSettings } from "@/components/pwa";
import { AGENT_WORK_TABS, SubTabs } from "@/components/sub-tabs";
import { getPushPublicKey } from "@/lib/push";

export default async function AgentNotificationsPage() {
  const t = await getT();
  const profile = await requireAgent();
  // An admin looking through an agent's eyes must not change that agent's (or their own) mute from here.
  const viewing = await getViewAs();
  return (
    <>
      <PageHeader title={t("المطلوب مني")} />
      <SubTabs tabs={AGENT_WORK_TABS} current="/agent/notifications" />
      <PushSettings publicKey={await getPushPublicKey()} />
      {!viewing && <MuteNotifications until={profile.notifications_muted_until ?? null} muted={isMutedNow(profile.notifications_muted_until)} />}
      <NotificationsList userId={profile.id} />
    </>
  );
}
