import { t } from "../lib/i18n";
import { Avatar } from "./Shell";
import { IconBack } from "./Icons";
import { TopbarStatus } from "./TopbarStatus";

interface Props {
  title: string | null;
  /** replies the agent has written in this chat */
  replyCount: number;
  busy: boolean;
  streamText: string;
  last: { error?: string; stopReason?: string } | null;
  userId: string | null;
  email: string | null;
  hidden?: boolean;
  onBack: () => void;
  onProfile: () => void;
}

/**
 * The open chat's header, Telegram-style: back and a count on the left, the
 * chat's name and the AI's state in the middle, the profile on the right.
 */
export function ChatTopbar({ title, replyCount, busy, streamText, last, userId, email, hidden, onBack, onProfile }: Props) {
  return (
    <div className="topbar chat-topbar" data-under-sheet={hidden || undefined}>
      <button className="chat-back" onClick={onBack} aria-label={t("chat.back")} title={t("chat.back")}>
        <IconBack size={22} />
        {replyCount > 0 && (
          <span className="chat-count" aria-label={t("chat.replies", { n: replyCount })}>
            {replyCount > 999 ? "999+" : replyCount}
          </span>
        )}
      </button>

      <div className="topbar-center chat-center">
        <TopbarStatus title={title ?? t("app.newChat")} busy={busy} streamText={streamText} last={last} />
      </div>

      <button className="chat-profile" onClick={onProfile} aria-label={t("tab.settings")} title={email ?? undefined}>
        <Avatar userId={userId} email={email} size={34} />
      </button>
    </div>
  );
}
