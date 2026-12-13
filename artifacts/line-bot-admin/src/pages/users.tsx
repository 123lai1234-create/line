import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Info, UserRound, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface LineUser {
  userId: string;
  displayName: string | null;
  pictureUrl: string | null;
  statusMessage: string | null;
  isFollowing: boolean;
  lastEvent: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
}

const EVENT_LABELS: Record<string, string> = {
  follow: "加好友",
  unfollow: "退追",
  message: "傳訊息",
  postback: "按選單",
};

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("zh-TW", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function Users() {
  const [users, setUsers] = useState<LineUser[] | null>(null);
  const [isError, setIsError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setIsError(false);
    fetch(`${import.meta.env.BASE_URL}api/users`, { credentials: "same-origin" })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { users: LineUser[] };
        if (!cancelled) setUsers(data.users);
      })
      .catch(() => {
        if (!cancelled) setIsError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  return (
    <div className="space-y-8">
      <div className="flex items-start justify-between gap-4 animate-in fade-in slide-in-from-bottom-2 duration-500 ease-out">
        <div>
          <h1 className="text-3xl md:text-4xl font-display font-bold text-foreground tracking-tight">好友名單</h1>
          <p className="text-muted-foreground mt-3 text-base md:text-lg">
            機器人逐筆記錄「有互動過」的人：加好友、傳訊息或按選單都會留下紀錄。
            LINE 未開放完整追蹤名單給未認證帳號，所以從未互動的追蹤者不會出現在這裡。
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 mt-2"
          onClick={() => {
            setUsers(null);
            setReloadKey((k) => k + 1);
          }}
        >
          <RefreshCw size={14} className="mr-1.5" />
          重新整理
        </Button>
      </div>

      {isError ? (
        <div className="p-6 bg-destructive/5 text-destructive rounded-lg border border-destructive/20 flex items-center gap-3">
          <Info className="w-5 h-5" />
          <p className="font-medium text-sm">無法載入好友名單，請稍後再試。</p>
        </div>
      ) : users === null ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20 w-full rounded-lg" />
          ))}
        </div>
      ) : users.length === 0 ? (
        <Card className="border-border/60">
          <CardContent className="py-12 text-center">
            <UserRound className="w-10 h-10 mx-auto text-muted-foreground/50" />
            <p className="mt-4 font-medium text-foreground">尚無紀錄</p>
            <p className="mt-1 text-sm text-muted-foreground">
              等第一位好友加機器人或傳訊息來，這裡就會開始累積名單。
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">共 {users.length} 人（依最近互動排序）</p>
          {users.map((u) => (
            <Card key={u.userId} className="border-border/60 shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="py-4 flex items-center gap-4">
                {u.pictureUrl ? (
                  <img
                    src={u.pictureUrl}
                    alt={u.displayName ?? "好友頭像"}
                    className="w-12 h-12 rounded-full object-cover shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-full bg-secondary flex items-center justify-center shrink-0 text-muted-foreground">
                    <UserRound size={22} />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-foreground truncate">
                      {u.displayName ?? "（尚未取得名稱）"}
                    </span>
                    <span
                      className={
                        u.isFollowing
                          ? "text-[11px] px-2 py-0.5 rounded-full bg-primary/10 text-primary"
                          : "text-[11px] px-2 py-0.5 rounded-full bg-secondary text-muted-foreground"
                      }
                    >
                      {u.isFollowing ? "追蹤中" : "已退追"}
                    </span>
                    {u.lastEvent && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-secondary/60 text-muted-foreground">
                        最後互動：{EVENT_LABELS[u.lastEvent] ?? u.lastEvent}
                      </span>
                    )}
                  </div>
                  {u.statusMessage && (
                    <p className="text-sm text-muted-foreground truncate mt-0.5">{u.statusMessage}</p>
                  )}
                  <p className="text-xs text-muted-foreground/80 mt-1">
                    第一次互動：{fmtDate(u.firstSeenAt)} ・ 最近互動：{fmtDate(u.lastSeenAt)}
                  </p>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
