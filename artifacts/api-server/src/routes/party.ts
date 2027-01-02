import { Router, type IRouter, type Request, type Response } from "express";
import {
  PARTY_TYPE_LABELS,
  acceptJoin,
  addQuestion,
  addScriptComment,
  addScriptReport,
  addWish,
  addEventComment,
  declineJoin,
  deriveNotifications,
  listEventRatingsByUser,
  rateEvent,
  formatEventWhen,
  formatWhenParts,
  getEventByCode,
  getScriptDetail,
  getScriptMarkState,
  joinEvent,
  joinSegmentLabel,
  listEventComments,
  listEvents,
  listQuestions,
  listScripts,
  listScriptMarksByUser,
  listPublicEvents,
  listVenues,
  ogDescription,
  ogTitle,
  playedScriptIds,
  removeJoin,
  subsidyBadgeText,
  toggleScriptMark,
  validateEventCommentInput,
  validateJoinInput,
  validateQuestionInput,
  validateScriptCommentInput,
  validateScriptMarkInput,
  validateScriptReportInput,
  waitForPartyData,
  type PartyEventType,
  type PartyEventWithJoins,
  type PartyNotification,
  type PartyScript,
  type PartyVenue,
  type UserScriptMark,
} from "../lib/services/party";
import {
  FILTER_ICONS,
  HOME_JS,
  coverHtml,
  eventCardHtml,
  fmtD,
  fmtMD,
  fmtT,
  fmtWD,
  heroHtml,
  needText,
  scriptCardHtml,
  seatsSqHtml,
  storeCardHtml,
  uiShell,
  type CardData,
} from "../lib/services/party-ui";
import {
  notifyJoinAccepted,
  notifyJoinDeclined,
  notifyOwnerOfApplication,
  notifyOwnerOfComment,
  notifyOwnerOfQuestion,
  notifyOwnerOfScriptReport,
  notifyWaitlistSpotAvailable,
  partyReviewUrl,
} from "../lib/services/party-bot";
import { SESSION_COOKIE_NAME, SESSION_MAX_AGE_MS, createSessionToken, isValidSessionToken } from "../lib/auth";
import { verifyLiffIdToken } from "../lib/services/liff-auth";
import { loadDefaultPng, renderOgPng } from "../lib/services/party-og";
import { renderTicketPng } from "../lib/services/party-ticket";
import { buildTicketFlexMessage, ticketFlexDataFromEvent } from "../lib/services/party-ticket-flex";
import { PARTY_SPOT_META, PARTY_SPOT_UNMATCHED } from "../lib/services/party-spot-data";

// ════════════════════════════════════════════════════════════════════════
// 揪團系統 — 公開路由（掛在 app 根目錄，不走 /api）
//   GET  /party             v2 公開首頁：全站揪團列表（分類/城市篩選）
//   GET  /party/new         v3 相容導向：302 → /party-admin（開團改站主專用）
//   GET  /g/:code           公開活動頁（SSR HTML + OG 標籤，給 LINE 預覽）
//   GET  /og/:code.png      OG 海報圖（SVG→PNG 即時生成）
//   GET  /og/default.png    站台預設海報（首頁 OG 圖用）
//   POST /g/:code/join      加入（v22：LIFF idToken 後端驗證，強制登入）
//   GET  /g/:code/status    查某 userId 是否已加入（頁面按鈕狀態用）
//   GET  /party-admin       主揪管理頁（資料走 /api/party-admin/*，
//                           認證沿用既有 admin session）
// 必須在 app.ts 的管理面板 SPA fallback 之前掛載，否則 /g/* 會被
// fallback 吃成 index.html。
// ════════════════════════════════════════════════════════════════════════

const router: IRouter = Router();

// v44：揪團所有頁面一律 Cache-Control: no-store——站主 2026-12-31
// 錄影實證：管理頁在他手機 webview 裡是舊版快取（還帶 v38 已移除的
// 「玩過」徽章、玩過沒被篩掉），修好的版本他看不到。Express 預設
// 不給 Cache-Control，webview 會自己啟發式快取；明寫 no-store 後
// 每次開啟都拿最新頁。JSON／圖片回應一併帶也無妨（LINE 端 OG
// 另有自己的快取）。
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// v19 的逃脫吧「玩過・未對應」清單區塊已依站主指示（2026-12-31「不用列」）
// 自管理頁移除；資料本身（party-played-data.ts 的 PARTY_PLAYED_UNMATCHED 與
// 195 筆原始紀錄、147 筆已對應標記）原樣保留，只是不再於管理頁列出。

// v25：劇點「玩過劇本」未對應清單（管理頁靜態區塊；資料見
// party-spot-data.ts）。日期是劇點逐場紀錄、照實列（未給日期不顯示）。
const SPOT_UNMATCHED_HTML = ((): string => {
  const items = PARTY_SPOT_UNMATCHED.map((u) => {
    const tail = [u.studio, u.date].filter(Boolean).join("・ ");
    return `<div class="venue-row"><span>${escapeHtml(u.title)}${tail ? ` <span style="color:#9aa7b1">・ ${escapeHtml(tail)}</span>` : ""}</span></div>`;
  }).join("");
  return `<h2>劇點玩過・未對應（${PARTY_SPOT_UNMATCHED.length} 筆）</h2>
  <div class="card">
    <p class="meta">來源：${escapeHtml(PARTY_SPOT_META.source)} 站主玩本紀錄（${escapeHtml(PARTY_SPOT_META.fetchedAt)} 抓取）。這些是玩過、但本站目錄對不到的劇本——可能目錄還沒收錄，或兩邊劇名寫法不同。先列在這裡供日後手動對應，目前沒有對應功能。</p>
    ${items}
  </div>`;
})();

function baseUrl(req: Request): string {
  const env = process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL;
  if (env) return env.replace(/\/+$/, "");
  const proto = (req.headers["x-forwarded-proto"] as string) || req.protocol || "https";
  const host = req.headers["x-forwarded-host"] || req.headers.host || "";
  return `${proto}://${host}`;
}

/**
 * 機器抓取專用網址（票券圖、OG 圖）：LINE 的圖片訊息與各平台爬蟲是從
 * 站外抓圖，donttalk.pages.dev 全站有登入牆、會 302 到登入頁，圖永遠
 * 抓不到（2026-12-31 站主實測「票券沒連到 LINE」根因之一）。這類網址
 * 一律用後端直連網址（慣例同 characters.ts 的 PUBLIC_URL fallback）；
 * 給人點的頁面網址仍走 baseUrl（公開站網域）。
 */
function assetBaseUrl(req: Request): string {
  void req;
  const direct = process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL;
  if (direct) return direct.replace(/\/+$/, "");
  return "https://line-bot-api-sxhz.onrender.com";
}

/**
 * SEO 落地頁的公開站台 origin：canonical／og:url／sitemap 一律用公開
 * 站網域（donttalk.pages.dev），不用後端直連網址——爬蟲與搜尋引擎
 * 只認公開網域，寫後端網址等於把流量與權重送給 Render 網址。
 */
const PUBLIC_SITE_ORIGIN = (
  process.env.PUBLIC_BASE_URL || "https://donttalk.pages.dev"
).replace(/\/+$/, "");

/**
 * 落地頁（/groups/:city、/scripts/:genre、/stores/:city）共用的 SEO
 * head：canonical + og:url + og:site_name + JSON-LD ItemList。
 * items 只放頁面實際列出的項目（名稱＋站內路徑），url 組絕對網址。
 */
function seoListHead(
  pagePath: string,
  items: Array<{ name: string; path: string }>,
): string {
  const pageUrl = `${PUBLIC_SITE_ORIGIN}${pagePath}`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.name,
      url: `${PUBLIC_SITE_ORIGIN}${it.path}`,
    })),
  };
  return `<link rel="canonical" href="${escapeHtml(pageUrl)}">
<meta property="og:url" content="${escapeHtml(pageUrl)}">
<meta property="og:site_name" content="不說揪團">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>`;
}

function statusLabel(ev: PartyEventWithJoins): string {
  if (ev.status === "cancelled") return "本團已取消";
  if (ev.status !== "open") return "本團已截止報名";
  if (ev.spotsLeft <= 0) return "本團已額滿";
  return `還缺 ${ev.spotsLeft} 人`;
}

// ── v20：單團頁照範本 que1go 全頁對齊（.gp 版式） ─────────────
// 區塊順序（訪客視角）：封面區（模糊底＋海報置中＋白色圓形浮動鈕）→
// 白卡（主揪列/標題/規格/日期大字/地點/缺額+座位+價格）→ 申請・候補
// → 其他缺人的團 → 這一團 → 故事簡介 → 問主揪 → 頁尾。
// 滿團：封面灰階、缺額改「已滿」、底列依角色（主揪=分享到群組、
// 訪客=我要候補）。名單只給主揪看（ownerCard，LIFF/管理 session 驗身分
// 後由 client 載入 roster），訪客頁不再有公開團員名單與關注鈕。
function renderEventPage(
  req: Request,
  ev: PartyEventWithJoins,
  opts: {
    isAdmin: boolean;
    venue: PartyVenue | null;
    script: PartyScript | null;
    others: PartyEventWithJoins[];
    scriptByName: Map<string, PartyScript>;
    venuesByName: Map<string, PartyVenue>;
    hostCount: number;
  },
): string {
  const base = baseUrl(req);
  const pageUrl = `${base}/g/${ev.code}`;
  const title = ogTitle(ev);
  const desc = ogDescription(ev);
  const ogImage = `${assetBaseUrl(req)}/og/${ev.code}.png?v=${ev.headcount}`;
  const liffId = process.env.PARTY_LIFF_ID ?? "";
  const sc = opts.script;
  const main = ev.type === "escape" ? "密室" : ev.type === "other" ? "其他" : (sc ? (splitGenres(sc.genres)[0] ?? "劇本") : "劇本");
  const genres = sc ? splitGenres(sc.genres) : [];
  const cancelled = ev.status === "cancelled";
  const closed = ev.status !== "open";
  const full = closed || ev.spotsLeft <= 0;
  const need = cancelled
    ? "已取消"
    : closed
      ? "已截止"
      : needText({
        m: ev.needMale,
        f: ev.needFemale,
        a: ev.needAny,
        spots: ev.spotsLeft,
        full,
      });
  const joinable = !closed && ev.spotsLeft > 0;
  const waitlistMode = !closed && ev.spotsLeft <= 0;
  const needSum = ev.needMale + ev.needFemale + ev.needAny;
  const venue = opts.venue;
  const placeText = venue?.orgType === "private" ? `私團・${ev.venue}` : ev.city ? `${ev.city}-${ev.venue}` : ev.venue;
  const mapsUrl = venue?.address
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(venue.address)}`
    : "";
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Event",
    name: ev.title,
    startDate: new Date(ev.startsAt).toISOString(),
    eventStatus: cancelled ? "https://schema.org/EventCancelled" : "https://schema.org/EventScheduled",
    location: { "@type": "Place", name: ev.venue, address: venue?.address || ev.city || "" },
    organizer: { "@type": "Person", name: ev.hostName },
    offers: { "@type": "Offer", price: ev.fee, priceCurrency: "TWD", availability: full ? "https://schema.org/SoldOut" : "https://schema.org/InStock", url: pageUrl },
  };

  // 規格列（範本序：人本・類型・時長・男女比；本站有的欄位才列）
  const specSegs: string[] = [];
  const players = sc?.players || ev.seatsTotal;
  if (players > 0) specSegs.push(ev.type === "larp" ? `${players} 人本` : `${players} 人`);
  for (const g of genres) specSegs.push(g);
  if (sc?.durationText) specSegs.push(sc.durationText);
  if (sc && (sc.male > 0 || sc.female > 0)) specSegs.push(`${sc.male} 男 ${sc.female} 女`);
  const specText = specSegs.join("・");
  const whenText = ev.dateText
    ? ev.timeText
      ? `${ev.dateText} ${ev.timeText}`
      : ev.dateText
    : `${fmtD(ev.startsAt)} ${ev.timeText || fmtT(ev.startsAt)}`;
  const ticketStatus = cancelled ? "已取消" : closed ? "已截止" : full ? "已滿" : `缺 ${ev.spotsLeft} 位`;
  const feeText = ev.fee > 0 ? `${ev.fee.toLocaleString("zh-Hant")} 元` : "免費";
  // v26：複製文字分享格式（照錄影範本）：《劇名》M/D 週X HH:MM・城市-店家／狀態（可反串）
  const shareStatus = cancelled ? "已取消" : closed ? "已截止" : full ? "已額滿" : "招募中";
  const whenShort = ev.dateText
    ? ev.timeText
      ? `${ev.dateText} ${ev.timeText}`
      : ev.dateText
    : `${fmtMD(ev.startsAt)} ${fmtWD(ev.startsAt)} ${ev.timeText || fmtT(ev.startsAt)}`;
  const shareText = `《${ev.title}》${whenShort}・${placeText}／${shareStatus}${ev.canCrossdress ? "（可反串）" : ""}`;
  // v27：LIFF 分享到 LINE 改送 Flex 票根卡（形式照範本票根、配色用
  // 本站 Flex 語言）；欄位與票券圖共用同一批組字，點卡開團頁
  // （有 LIFF 走 LIFF 深連結）。PNG 票券圖保留給存圖片與 OG 預覽。
  const ticketFlex = buildTicketFlexMessage(
    ticketFlexDataFromEvent(ev, {
      script: sc,
      url: liffId ? partyReviewUrl(ev.code) : pageUrl,
      placeText,
      specText,
      whenText: whenShort,
    }),
  );

  // 這一團（範本定義清單：時長/新手/反串/地址；有資料才列）
  const facts: Array<[string, string, string?]> = [];
  if (sc?.durationText) facts.push(["時長", sc.durationText]);
  facts.push(["新手", ev.beginnerOk ? "可以，第一次玩也歡迎" : "建議有經驗"]);
  facts.push(["反串", ev.canCrossdress ? "可以" : "不可以"]);
  if (ev.booked) facts.push(["場次", "已經訂好"]);
  if (ev.roleNote) facts.push(["指定角色", ev.roleNote]);
  if (venue?.address) facts.push(["地址", venue.address, mapsUrl]);
  const factsHtml = facts
    .map(([k, v, link]) =>
      link
        ? `<dt>${escapeHtml(k)}</dt><dd><a href="${escapeHtml(link)}" target="_blank" rel="noopener" style="color:var(--acc);font-weight:700">${escapeHtml(v)}</a></dd>`
        : `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`,
    )
    .join("");

  const othersHtml = opts.others.length
    ? `<div class="gsec"><h2>其他缺人的團</h2><ul class="ogrid">${opts.others.map((o) => eventCardHtml(toCard(o, opts.scriptByName, opts.venuesByName))).join("")}</ul></div>`
    : "";

  // v55：照缺一角——主揪在團頁的大按鈕恆為「分享到群組」（額滿與
  // 未額滿都一樣）；管理入口在本頁 ownerCard 的管理頁連結。
  // 已截止/已取消的團維持「管理這團」。
  const barLabel = opts.isAdmin
    ? !closed && !cancelled
      ? "分享到群組"
      : "管理這團"
    : joinable
      ? "我要加入"
      : waitlistMode
        ? "我要候補"
        : escapeHtml(statusLabel(ev));
  const barMode = opts.isAdmin ? (!closed && !cancelled ? "share" : "admin") : joinable || waitlistMode ? "apply" : "none";

  const body = `<article class="gp" data-t="${escapeHtml(main)}">
  <div class="gc1">
    ${ev.coverUrl ? `<div class="bg${full ? " gry" : ""}" aria-hidden="true"><img src="${escapeHtml(ev.coverUrl)}" alt=""></div>` : ""}
    <a class="fb" href="/party" aria-label="回找團">${FILTER_ICONS.back}</a>
    <button class="sh1" id="shareBtn" type="button" aria-label="分享這一團">${FILTER_ICONS.share}</button>
    <div class="im"><span class="cvwrap${full ? " gry" : ""}">${coverHtml(ev.coverUrl, ev.title)}</span></div>
  </div>
  <div class="gcard">
    ${cancelled ? `<p class="cancelnote" role="status">這一團已取消，主揪已通知報名者，造成不便請見諒。</p>` : ""}
    <div class="hostrow"><span class="hav" aria-hidden="true">${escapeHtml(ev.hostName.slice(0, 1) || "揪")}</span><span class="hname">${escapeHtml(ev.hostName)}</span><span class="hcnt">開過 ${opts.hostCount} 團</span></div>
    <h1>${escapeHtml(ev.title)}</h1>
    <p class="spec">${escapeHtml(specText)}${sc ? `<a class="intro-link" href="/s/${sc.id}">劇本介紹 ›</a>` : ""}</p>
    <p class="dd2">${ev.dateText ? `<b class="md" style="font-size:30px">${escapeHtml(ev.dateText)}</b>${ev.timeText ? `<span class="wt">${escapeHtml(ev.timeText)}</span>` : ""}` : `<b class="md">${escapeHtml(fmtMD(ev.startsAt))}</b><span class="wt">${escapeHtml(fmtWD(ev.startsAt))} ${escapeHtml(ev.timeText || fmtT(ev.startsAt))}</span>`}</p>
    ${venue ? `<a class="pl1" href="/store/${venue.id}">${FILTER_ICONS.pin}${escapeHtml(placeText)}<span class="chev">›</span></a>` : `<p class="pl1">${FILTER_ICONS.pin}${escapeHtml(placeText)}</p>`}
    <div class="seatrow">
      <div><span class="needtxt${full ? " full" : ""}">${escapeHtml(need)}</span>${seatsSqHtml(ev.seatsTotal, ev.headcount, ev.spotsLeft)}</div>
      <div class="pr2"><b>${escapeHtml(feeText)}</b><small>每人費用</small></div>
    </div>
    ${ev.subsidy ? `<p class="subnote"><span class="mo">${escapeHtml(subsidyBadgeText(ev.subsidy))}</span></p>` : ""}
    ${ev.roleNote ? `<p class="subnote"><span class="role">指定角色：${escapeHtml(ev.roleNote)}</span></p>` : ""}
    <div class="da" id="applyBox">
      ${closed ? "" : `<div id="applyForm" class="joinbox">
        <label for="fContact">聯絡方式（必填）</label>
        <input id="fContact" type="text" maxlength="100" placeholder="填你的 LINE ID，主揪確認後加你好友" autocomplete="off">
        <label for="fNote">備註（選填）</label>
        <input id="fNote" type="text" maxlength="200" placeholder="例：我只有一個人" autocomplete="off">
        ${needSum > 0 && joinable ? `<label>申請身分</label><div class="seg" id="segRow"><button type="button" data-seg="male" aria-pressed="false">男生</button><button type="button" data-seg="female" aria-pressed="false">女生</button><button type="button" data-seg="any" aria-pressed="false">男女不限</button></div>` : ""}
      </div>`}
      <button class="bt pink" id="joinBtn" ${joinable || waitlistMode ? "" : "disabled"}>${joinable ? "我要加入" : waitlistMode ? "我要候補" : escapeHtml(statusLabel(ev))}</button>
      <a class="bt pink" id="groupBtn" href="#" target="_blank" rel="noopener" hidden style="margin-top:10px">加入 LINE 群組</a>
      <div class="bx pk" id="memberNoteBox" hidden style="margin-top:12px"><b class="t">主揪給成員的話</b><p id="memberNoteText" style="white-space:pre-wrap"></p></div>
      <p class="joinmsg" id="joinHint"></p>
    </div>
  </div>
  <div class="gsec" id="ownerCard" hidden>
    <h2>報名的人</h2>
    <div id="ownerRoster"></div>
    ${opts.isAdmin ? `<div class="ops" style="margin-top:14px"><a class="bt line" href="/party-admin">到管理頁修改／取消這一團</a><a class="bt line" href="/party-admin?copy=${escapeHtml(ev.id)}">${cancelled || ev.startsAt <= Date.now() ? "再開一次（複製成新團）" : "複製成新的一團"}</a></div>` : ""}
  </div>
  ${othersHtml}
  <div class="gsec">
    <h2>這一團</h2>
    <dl class="dl1">${factsHtml}</dl>
    ${ev.contactNote ? `<div class="bx pk" style="margin-top:16px"><b class="t">主揪的話</b><p>${escapeHtml(ev.contactNote)}</p></div>` : ""}
    ${opts.isAdmin && ev.memberNote ? `<div class="bx pk" style="margin-top:16px"><b class="t">給成員的話（只有被接受的成員看得到）</b><p style="white-space:pre-wrap">${escapeHtml(ev.memberNote)}</p></div>` : ""}
    ${sc?.intro ? `<h2>${ev.type === "escape" ? "主題介紹" : "故事簡介"}</h2><p class="intro-t">${escapeHtml(sc.intro)}</p>` : ""}
    <h2>問主揪</h2>
    <div class="askbox">
      <textarea id="askText" rows="3" maxlength="500" placeholder="想問主揪的事寫在這裡（只有主揪看得到；送出需先用 LINE 登入）" aria-label="問主揪"></textarea>
      <button class="bt pink" id="askBtn" type="button">送出</button>
      <p class="joinmsg" id="askHint"></p>
    </div>
    <h2>留言</h2>
    <div id="cmtList"><p class="spec">載入中…</p></div>
    <div class="askbox">
      <textarea id="cmtText" rows="2" maxlength="500" placeholder="公開留言（在 LINE 裡開啟並登入後可用）" aria-label="留言"></textarea>
      <button class="bt pink" id="cmtBtn" type="button">送出留言</button>
      <p class="joinmsg" id="cmtHint"></p>
    </div>
  </div>
  <div class="bar"><div class="in"><button class="bt pink only" id="barBtn" type="button" data-mode="${barMode}" ${barMode === "none" ? "disabled" : ""}>${barLabel}</button></div></div>
  <div class="shm" id="shareModal" hidden><div class="shmb" role="dialog" aria-modal="true" aria-label="分享這一團">
    <div class="shhd"><h3>分享這一團</h3><button class="shx" id="shClose" type="button" aria-label="關閉">✕</button></div>
    <div class="tkt" id="ticketCard">
      <span class="tk-cv${full ? " gry" : ""}">${ev.coverUrl ? `<img src="${escapeHtml(ev.coverUrl)}" alt="" crossorigin="anonymous">` : ""}<i class="tk-i" aria-hidden="true">${escapeHtml(ev.title.slice(0, 1))}</i></span>
      <span class="tk-in">
        <span class="tk-top"><b>${escapeHtml(ev.title)}</b><span class="tk-pr">${escapeHtml(feeText)}</span></span>
        <span class="tk-spec" style="display:block">${escapeHtml(specText)}</span>
        <span class="tk-when" style="display:block">${escapeHtml(whenText)}</span>
        <span class="tk-pl" style="display:block">${escapeHtml(placeText)}</span>
        ${ev.subsidy ? `<span class="tk-sub">${escapeHtml(subsidyBadgeText(ev.subsidy))}</span>` : ""}
      </span>
      <span class="tk-st"><span>${escapeHtml(ticketStatus)}</span></span>
    </div>
    <div class="row5">
      <button id="shLine" type="button">LINE群組</button>
      <button id="shComm" type="button">LINE社群</button>
      <button id="shOther" type="button">其他地方</button>
      <button id="shCopy" type="button">複製文字</button>
      <button id="shImg" type="button">存圖片</button>
      <button id="shVid" type="button">存影片</button>
    </div>
  </div></div>
  <div id="toast" hidden>已複製連結</div>
</article>
<script>window.__PARTY__ = { code: ${JSON.stringify(ev.code)}, liffId: ${JSON.stringify(liffId)}, joinable: ${joinable}, waitlistMode: ${waitlistMode}, closed: ${closed}, full: ${full}, eventId: ${JSON.stringify(ev.id)}, isAdmin: ${opts.isAdmin} };</script>
<script>window.__TICKET__ = { title: ${JSON.stringify(ev.title)}, spec: ${JSON.stringify(specText)}, when: ${JSON.stringify(whenText)}, place: ${JSON.stringify(placeText)}, price: ${JSON.stringify(feeText)}, status: ${JSON.stringify(ticketStatus)}, subsidy: ${JSON.stringify(subsidyBadgeText(ev.subsidy))}, cover: ${JSON.stringify(ev.coverUrl || "")}, full: ${full}, url: ${JSON.stringify(pageUrl)}, ticket: ${JSON.stringify(`${assetBaseUrl(req)}/ticket/${ev.code}.png`)}, text: ${JSON.stringify(shareText)}, flex: ${JSON.stringify(ticketFlex)} };</script>
${liffId ? '<script src="https://static.line-scdn.net/liff/edge/2/sdk.js"></script>' : ""}
<script>
(function () {
  var cfg = window.__PARTY__;
  var TK = window.__TICKET__ || {};
  var btn = document.getElementById("joinBtn");
  var hint = document.getElementById("joinHint");
  function toast(msg) {
    var t = document.getElementById("toast");
    if (!t) return;
    t.textContent = msg; t.hidden = false;
    setTimeout(function () { t.hidden = true; }, 2200);
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  // v37：登入一律走這個 helper 帶 redirectUri 指回本頁。LIFF 官方
  // 文件明載 liff.login() 不帶 redirectUri 時，登入完成預設回到
  // Endpoint URL（站根首頁）——/g 路徑直接被丟掉，站主實測玩家在
  // 一般瀏覽器按「我要加入」登入後被丟到 donttalk 首頁、回不來、
  // 申請送不出去。帶 location.href（在 Endpoint URL 之下，合法）
  // 登入後回到同一團頁，init 會接著完成登入並載入申請狀態。
  function liffLogin() {
    try { liff.login({ redirectUri: location.href }); } catch (e) {}
  }
  // 複製退路共用：clipboard API → execCommand 老路 → 都失敗也給提示，
  // 不再靜默（舊版三處分享鈕都是 clipboard 失敗就吞掉，使用者以為沒反應）。
  function copyText(text, okMsg) {
    var fail = function () { toast("自動複製失敗，請長按網址手動複製：" + TK.url); };
    var legacy = function () {
      try {
        var ta = document.createElement("textarea");
        ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        var ok = document.execCommand && document.execCommand("copy");
        ta.remove();
        if (ok) toast(okMsg); else fail();
      } catch (e) { fail(); }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(okMsg); }).catch(legacy);
    } else legacy();
  }

  // ── 分享 sheet ──
  var shareModal = document.getElementById("shareModal");
  function openShare() { if (shareModal) shareModal.hidden = false; }
  function closeShare() { if (shareModal) shareModal.hidden = true; }
  var sb = document.getElementById("shareBtn"); if (sb) sb.addEventListener("click", openShare);
  var shClose = document.getElementById("shClose"); if (shClose) shClose.addEventListener("click", closeShare);
  if (shareModal) shareModal.addEventListener("click", function (e) { if (e.target === shareModal) closeShare(); });
  // v36：?share=1 分享意圖——非 LIFF 環境按「LINE 群組」會被導向
  // LIFF 深連結（liff.line.me/<id>/g/<code>?share=1），經站根 shim 的
  // liff.state 轉址帶進來（與 ?focus= 同路，query 穿得過）。先記下
  // 意圖並立刻用 replaceState 把參數清掉（避免重整重彈），等下方
  // LIFF init 完成且確定在 LINE 內時自動打開分享 sheet，由使用者
  // 親手點「LINE 群組」走 shareTargetPicker 送 Flex（不自動呼叫
  // picker，無使用者手勢會被擋）。
  var shareIntent = false;
  try {
    var sp = new URLSearchParams(location.search);
    if (sp.get("share") === "1") {
      shareIntent = true;
      sp.delete("share");
      var qs = sp.toString();
      history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
    }
  } catch (e) {}
  // v40：?focus=<joinId> 審核深連結（v22）比照 ?share=1 先記下再清參數。
  // 舊版 applyFocus 在名單渲染後直接讀 location 上的 focus——參數不清，
  // 頁面一旦重載就再平滑捲到該筆一次。LINE webview 旋轉螢幕、重進頁面
  // 都會整頁重載，站主實測（2026-12-31 錄影）：開審核深連結後頁面
  // 「一直自動上下滑」——重載回頂端→自動捲下去→又重載，來回交替。
  // 改成進頁先消費：同一次開啟只捲一次，重載後網址已乾淨不再自動捲；
  // 路徑形式（LIFF 子路徑把 focus= 帶在 pathname）一併清回乾淨路徑。
  var focusIntent = "";
  try {
    var fp = new URLSearchParams(location.search);
    focusIntent = fp.get("focus") || "";
    var fPath = location.pathname;
    var fAt = fPath.indexOf("focus=");
    if (fAt > 0) {
      if (!focusIntent) {
        try { focusIntent = decodeURIComponent(fPath.slice(fAt + 6).split("/")[0].split("&")[0] || ""); } catch (e2) {}
      }
      fPath = fPath.slice(0, fAt).replace(/\\/$/, "");
    }
    if (focusIntent) {
      if (fp.get("focus")) fp.delete("focus");
      var fqs = fp.toString();
      history.replaceState(null, "", fPath + (fqs ? "?" + fqs : "") + location.hash);
    }
  } catch (e) {}
  var shareText = TK.text || (TK.title + "｜" + TK.when + " " + TK.place);
  var shLine = document.getElementById("shLine");
  if (shLine) shLine.addEventListener("click", function () {
    // v27：LINE 群組——LIFF shareTargetPicker 改送 Flex 票根卡；
    // Flex 送失敗退回 v26 票券圖訊息、再失敗退回複製網址。
    // v35：非 LIFF 環境（一般瀏覽器）改開 LINE 官方分享網址
    // line.me/R/msg/text/——手機有裝 LINE 會跳選擇分享對象畫面；
    // 這條也開不起來才退回複製網址。舊版非 LIFF 直接複製連結，
    // 使用者以為按了沒反應（站主 2026-12-31 實測回報）。
    // v36：但 line.me 純文字分享永遠送不出 Flex 卡（站主實測只收到
    // 文字＋連結預覽、沒有票卡）。Flex 只能靠 LIFF shareTargetPicker，
    // 而它只在 LINE App 內開頁時可用——改：非 LIFF 先導向 LIFF 深連結
    // （帶 ?share=1 意圖），進到 LINE 裡 init 完成會自動打開分享
    // sheet（見上方 shareIntent），站主再點一次即送 Flex 卡；
    // LIFF 導向丟例外才退回 v35 純文字分享，再不行才複製連結。
    var fallback = function () {
      copyText(TK.url, "已複製連結（在 LINE App 內開啟可直接分享票券）");
    };
    var openLineShare = function () {
      var shareUrl = "https://line.me/R/msg/text/?" + encodeURIComponent(shareText + "\\n" + TK.url);
      toast("開啟 LINE 分享…");
      try {
        var w = window.open(shareUrl, "_blank");
        if (!w) location.href = shareUrl;
      } catch (e) {
        try { location.href = shareUrl; } catch (e2) { fallback(); }
      }
    };
    var openLiffShare = function () {
      var liffUrl = "https://liff.line.me/" + cfg.liffId + "/g/" + cfg.code + "?share=1";
      toast("在 LINE 裡開啟票券分享…");
      try {
        var w = window.open(liffUrl, "_blank");
        if (!w) location.href = liffUrl;
      } catch (e) {
        try { location.href = liffUrl; } catch (e2) { openLineShare(); }
      }
    };
    var imgMsg = [{ type: "image", originalContentUrl: TK.ticket, previewImageUrl: TK.ticket }];
    try {
      // v52：picker 要用 isApiAvailable 判斷（函式存在不代表可用）；
      // picker 失敗改退 line.me 官方文字分享——一樣會跳 LINE 選群組
      // 畫面，不要直接靜默複製（站主 2027-01-01 回報：按分享選不到
      // LINE 群組）。複製只留最後手段。
      if (window.liff && cfg.liffId && liff.isInClient() && liff.isApiAvailable && liff.isApiAvailable("shareTargetPicker")) {
        if (TK.flex) {
          liff.shareTargetPicker([TK.flex]).catch(function () {
            liff.shareTargetPicker(imgMsg).catch(function () { openLineShare(); });
          });
        } else {
          liff.shareTargetPicker(imgMsg).catch(function () { openLineShare(); });
        }
      } else if (cfg.liffId) openLiffShare();
      else openLineShare();
    } catch (e) { fallback(); }
  });
  var shComm = document.getElementById("shComm");
  if (shComm) shComm.addEventListener("click", function () {
    // v65：LINE 社群——開 LINE 官方分享（line.me/R/msg/text），
    // 在 LINE 的分享畫面選社群送出（社群不吃 Flex 票卡，走文字版）。
    var shareUrl = "https://line.me/R/msg/text/?" + encodeURIComponent(shareText + "\\n" + TK.url);
    toast("開啟 LINE 分享，選社群送出…");
    try {
      var w = window.open(shareUrl, "_blank");
      if (!w) location.href = shareUrl;
    } catch (e) {
      try { location.href = shareUrl; } catch (e2) { copyText(TK.url, "已複製連結，去貼到社群吧"); }
    }
  });
  var shOther = document.getElementById("shOther");
  if (shOther) shOther.addEventListener("click", function () {
    // v65：其他地方——優先系統分享面板（navigator.share），
    // 不支援才退回複製網址（v26 行為）。
    if (navigator.share) {
      navigator.share({ title: TK.title, text: shareText, url: TK.url }).catch(function () {});
    } else {
      copyText(TK.url, "連結已複製，去貼到其他地方吧");
    }
  });
  var shCopy = document.getElementById("shCopy");
  if (shCopy) shCopy.addEventListener("click", function () {
    copyText(shareText + "\\n" + TK.url, "已複製文字，去貼到群組吧");
  });

  // ── 票券卡 canvas（存圖片／存影片共用繪法，本站設計語言） ──
  function ph(t, a, b) { var p = (t - a) / (b - a); return p < 0 ? 0 : p > 1 ? 1 : p; }
  function drawTicket(ctx, W, H, t, img) {
    ctx.fillStyle = "#231d2b"; ctx.fillRect(0, 0, W, H);
    var cw = Math.round(W * 0.38);
    // 封面（進場：淡入＋左移收斂；滿團灰階）
    var cp = ph(t, 0, 0.25);
    ctx.save();
    ctx.globalAlpha = cp;
    ctx.beginPath(); ctx.rect(0, 0, cw, H); ctx.clip();
    if (img) {
      try { ctx.filter = TK.full ? "grayscale(1)" : "none"; } catch (e) {}
      var sc = Math.max(cw / img.width, H / img.height);
      var dw = img.width * sc, dh = img.height * sc;
      ctx.drawImage(img, (cw - dw) / 2 - (1 - cp) * 30, (H - dh) / 2, dw, dh);
      try { ctx.filter = "none"; } catch (e) {}
    } else {
      ctx.fillStyle = "#372e45"; ctx.fillRect(0, 0, cw, H);
      ctx.fillStyle = "#8f86a3";
      ctx.font = "900 150px 'Noto Sans TC','PingFang TC',sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText((TK.title || "？").slice(0, 1), cw / 2, H / 2);
      ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    }
    ctx.restore();
    var grd = ctx.createLinearGradient(cw - 90, 0, cw + 60, 0);
    grd.addColorStop(0, "rgba(35,29,43,0)"); grd.addColorStop(1, "rgba(35,29,43,1)");
    ctx.fillStyle = grd; ctx.fillRect(cw - 90, 0, 150, H);
    var x = cw + 44;
    function line(txt, y, font, color, a, dy) {
      ctx.save(); ctx.globalAlpha = a;
      ctx.fillStyle = color; ctx.font = font;
      ctx.fillText(txt, x, y + (dy || 0));
      ctx.restore();
    }
    // 價格（右上，粉紅）
    var pp = ph(t, 0.5, 0.7);
    ctx.save(); ctx.globalAlpha = pp;
    ctx.fillStyle = "#ff8fb8"; ctx.font = "900 46px 'Noto Sans TC','PingFang TC',sans-serif";
    ctx.textAlign = "right"; ctx.fillText(TK.price || "", W - 48, 92);
    ctx.restore(); ctx.textAlign = "left";
    // 標題（過長縮字）
    var tp = ph(t, 0.15, 0.4);
    var tfs = 76;
    ctx.font = "900 " + tfs + "px 'Noto Sans TC','PingFang TC',sans-serif";
    while (ctx.measureText(TK.title || "").width > W - x - 240 && tfs > 40) {
      tfs -= 6; ctx.font = "900 " + tfs + "px 'Noto Sans TC','PingFang TC',sans-serif";
    }
    line(TK.title || "", 168, "900 " + tfs + "px 'Noto Sans TC','PingFang TC',sans-serif", "#ffffff", tp, (1 - tp) * -18);
    line(TK.spec || "", 232, "34px 'Noto Sans TC','PingFang TC',sans-serif", "#cfc9d6", ph(t, 0.3, 0.5), 0);
    line(TK.when || "", 322, "800 54px 'Noto Sans TC','PingFang TC',sans-serif", "#ffffff", ph(t, 0.45, 0.65), 0);
    line(TK.place || "", 382, "38px 'Noto Sans TC','PingFang TC',sans-serif", "#cfc9d6", ph(t, 0.55, 0.75), 0);
    // v26：主揪補貼黃標（有補貼才畫，位置在地點列下方）
    if (TK.subsidy) {
      var bp = ph(t, 0.6, 0.8);
      ctx.save(); ctx.globalAlpha = bp;
      ctx.font = "800 30px 'Noto Sans TC','PingFang TC',sans-serif";
      var bw = ctx.measureText(TK.subsidy).width + 36;
      ctx.fillStyle = "#f5b942";
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, 404, bw, 46, 23); else ctx.rect(x, 404, bw, 46);
      ctx.fill();
      ctx.fillStyle = "#231d2b"; ctx.textBaseline = "middle";
      ctx.fillText(TK.subsidy, x + 18, 428);
      ctx.restore(); ctx.textBaseline = "alphabetic";
    }
    // 狀態戳（最後蓋印進場）
    var sp = ph(t, 0.75, 0.95);
    if (sp > 0) {
      var label = TK.status || "";
      ctx.font = "900 42px 'Noto Sans TC','PingFang TC',sans-serif";
      var tw = ctx.measureText(label).width + 52;
      var cx = x + tw / 2, cy = 492;
      ctx.save();
      ctx.translate(cx, cy); ctx.scale(1 + (1 - sp) * 0.7, 1 + (1 - sp) * 0.7);
      ctx.globalAlpha = sp;
      ctx.fillStyle = "#cc2860";
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-tw / 2, -34, tw, 68, 34); else ctx.rect(-tw / 2, -34, tw, 68);
      ctx.fill();
      ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(label, 0, 3);
      ctx.restore();
      ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    }
    ctx.save(); ctx.globalAlpha = ph(t, 0.6, 0.85);
    ctx.fillStyle = "#8f86a3"; ctx.font = "28px 'Noto Sans TC','PingFang TC',sans-serif";
    ctx.fillText("不說揪團", x, H - 42);
    ctx.restore();
  }
  function loadCover() {
    return new Promise(function (resolve) {
      if (!TK.cover) { resolve(null); return; }
      var img = new Image();
      img.crossOrigin = "anonymous";
      var done = false;
      var to = setTimeout(function () { if (!done) { done = true; resolve(null); } }, 3000);
      img.onload = function () { if (!done) { done = true; clearTimeout(to); resolve(img); } };
      img.onerror = function () { if (!done) { done = true; clearTimeout(to); resolve(null); } };
      img.src = TK.cover;
    });
  }
  function ticketCanvas(img, t) {
    var c = document.createElement("canvas");
    c.width = 1200; c.height = 630;
    drawTicket(c.getContext("2d"), 1200, 630, t, img);
    return c;
  }
  function saveBlob(blob, name) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }
  function makeImage() {
    return loadCover().then(function (img) {
      var c = ticketCanvas(img, 1);
      return new Promise(function (resolve, reject) {
        try {
          c.toBlob(function (b) {
            if (b) { resolve(b); return; }
            // 封面跨域污染 canvas 時退回無封面版，至少存得到票券
            try {
              var c2 = ticketCanvas(null, 1);
              c2.toBlob(function (b2) { b2 ? resolve(b2) : reject(new Error("toBlob failed")); }, "image/png");
            } catch (e2) { reject(e2); }
          }, "image/png");
        } catch (e) {
          try {
            var c3 = ticketCanvas(null, 1);
            c3.toBlob(function (b3) { b3 ? resolve(b3) : reject(e); }, "image/png");
          } catch (e3) { reject(e); }
        }
      });
    });
  }
  function makeVideo() {
    if (!window.MediaRecorder) return Promise.reject(new Error("MediaRecorder 不支援"));
    return loadCover().then(function (img) {
      var c = document.createElement("canvas");
      c.width = 1200; c.height = 630;
      var ctx = c.getContext("2d");
      if (!c.captureStream) throw new Error("captureStream 不支援");
      var stream = c.captureStream(30);
      var mime = "";
      var candidates = ["video/mp4", "video/webm;codecs=vp9", "video/webm"];
      for (var i = 0; i < candidates.length; i++) {
        if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(candidates[i])) { mime = candidates[i]; break; }
      }
      var rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 4000000 } : { videoBitsPerSecond: 4000000 });
      var chunks = [];
      rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
      return new Promise(function (resolve, reject) {
        rec.onstop = function () {
          var type = mime || "video/webm";
          resolve({ blob: new Blob(chunks, { type: type }), ext: type.indexOf("mp4") >= 0 ? "mp4" : "webm" });
        };
        rec.onerror = function () { reject(new Error("MediaRecorder 錯誤")); };
        var DUR = 5000, t0 = performance.now();
        (function frame(now) {
          var p = Math.min(1, ((now || performance.now()) - t0) / DUR);
          try { drawTicket(ctx, 1200, 630, p, img); } catch (e) {
            try { drawTicket(ctx, 1200, 630, p, null); } catch (e2) {}
          }
          if (p < 1) requestAnimationFrame(frame);
          else setTimeout(function () { try { rec.stop(); } catch (e) { reject(e); } }, 120);
        })(t0);
        rec.start(200);
      });
    });
  }
  window.__partyTicket = { makeImage: makeImage, makeVideo: makeVideo, drawTicket: drawTicket };
  var shImg = document.getElementById("shImg");
  if (shImg) shImg.addEventListener("click", function () {
    // v26：存圖片改下載 server 端 1080×405 靜態票券圖（與 LIFF 分享同一張）
    var a = document.createElement("a");
    a.href = TK.ticket; a.download = "party-" + cfg.code + ".png";
    document.body.appendChild(a); a.click(); a.remove();
    toast("票券圖下載中");
  });
  var shVid = document.getElementById("shVid");
  if (shVid) shVid.addEventListener("click", function () {
    shVid.disabled = true; var old = shVid.textContent; shVid.textContent = "錄影中…";
    makeVideo().then(function (r) { saveBlob(r.blob, "party-" + cfg.code + "." + r.ext); toast("影片已下載"); })
      .catch(function () { toast("這台裝置不支援存影片，請改用存圖片"); })
      .then(function () { shVid.disabled = false; shVid.textContent = old; });
  });

  // ── 底部列 ──
  var barBtn = document.getElementById("barBtn");
  function barToShare() {
    if (!barBtn) return;
    barBtn.textContent = "分享到群組";
    barBtn.disabled = false;
    barBtn.onclick = openShare;
  }
  if (barBtn) {
    var mode = barBtn.getAttribute("data-mode");
    if (mode === "share") barBtn.addEventListener("click", openShare);
    else if (mode === "admin") barBtn.addEventListener("click", function () { location.href = "/party-admin"; });
    else if (mode === "apply") barBtn.addEventListener("click", function () {
      var box = document.getElementById("applyBox");
      if (box) {
        box.scrollIntoView({ behavior: "smooth", block: "center" });
        var c = document.getElementById("fContact");
        if (c) setTimeout(function () { c.focus({ preventScroll: true }); }, 450);
      }
    });
  }

  // ── 主揪名單（完整版含聯絡方式，只有主揪看得到） ──
  var ownerMode = null; // "admin" | "liff"
  var myUid = "";
  var profile = null;
  var idToken = ""; // v22：LIFF ID token，join 送出時帶給後端驗章
  function segLabel(seg) {
    if (seg === "male") return "男";
    if (seg === "female") return "女";
    if (seg === "any") return "男女不限";
    return "";
  }
  function contactLine(j) {
    if (!j.contact) return "";
    var raw = String(j.contact);
    var digits = raw.replace(/[^0-9]/g, "");
    var isPhone = /^\\+?[0-9][0-9\\- ]{6,}$/.test(raw.trim()) && digits.length >= 8;
    if (isPhone) {
      return "<small>聯絡：<a class='flink' href='tel:" + esc(digits) + "'>" + esc(raw) + "</a></small>";
    }
    var idFor = raw.replace(/^line\\s*id[:：]?\\s*/i, "").trim();
    var link = /^[A-Za-z0-9._-]+$/.test(idFor)
      ? " <a class='flink' href='https://line.me/ti/p/~" + encodeURIComponent(idFor) + "' target='_blank' rel='noopener'>加好友</a>"
      : "";
    return "<small>聯絡：" + esc(raw) + link + "</small>";
  }
  function rosterRow(j, ev) {
    var row = document.createElement("li");
    var stHtml = j.status === "accepted"
      ? "<span class='st ok'>已加入</span>"
      : j.status === "pending"
        ? "<span class='st wait'>待審核</span>"
        : j.status === "waitlist"
          ? "<span class='st wl'>候補</span>"
          : "<span class='st'>已婉拒</span>";
    var acts = "";
    if (j.status === "pending") {
      acts = "<span class='acts'><button type='button' class='ok' data-act='accept'>收</button><button type='button' data-act='decline'>婉拒</button></span>";
    } else if (j.status === "accepted" || j.status === "waitlist") {
      acts = "<span class='acts'><button type='button' class='danger' data-act='remove'>移除</button></span>";
    }
    var seg = segLabel(j.segment);
    // v22：有 LINE 頭像用頭像圖（主揪一眼認人），沒有退回名字首字圓圈。
    var avHtml = j.pictureUrl
      ? "<img class='av' src='" + esc(j.pictureUrl) + "' alt='' loading='lazy'>"
      : "<span class='av' aria-hidden='true'>" + esc((j.displayName || "？").slice(0, 1)) + "</span>";
    row.dataset.joinId = j.id;
    row.innerHTML = avHtml
      + "<span><b>" + esc(j.displayName) + "</b>" + (j.isTest ? " <span class='segt'>測試</span>" : "") + (seg ? " <span class='segt'>" + esc(seg) + "</span>" : "")
      + contactLine(j)
      + (j.note ? "<small class='notel'>" + esc(j.note) + "</small>" : "")
      + "</span>" + (acts || stHtml);
    row.querySelectorAll("[data-act]").forEach(function (b) {
      b.addEventListener("click", function () { review(j.id, b.getAttribute("data-act"), b); });
    });
    return row;
  }
  function renderOwner(ev, questions) {
    var box = document.getElementById("ownerRoster");
    var card = document.getElementById("ownerCard");
    if (!box || !ev) return;
    card.hidden = false;
    var joins = ev.joins || [];
    var main = joins.filter(function (j) { return j.status === "pending" || j.status === "accepted"; });
    var wl = joins.filter(function (j) { return j.status === "waitlist"; });
    var declined = joins.filter(function (j) { return j.status === "declined"; });
    box.innerHTML = "";
    function addList(rows, emptyText) {
      if (!rows.length && !ev.seatsTaken) {
        var p = document.createElement("p");
        p.style.color = "var(--mute)";
        p.textContent = emptyText;
        box.appendChild(p);
        return;
      }
      var ul = document.createElement("ul");
      ul.className = "who";
      if (ev.seatsTaken > 0) {
        var li = document.createElement("li");
        li.innerHTML = "<span class='av' aria-hidden='true'>揪</span><span><b>主揪先卡位 " + ev.seatsTaken + " 人</b><small>主揪的朋友先報</small></span><span class='st ok'>已加入</span>";
        ul.appendChild(li);
      }
      rows.forEach(function (j) { ul.appendChild(rosterRow(j, ev)); });
      box.appendChild(ul);
    }
    addList(main, "還沒有人申請。");
    if (wl.length) {
      var h = document.createElement("h3");
      h.className = "ownh";
      h.textContent = "候補名單（" + wl.length + "）";
      box.appendChild(h);
      var ul2 = document.createElement("ul");
      ul2.className = "who";
      wl.forEach(function (j) { ul2.appendChild(rosterRow(j, ev)); });
      box.appendChild(ul2);
    }
    if (declined.length) {
      var dp = document.createElement("p");
      dp.style.color = "var(--mute)";
      dp.style.fontSize = "13.5px";
      dp.textContent = "已婉拒 " + declined.length + " 人（紀錄保留，不佔位）";
      box.appendChild(dp);
    }
    if (questions && questions.length) {
      var qh = document.createElement("h3");
      qh.className = "ownh";
      qh.textContent = "問主揪的問題（" + questions.length + "）";
      box.appendChild(qh);
      var ul3 = document.createElement("ul");
      ul3.className = "who";
      questions.forEach(function (q) {
        var li = document.createElement("li");
        var dt = new Date(q.createdAt);
        var ts = (dt.getMonth() + 1) + "/" + dt.getDate() + " " + String(dt.getHours()).padStart(2, "0") + ":" + String(dt.getMinutes()).padStart(2, "0");
        li.innerHTML = "<span class='av' aria-hidden='true'>" + esc((q.displayName || "？").slice(0, 1)) + "</span><span><b>" + esc(q.displayName) + "</b> <span class='segt'>" + ts + "</span><small class='notel'>" + esc(q.text) + "</small></span>";
        ul3.appendChild(li);
      });
      box.appendChild(ul3);
    }
    // v66：再開一次——已取消或已結束的團，團主一鍵複製成新團
    // （帶原設定、日期清空重選）。admin session 的版本由伺服器
    // 渲染在 ownerCard 裡，這裡只補 LIFF 團主（經 host/enter 換
    // session 再帶 copy 參數進管理頁）。
    if (ownerMode !== "admin" && (ev.status === "cancelled" || (ev.startsAt && ev.startsAt <= Date.now()))) {
      var ops = document.createElement("div");
      ops.className = "ops";
      ops.style.marginTop = "14px";
      var ra = document.createElement("a");
      ra.className = "bt line";
      ra.textContent = "再開一次（複製成新團）";
      ra.href = "/party/host/enter?uid=" + encodeURIComponent(myUid) + "&copy=" + encodeURIComponent(ev.id);
      ops.appendChild(ra);
      box.appendChild(ops);
    }
    applyFocus();
  }
  // v22：通知卡深連結帶 ?focus=<joinId>——名單渲染後把該筆捲進
  // 畫面並高亮（LIFF 子路徑與一般 query string 兩種形式都吃）。
  // v40：focus 值改吃進頁時已消費好的 focusIntent（參數已從網址
  // 清掉，見上方 v40 區塊），這裡不再讀 location——重載後網址
  // 乾淨、applyFocus 直接 return，不會再觸發捲動。
  function applyFocus() {
    if (!focusIntent) return;
    var row = document.querySelector("[data-join-id='" + CSS.escape(focusIntent) + "']");
    if (row) {
      row.classList.add("focus");
      row.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }
  function review(joinId, act, btnEl) {
    btnEl.disabled = true;
    var done = function () { setTimeout(function () { location.reload(); }, 500); };
    var fail = function (msg) { btnEl.disabled = false; if (msg) alert(msg); };
    if (ownerMode === "admin") {
      var url = act === "remove"
        ? "/api/party-admin/events/" + cfg.eventId + "/joins/" + joinId
        : "/api/party-admin/events/" + cfg.eventId + "/joins/" + joinId + "/" + act;
      fetch(url, { method: act === "remove" ? "DELETE" : "POST" })
        .then(function (r) { return r.json().then(function (b) { return { s: r.status, b: b }; }); })
        .then(function (res) { if (res.s === 200) done(); else fail(res.b && res.b.error); })
        .catch(function () { fail("網路不穩，請再試一次"); });
    } else {
      fetch("/g/" + cfg.code + "/joins/" + joinId + "/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lineUserId: myUid, action: act })
      }).then(function (r) { return r.json().then(function (b) { return { s: r.status, b: b }; }); })
        .then(function (res) { if (res.s === 200) done(); else fail(res.b && res.b.error); })
        .catch(function () { fail("網路不穩，請再試一次"); });
    }
  }
  function loadOwnerAdmin() {
    ownerMode = "admin";
    fetch("/api/party-admin/events").then(function (r) { return r.json(); }).then(function (d) {
      var ev = (d.events || []).filter(function (e) { return e.id === cfg.eventId; })[0];
      if (!ev) return;
      // 問題列表走 roster 端點（admin session 同樣授權），與名單分開取
      fetch("/g/" + cfg.code + "/roster")
        .then(function (r) { return r.json(); })
        .then(function (rd) { renderOwner(ev, (rd && rd.questions) || []); })
        .catch(function () { renderOwner(ev, []); });
    }).catch(function () {});
  }
  function loadOwnerLiff() {
    ownerMode = "liff";
    fetch("/g/" + cfg.code + "/roster?uid=" + encodeURIComponent(myUid))
      .then(function (r) { return r.json(); })
      .then(function (d) { if (d && d.event) renderOwner(d.event, d.questions || []); })
      .catch(function () {});
  }
  if (cfg.isAdmin) loadOwnerAdmin();

  // ── 申請加入／候補 ──
  var seg = "";
  var segRow = document.getElementById("segRow");
  if (segRow) {
    segRow.querySelectorAll("button").forEach(function (b) {
      b.addEventListener("click", function () {
        seg = seg === b.getAttribute("data-seg") ? "" : b.getAttribute("data-seg");
        segRow.querySelectorAll("button").forEach(function (x) {
          var on = x.getAttribute("data-seg") === seg;
          x.classList.toggle("on", on);
          x.setAttribute("aria-pressed", on ? "true" : "false");
        });
      });
    });
  }
  function setBarDone(text) {
    if (barBtn) { barBtn.textContent = text; barBtn.disabled = true; barBtn.onclick = null; }
  }
  function hideForm() {
    var f = document.getElementById("applyForm"); if (f) f.style.display = "none";
  }
  // v22：已被接受且團有群組連結 → 顯示「加入 LINE 群組」按鈕。
  // v26：memberNote 由 status 端點只對 accepted 回傳，拿到才顯示。
  function setJoined(groupUrl, memberNote) {
    if (btn) { btn.disabled = true; btn.classList.add("joined"); btn.textContent = "已加入 ✓"; }
    setBarDone("已加入 ✓");
    hideForm();
    hint.className = "joinmsg okm";
    hint.textContent = "你已經在名單上了，到時見！";
    if (groupUrl) {
      var gb = document.getElementById("groupBtn");
      if (gb) { gb.href = groupUrl; gb.hidden = false; }
    }
    if (memberNote) {
      var mb = document.getElementById("memberNoteBox");
      var mt = document.getElementById("memberNoteText");
      if (mb && mt) { mt.textContent = memberNote; mb.hidden = false; }
    }
  }
  function setPending() {
    if (btn) { btn.disabled = true; btn.classList.add("pending"); btn.textContent = "申請中，等團主確認"; }
    setBarDone("申請中");
    hideForm();
    hint.textContent = "申請已送出，團主確認後會通知你。";
  }
  function setWaitlisted() {
    if (btn) { btn.disabled = true; btn.classList.add("pending"); btn.textContent = "候補中"; }
    setBarDone("候補中");
    hideForm();
    hint.className = "joinmsg okm";
    hint.textContent = "已排進候補名單，有名額空出會第一時間用 LINE 通知你。";
  }

  // ── 問主揪 ──
  var askBtn = document.getElementById("askBtn");
  var askHint = document.getElementById("askHint");
  if (askBtn) askBtn.addEventListener("click", function () {
    var ta = document.getElementById("askText");
    var text = ta ? ta.value.trim() : "";
    if (!text) {
      askHint.className = "joinmsg err";
      askHint.textContent = "請先寫下想問的問題。";
      if (ta) ta.focus();
      return;
    }
    if (!profile) {
      // 未登入：LIFF 可用就直接帶去登入（同申請鈕 v22 的作法），
      // 不要只丟一行錯誤讓人打完字才發現送不出去。
      // v42：init 還沒啟動（外部瀏覽器延後 init）先啟動並帶去登入。
      if (!liffStarted) { initLiff(true); return; }
      if (liffCanLogin) { liffLogin(); return; }
      askHint.className = "joinmsg err";
      askHint.textContent = LOGIN_NOTE;
      return;
    }
    askBtn.disabled = true;
    askBtn.textContent = "送出中…";
    fetch("/g/" + cfg.code + "/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lineUserId: profile.userId, displayName: profile.displayName, text: text })
    }).then(function (r) {
      return r.json().then(function (b) { return { s: r.status, b: b }; });
    }).then(function (res) {
      askBtn.disabled = false;
      askBtn.textContent = "送出";
      if (res.s === 200) {
        if (ta) ta.value = "";
        askHint.className = "joinmsg okm";
        askHint.textContent = "已送出，主揪看得到你的問題。";
      } else {
        askHint.className = "joinmsg err";
        askHint.textContent = (res.b && res.b.error) || "送出失敗，請稍後再試。";
      }
    }).catch(function () {
      askBtn.disabled = false;
      askBtn.textContent = "送出";
      askHint.className = "joinmsg err";
      askHint.textContent = "網路不穩，送出失敗，請再試一次。";
    });
  });

  // ── v26：留言回覆串（公開顯示；身分比照問主揪用 LIFF profile，
  // 主揪本人以站主身分留言） ──
  var cmtList = document.getElementById("cmtList");
  var cmtBtn = document.getElementById("cmtBtn");
  var cmtHint = document.getElementById("cmtHint");
  function cmtIdentity() {
    if (profile) return { lineUserId: profile.userId, displayName: profile.displayName, pictureUrl: profile.pictureUrl || "" };
    if (cfg.isAdmin) return { lineUserId: "owner", displayName: "不說（主揪）", pictureUrl: "" };
    return null;
  }
  function fmtCmtDate(ts) {
    var d = new Date(ts);
    return (d.getMonth() + 1) + "/" + d.getDate() + " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  function postComment(text, parentId, done) {
    var idn = cmtIdentity();
    if (!idn) {
      // v42：init 還沒啟動（外部瀏覽器延後 init）先啟動並帶去登入。
      if (!liffStarted) { initLiff(true); return; }
      if (liffCanLogin) { liffLogin(); return; }
      if (cmtHint) { cmtHint.className = "joinmsg err"; cmtHint.textContent = LOGIN_NOTE; }
      return;
    }
    fetch("/g/" + cfg.code + "/comments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lineUserId: idn.lineUserId, displayName: idn.displayName, pictureUrl: idn.pictureUrl, text: text, parentId: parentId || "" })
    }).then(function (r) {
      return r.json().then(function (b) { return { s: r.status, b: b }; });
    }).then(function (res) {
      if (res.s !== 201) {
        if (cmtHint) { cmtHint.className = "joinmsg err"; cmtHint.textContent = "留言失敗：" + ((res.b && res.b.error) || "請再試一次"); }
        return;
      }
      if (done) done();
      loadComments();
    }).catch(function () {
      if (cmtHint) { cmtHint.className = "joinmsg err"; cmtHint.textContent = "留言失敗：網路不穩。"; }
    });
  }
  function loadComments() {
    if (!cmtList) return;
    fetch("/g/" + cfg.code + "/comments").then(function (r) { return r.json(); }).then(function (d) {
      var rows = (d && d.comments) || [];
      if (!rows.length) { cmtList.innerHTML = "<p class='spec'>還沒有留言，來留第一句吧。</p>"; return; }
      var tops = rows.filter(function (c) { return !c.parentId; });
      var byParent = {};
      rows.forEach(function (c) { if (c.parentId) { (byParent[c.parentId] = byParent[c.parentId] || []).push(c); } });
      cmtList.innerHTML = "";
      tops.forEach(function (c) {
        var div = document.createElement("div");
        div.innerHTML = "";
        var head = document.createElement("div"); head.className = "cmt";
        head.innerHTML = "<span class='cn'></span><span class='cd'></span><p class='ct'></p>";
        head.querySelector(".cn").textContent = c.displayName;
        head.querySelector(".cd").textContent = fmtCmtDate(c.createdAt);
        head.querySelector(".ct").textContent = c.text;
        var rp = document.createElement("button"); rp.type = "button"; rp.className = "rp"; rp.textContent = "回覆";
        head.appendChild(rp);
        div.appendChild(head);
        var rbox = document.createElement("div"); rbox.className = "rbox"; rbox.hidden = true;
        rbox.innerHTML = "<textarea rows='2' maxlength='500' placeholder='回覆這則留言'></textarea><button class='bt pink' type='button'>送出回覆</button>";
        rp.addEventListener("click", function () { rbox.hidden = !rbox.hidden; if (!rbox.hidden) rbox.querySelector("textarea").focus(); });
        rbox.querySelector("button").addEventListener("click", function () {
          var t = rbox.querySelector("textarea").value.trim();
          if (!t) return;
          postComment(t, c.id, function () { rbox.querySelector("textarea").value = ""; rbox.hidden = true; });
        });
        div.appendChild(rbox);
        (byParent[c.id] || []).forEach(function (rc) {
          var rd = document.createElement("div"); rd.className = "cmt rep";
          rd.innerHTML = "<span class='cn'></span><span class='cd'></span><p class='ct'></p>";
          rd.querySelector(".cn").textContent = rc.displayName;
          rd.querySelector(".cd").textContent = fmtCmtDate(rc.createdAt);
          rd.querySelector(".ct").textContent = rc.text;
          div.appendChild(rd);
        });
        cmtList.appendChild(div);
      });
    }).catch(function () { cmtList.innerHTML = "<p class='spec'>留言載入失敗，請重新整理。</p>"; });
  }
  if (cmtBtn) cmtBtn.addEventListener("click", function () {
    var ta = document.getElementById("cmtText");
    var text = ta ? ta.value.trim() : "";
    if (!text) {
      if (cmtHint) { cmtHint.className = "joinmsg err"; cmtHint.textContent = "請先寫下留言內容。"; }
      if (ta) ta.focus();
      return;
    }
    postComment(text, "", function () { if (ta) ta.value = ""; if (cmtHint) { cmtHint.className = "joinmsg"; cmtHint.textContent = ""; } });
  });
  loadComments();

  // ── 問主揪／留言的登入提示（v31）──
  // 設計依據：問主揪（v20）與留言（v26）身分都走 LIFF profile（主揪要
  // 知道是誰問的），未登入本來就送不出。舊版要等打完字按送出才跳錯誤，
  // 而且「沒寫」錯誤在打字後不會自己消失，看起來像打了字還被說沒寫。
  // 改成：① 身分確定未登入時，欄位旁先常駐說明＋送出鈕直接帶去登入；
  // ② 一打字就清掉「沒寫」的舊錯誤（未登入時改回登入說明）。
  var LOGIN_NOTE = "問主揪／留言要用 LINE 登入（主揪要知道是誰問的）。按送出會帶你去登入，或改在 LINE 裡開啟此頁。";
  var LINE_ONLY_NOTE = "問主揪／留言要在 LINE 裡開啟此頁才能用。";
  var liffCanLogin = false; // LIFF init 成功但未登入時，按送出可直接 liff.login()
  var loginNoteText = ""; // 已顯示的登入說明（空字串＝目前身分可用或未定）
  function showLoginNotes(noteText) {
    loginNoteText = noteText;
    if (askHint && !askHint.textContent) { askHint.className = "joinmsg"; askHint.textContent = noteText; }
    if (cmtHint && !cmtHint.textContent && !cfg.isAdmin) { cmtHint.className = "joinmsg"; cmtHint.textContent = noteText; }
  }
  function clearStaleEmptyHint(ta, hint, emptyMsg) {
    if (!ta || !hint) return;
    ta.addEventListener("input", function () {
      if (ta.value.trim() && hint.textContent === emptyMsg) {
        hint.className = "joinmsg";
        hint.textContent = (!profile && loginNoteText) ? loginNoteText : "";
      }
    });
  }
  clearStaleEmptyHint(document.getElementById("askText"), askHint, "請先寫下想問的問題。");
  clearStaleEmptyHint(document.getElementById("cmtText"), cmtHint, "請先寫下留言內容。");

  if (cfg.closed) return;
  if (!cfg.liffId || !btn) {
    if (btn) {
      btn.disabled = true;
      hint.textContent = "申請／候補要在 LINE 裡開啟此連結才能用（主揪尚未完成 LIFF 設定）；在 LINE 看到這頁的人請直接點連結開啟。";
    }
    showLoginNotes(LINE_ONLY_NOTE);
    return;
  }
  // v42：LIFF init 改「需要時才啟動」——站主 2026-12-31 錄影實證：
  // 在 LINE App 外的瀏覽器（一般瀏覽器／App 內建瀏覽器）開啟 /g，
  // liff.init() 會把整頁丟去 access.line.me 登入，登入態在該環境
  // 又留不住，變成一開頁就被反覆丟去登入頁（站主：「Liff應用」
  // 還沒解決）。改成：人在 LINE App 內（UA 帶 Line/）或帶
  // ?share／?focus 意圖進來才一進頁 init；其餘環境先不 init，
  // 等使用者點申請／候補／送出問題／留言（真的需要身分）才啟動
  // 並直接帶去登入。純看團不再被登入流程打斷。
  var liffStarted = false;
  var liffWantLogin = false;
  function initLiff(wantLogin) {
    if (wantLogin) liffWantLogin = true;
    if (liffStarted) return;
    liffStarted = true;
    liff.init({ liffId: cfg.liffId }).then(function () {
    // v36：帶 ?share=1 意圖進來的（非 LIFF 環境按「LINE 群組」導向
    // LIFF 深連結），init 完成且確定人在 LINE 內就先打開分享 sheet，
    // 讓站主親手點「LINE 群組」送 Flex 票券卡（不自動呼叫
    // shareTargetPicker，無使用者手勢會被擋）。
    if (shareIntent && window.liff && liff.isInClient()) openShare();
    if (!liff.isLoggedIn()) {
      liffCanLogin = true;
      showLoginNotes(LOGIN_NOTE);
      hint.textContent = "點下方按鈕用 LINE 登入後即可" + (cfg.waitlistMode ? "候補" : "申請") + "。";
      // v42：這次 init 是使用者點了需要身分的動作才啟動的 → 直接帶去登入，不必再點一次。
      if (liffWantLogin) { liffLogin(); return; }
      btn.addEventListener("click", function () { liffLogin(); });
      // v22：底部列的「我要加入／我要候補」也要先登入（強制登入）。
      if (barBtn && barBtn.getAttribute("data-mode") === "apply") {
        barBtn.addEventListener("click", function () { liffLogin(); });
      }
      return;
    }
    // v57：登入成功 → 清除自動 init 一次性標記，之後的深連結
    // 可再自動 init（已登入不會被丟去 access.line.me）。
    try { sessionStorage.removeItem("partyLiffAuto:" + cfg.code); } catch (e) {}
    try { localStorage.removeItem("partyLiffAuto:" + cfg.code); } catch (e) {}
    return liff.getProfile().then(function (p) {
      profile = p;
      myUid = p.userId;
      try { idToken = liff.getIDToken() || ""; } catch (e) { idToken = ""; }
      return fetch("/g/" + cfg.code + "/status?uid=" + encodeURIComponent(p.userId))
        .then(function (r) { return r.json(); })
        .then(function (s) {
          if (!s) return;
          if (s.isOwner) {
            var ab = document.getElementById("applyBox"); if (ab) ab.style.display = "none";
            var ask = document.querySelector(".askbox"); if (ask) ask.style.display = "none";
            // v55：照缺一角——主揪的大按鈕恆為「分享到群組」
            // （未額滿也一樣，不再是「報名的人」捲動鈕）；名單在
            // 同頁 ownerCard、內含管理頁連結。
            barToShare();
            loadOwnerLiff();
          } else if (s.myStatus === "accepted" || s.joined) {
            setJoined(s.groupUrl, s.memberNote);
          } else if (s.myStatus === "pending") {
            setPending();
          } else if (s.myStatus === "waitlist") {
            setWaitlisted();
          } else if (s.myStatus === "declined") {
            btn.textContent = cfg.waitlistMode ? "重新候補" : "重新申請";
            hint.textContent = "你先前的申請被婉拒了，可以再" + (cfg.waitlistMode ? "候補" : "申請") + "一次。";
          }
        })
        .catch(function () {});
    });
    }).catch(function () {
      showLoginNotes(LINE_ONLY_NOTE);
      hint.textContent = "LIFF 初始化失敗，請改在 LINE App 裡開啟此連結。";
    });
  }
  // v56：站主 2027-01-01 錄影再實證——在 LINE 內建瀏覽器開 /g，
  // 一進頁 liff.init() 就把整頁丟去 access.line.me，回到頁面後
  // 登入態仍不成立、init 又再丟一次，網址列在 access.line.me
  // 與本站之間每秒跳、頁面無限重載（v42 只擋了 LINE 外瀏覽器，
  // LINE 內同樣中招）。改成一律不自動 init：只有帶 ?share／
  // ?focus 意圖的深連結才一進頁 init，其餘（含 LINE 內）都等
  // 使用者點申請／候補／提問／留言才 init+login。純看團不跳轉。
  if (shareIntent || focusIntent) {
    // v57：一次性防護（站主 2027-01-01 19:17 錄影實證 v56 仍跳）：
    // 帶意圖深連結自動 init 後，LIFF 登入流程把整頁丟去
    // access.line.me、再經站根 shim 帶回同一條 ?focus 連結，
    // 第二次進頁又自動 init → 網址列每秒來回跳、无限重載。
    // 改成：同一分頁 60 秒內只自動試一次（sessionStorage＋
    // localStorage 時間戳雙保險）；跳過時不自動 init，改由
    // 使用者點申請／管理按鈕才啟動。登入成功後清除標記
    // （見 initLiff 內），之後的深連結仍可自動 init——已登入
    // 的 init 不會再被丟去登入頁，不會重演迴圈。
    var autoKey = "partyLiffAuto:" + cfg.code;
    var autoTried = false;
    try { autoTried = !!sessionStorage.getItem(autoKey); } catch (e) {}
    if (!autoTried) {
      try { autoTried = (Date.now() - (+(localStorage.getItem(autoKey) || 0))) < 60000; } catch (e) {}
    }
    if (!autoTried) {
      try { sessionStorage.setItem(autoKey, "1"); } catch (e) {}
      try { localStorage.setItem(autoKey, String(Date.now())); } catch (e) {}
      initLiff(false);
    } else {
      if (btn) btn.addEventListener("click", function () { initLiff(true); });
      if (barBtn && barBtn.getAttribute("data-mode") === "apply") {
        barBtn.addEventListener("click", function () { initLiff(true); });
      }
    }
  } else {
    if (btn) btn.addEventListener("click", function () { initLiff(true); });
    if (barBtn && barBtn.getAttribute("data-mode") === "apply") {
      barBtn.addEventListener("click", function () { initLiff(true); });
    }
  }
  btn.addEventListener("click", function () {
    if (!profile) return;
    var contactEl = document.getElementById("fContact");
    var noteEl = document.getElementById("fNote");
    var contact = contactEl ? contactEl.value.trim() : "";
    var note = noteEl ? noteEl.value.trim() : "";
    if (!contact) {
      hint.className = "joinmsg err";
      hint.textContent = "請先留聯絡方式，團主確認後才找得到你。";
      if (contactEl) contactEl.focus();
      return;
    }
    btn.disabled = true;
    btn.textContent = "送出中…";
    fetch("/g/" + cfg.code + "/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lineUserId: profile.userId, displayName: profile.displayName, pictureUrl: profile.pictureUrl || "", idToken: idToken || undefined, contact: contact, note: note, segment: seg, waitlist: cfg.waitlistMode })
    }).then(function (r) {
      return r.json().then(function (body) { return { status: r.status, body: body }; });
    }).then(function (res) {
      if (res.status === 200) {
        if (res.body && res.body.status === "waitlist") setWaitlisted();
        else if (res.body && res.body.already && res.body.status === "accepted") setJoined(res.body.groupUrl, res.body.memberNote);
        else setPending();
      } else if (res.status === 409) {
        hint.className = "joinmsg err";
        hint.textContent = (res.body && res.body.error) || "本團已額滿或已截止。";
        btn.textContent = "無法申請";
      } else {
        hint.className = "joinmsg err";
        hint.textContent = (res.body && res.body.error) || "申請失敗，請稍後再試。";
        btn.disabled = false;
        btn.textContent = cfg.waitlistMode ? "我要候補" : "申請加入";
      }
    }).catch(function () {
      hint.className = "joinmsg err";
      hint.textContent = "網路不穩，申請失敗，請再試一次。";
      btn.disabled = false;
      btn.textContent = cfg.waitlistMode ? "我要候補" : "申請加入";
    });
  });
})();
</script>`;

  return uiShell({
    title,
    desc,
    ogImage,
    active: "home",
    hideTab: true,
    loggedIn: opts.isAdmin,
    extraHead: `<meta property="og:url" content="${escapeHtml(pageUrl)}">
<meta property="og:site_name" content="不說揪團">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>
<style>
#joinBtn.joined{background:var(--ok)}
#joinBtn.pending{background:#a86e00}
#groupBtn[hidden]{display:none}
.seg button.on{background:var(--dark);color:#fff;border-color:var(--dark)}
#toast{position:fixed;left:50%;bottom:calc(96px + env(safe-area-inset-bottom));transform:translateX(-50%);background:var(--dark);color:#fff;padding:10px 18px;border-radius:99px;font-size:14px;z-index:80;box-shadow:0 8px 24px rgba(0,0,0,.3)}
.gp{background:#fff}
body{background:var(--dark)}
.who .flink{color:var(--acc);font-weight:700;text-decoration:underline}
.who .segt{color:var(--mute);font-size:13.5px}
.who .notel{white-space:pre-wrap}
.ownh{font-size:16px;font-weight:900;margin:20px 0 6px}
</style>`,
    body,
  });
}


function notFoundPage(title: string, msg: string): string {
  return uiShell({
    title: `${title}｜不說揪團`,
    active: "",
    body: `<div class="pan flat"><div class="w"><div class="emp"><p class="big">${escapeHtml(title)}</p><p>${escapeHtml(msg)}</p><div class="row"><a class="bt pink" href="/party">回找團</a></div></div></div></div>`,
  });
}

// ── v39：冷啟動假空根治 ──────────────────────────────────────
// v34 起讀取路徑改成「背景 sync、memory 立即回應」，冷啟動（Render
// 喚醒/剛部署）第一次 sync 還沒跑完時 memory 是空的，/stores 直接
// 渲出「0 間／尚無店家資料」、/g 與 /s 甚至假 404（2026-12-31 站主
// 錄影實證）。改法：目錄/詳情頁 handler 先過 gate——在預算內等
// 資料就緒（waitForPartyData，含一次自動重試）；等不到就出載入
// 頁（自動重載續等、多次失敗轉「載入失敗，點此重試」），絕不在
// 資料未到時出空狀態或假 404。預算可用 env 覆寫（測試縮短用）。
const PARTY_READ_WAIT_MS = (() => {
  const n = Number(process.env.PARTY_READ_WAIT_MS);
  return Number.isFinite(n) && n >= 0 ? n : 9000;
})();

function partyDataLoadingPage(): string {
  return uiShell({
    title: "載入中｜不說揪團",
    active: "",
    body: `<div class="pan flat"><div class="w"><div class="emp" id="ldBox"><p class="big">資料載入中…</p><p>正在取得最新資料，馬上就好（伺服器剛喚醒時會久一點）。</p></div><div class="emp" id="ldFail" hidden><p class="big">載入失敗</p><p>資料暫時拿不到，請再試一次。</p><div class="row"><button class="bt pink" id="ldRetry" type="button">點此重試</button></div></div></div></div>
<script>
(function () {
  var K = "partyLoadRetry:" + location.pathname;
  var rec = { n: 0, t: 0 };
  try { rec = JSON.parse(sessionStorage.getItem(K) || "{}") || rec; } catch (e) {}
  if (!rec.t || Date.now() - rec.t > 90000) rec = { n: 0, t: Date.now() };
  var btn = document.getElementById("ldRetry");
  if (btn) btn.addEventListener("click", function () {
    try { sessionStorage.removeItem(K); } catch (e) {}
    location.replace(location.href);
  });
  if (rec.n >= 4) {
    document.getElementById("ldBox").hidden = true;
    document.getElementById("ldFail").hidden = false;
    return;
  }
  try { sessionStorage.setItem(K, JSON.stringify({ n: rec.n + 1, t: Date.now() })); } catch (e) {}
  setTimeout(function () { location.replace(location.href); }, 2500);
})();
</script>`,
  });
}

/** 資料就緒回 true；未就緒時代替 handler 出載入頁並回 false。 */
async function partyDataGate(res: Response): Promise<boolean> {
  const state = await waitForPartyData(PARTY_READ_WAIT_MS);
  if (state === "ready") return true;
  res.type("html").send(partyDataLoadingPage());
  return false;
}

router.get("/g/:code", async (req, res) => {
  if (!(await partyDataGate(res))) return;
  const ev = await getEventByCode(req.params.code);
  if (!ev) {
    res.status(404).type("html").send(notFoundPage("找不到這團", "連結可能打錯，或這團已被移除。"));
    return;
  }
  const [venues, scripts, allEvents, everyEvent] = await Promise.all([
    listVenues().catch(() => [] as PartyVenue[]),
    listScripts().catch(() => [] as PartyScript[]),
    listPublicEvents({}).catch(() => [] as PartyEventWithJoins[]),
    listEvents().catch(() => [] as PartyEventWithJoins[]),
  ]);
  const venue =
    venues.find((v) => v.name === ev.venue && (!ev.city || !v.city || v.city === ev.city)) ?? null;
  const script = scripts.find((s) => s.name === ev.title && s.kind === ev.type) ?? null;
  // v20：「其他缺人的團」照範本——不限同劇本，列未滿且未來的其他團，
  // 排除本團，最多 4 張。
  const others = allEvents.filter((o) => o.code !== ev.code && o.spotsLeft > 0).slice(0, 4);
  // v20：主揪列「開過 N 團」——同主揪名下的團數（含已結束）。
  const hostCount = everyEvent.filter((e) => e.hostName === ev.hostName).length;
  const scriptByName = new Map(scripts.map((s) => [s.name, s]));
  const venuesByName = new Map(venues.map((v) => [v.name, v]));
  res.type("html").send(
    renderEventPage(req, ev, {
      isAdmin: isOwnerRequest(req),
      venue,
      script,
      others,
      scriptByName,
      venuesByName,
      hostCount,
    }),
  );
});

// ── v21：劇本專屬頁照範本 que1go /s 實測全結構對齊 ──────────
// 順序（2026-12-31 瀏覽器逐頁實測）：返回列（‹返回／分享）→封面
// 大圖→H1→類型連結→規格列→互動列（+想玩／✓玩過，LIFF per-user
// 標記）＋評論引導列→簡介→角色（有資料才顯示）→用這本開團（站主
// 限定，既定分歧）→三分頁（揪團N／評論／哪裡玩N，同頁切換）→
// 喜歡這本，也可以看→資料有錯，回報→站尾。
// v20 的標題組法、密室 kind 分流（同名不混團）保留；密室規格列與
// 「主題介紹」段標題維持 v20 寫法（que1go 密室分類為空、無範本）。

/** v21：規格列時長正規化——範本格式「約 N 小時」；來源值雜亂
 * （「-」「0 小時」「030分鐘」）先清掉無效值、補零與約字。 */
function specDurationText(raw: string): string {
  let s = (raw || "").trim();
  if (!s || s === "-") return "";
  s = s.replace(/^約\s*/, "");
  if (/^0+\s*(小時|分鐘|分)?$/.test(s)) return "";
  s = s.replace(/^0+(?=\d)/, "");
  return `約 ${s}`;
}

function fmtCommentDate(ts: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(new Date(ts))
    .replace(/-/g, "/");
}

function renderScriptPage(
  req: Request,
  detail: NonNullable<Awaited<ReturnType<typeof getScriptDetail>>>,
  ctx: { scriptByName: Map<string, PartyScript>; venuesByName: Map<string, PartyVenue> },
): string {
  const base = baseUrl(req);
  const sc = detail.script;
  const pageUrl = `${base}/s/${sc.id}`;
  const liffId = (process.env.PARTY_LIFF_ID ?? "").trim();
  const isOwner = isOwnerRequest(req);
  const kindLabel = sc.kind === "escape" ? "密室主題" : "劇本殺";
  // v20：標題照範本 que1go 詳情頁組法：《龍宴》8 人劇本殺｜簡介、時長、哪裡玩｜缺一角
  //（品牌尾綴換成本站「不說揪團」，與全站其他頁一致）。
  const title = `《${sc.name}》${sc.players > 0 ? `${sc.players} 人` : ""}${sc.kind === "escape" ? "密室逃脫" : "劇本殺"}｜簡介、時長、哪裡玩｜不說揪團`;
  const genres = splitGenres(sc.genres);
  // v21：規格列照範本實測格式。劇本＝「N 人本 X 男 Y 女 約 N 小時」
  //（空白分隔，類型走上方連結列不重複）；密室維持 v20「・」列
  //（人數・類型・時長，無範本可對照）。
  let specText = "";
  if (sc.kind === "escape") {
    const segs: string[] = [];
    if (sc.players > 0) segs.push(`${sc.players} 人`);
    for (const g of genres) segs.push(g);
    if (sc.durationText) segs.push(sc.durationText);
    if (sc.male > 0 || sc.female > 0) segs.push(`${sc.male} 男 ${sc.female} 女`);
    specText = segs.join("・");
  } else {
    const segs: string[] = [];
    if (sc.players > 0) segs.push(`${sc.players} 人本`);
    if (sc.male > 0 || sc.female > 0) segs.push(`${sc.male} 男 ${sc.female} 女`);
    const dur = specDurationText(sc.durationText);
    if (dur) segs.push(dur);
    specText = segs.join(" ");
  }
  const desc = sc.intro
    ? sc.intro.slice(0, 120)
    : `${sc.name}：${specText || "作品資訊"}。看哪裡玩得到、現在缺人的團。`;

  const eventsHtml = detail.openEvents.length
    ? `<ul class="grid" style="grid-template-columns:repeat(auto-fill,minmax(160px,1fr))">${detail.openEvents.map((ev) => eventCardHtml(toCard(ev, ctx.scriptByName, ctx.venuesByName))).join("")}</ul>`
    : `<p style="color:var(--mute)">現在沒有人開這本</p>`;

  const venueRows = detail.venues.length
    ? detail.venues
        .map(
          (v) =>
            `<a class="venrow" href="/store/${v.id}"><span><b>${escapeHtml(v.name)}</b>${v.address ? `<small>${escapeHtml(v.address)}</small>` : v.city ? `<small>${escapeHtml(v.city)}</small>` : ""}</span><span class="chev">›</span></a>`,
        )
        .join("")
    : sc.studio
      ? `<div class="venrow"><span><b>${escapeHtml(sc.studio)}</b>${sc.city ? `<small>${escapeHtml(sc.city)}</small>` : ""}</span></div>`
      : `<p style="color:var(--mute)">尚無店家資料</p>`;
  const venueCount = detail.venues.length || (sc.studio ? 1 : 0);

  const commentsHtml = detail.comments.length
    ? detail.comments
        .map(
          (c) =>
            `<div class="cmt"><p class="cm-h"><b class="cm-n">${escapeHtml(c.displayName)}</b><time>${fmtCommentDate(c.createdAt)}</time></p><p class="cm-t">${escapeHtml(c.text)}</p></div>`,
        )
        .join("")
    : `<p class="cm-empty" style="color:var(--mute)">還沒有人評論</p>`;

  const roles = (sc.roles ?? []).filter((r) => r && r.trim());
  const rolesHtml = roles.length
    ? `<h2>角色</h2><div class="roles">${roles.map((r) => `<span class="role">${escapeHtml(r)}</span>`).join("")}</div>`
    : "";

  // v53：價格參考（逃脫吧主題頁分級，listScripts 已掛 priceInfo）。
  const pi = sc.priceInfo;
  const priceRows: string[] = [];
  if (pi) {
    for (const t of pi.tiers) {
      priceRows.push(`<div class="venrow"><span><b>${t.min === t.max ? `${t.min} 人` : `${t.min}–${t.max} 人`}</b></span><span>每人 ${t.perPerson.toLocaleString("zh-Hant")} 元</span></div>`);
    }
    if (pi.flatPerPerson !== null) {
      priceRows.push(`<div class="venrow"><span><b>每人</b></span><span>${pi.flatPerPerson.toLocaleString("zh-Hant")} 元</span></div>`);
    }
    for (const s of pi.perSession) {
      priceRows.push(`<div class="venrow"><span><b>${escapeHtml(s.label)}</b></span><span>${s.amount.toLocaleString("zh-Hant")} 元／${escapeHtml(s.unit)}</span></div>`);
    }
  }
  const priceHtml = priceRows.length
    ? `<h2>價格參考</h2><div>${priceRows.join("")}</div><p style="color:var(--mute);font-size:12px;margin:6px 0 0">來源：逃脫吧主題頁，實際價格以店家公告為準。</p>`
    : "";

  // v60：逃脫吧評分（工作室頁評分對名，listScripts 已掛 rating）。
  const ratingHtml = sc.rating
    ? `<p class="spec">⭐ ${sc.rating.score.toFixed(1)}<span style="color:var(--mute)">（${sc.rating.reviews.toLocaleString("zh-Hant")} 則評價・逃脫吧）</span></p>`
    : "";

  // v60：工作室區塊（逃脫吧工作室頁：介紹／場館／謝幕主題）。
  const firm = detail.firm;
  let firmHtml = "";
  if (firm) {
    const parts: string[] = [`<h2>工作室｜${escapeHtml(firm.name)}</h2>`];
    if (firm.intro) {
      parts.push(`<p class="intro-t">${escapeHtml(firm.intro)}</p>`);
    }
    if (firm.branches.length) {
      parts.push(
        firm.branches
          .map(
            (b) =>
              `<div class="venrow"><span><b>${escapeHtml(b.name || firm.name)}</b>${b.address ? `<small>${escapeHtml(b.address)}</small>` : ""}${b.phone ? `<small>☎ ${escapeHtml(b.phone)}</small>` : ""}</span></div>`,
          )
          .join(""),
      );
    }
    if (firm.retired.length) {
      parts.push(
        `<p style="color:var(--mute);font-size:13px;margin:8px 0 0">已謝幕：${firm.retired.map((t) => escapeHtml(t)).join("、")}</p>`,
      );
    }
    parts.push(
      `<p style="color:var(--mute);font-size:12px;margin:6px 0 0">工作室資料來源：逃脫吧。</p>`,
    );
    firmHtml = parts.join("");
  }

  const relatedHtml = detail.related.length
    ? `<h2>喜歡這本，也可以看</h2><ul class="sg">${detail.related.map((s) => scriptCardHtml({ id: s.id, name: s.name, cover: s.coverUrl, meta: scriptMeta(s), open: 0, kind: s.kind, played: !!s.played, spotPlayed: !!s.spotPlayed, rating: s.rating?.score })).join("")}</ul>`
    : "";

  const guideHtml = detail.comments.length
    ? `<p class="cguide"><span id="cguideTxt">${detail.comments.length} 則評論</span> <a href="#" id="guideWrite">寫評論</a></p>`
    : `<p class="cguide"><span id="cguideTxt">還沒有人評論</span> <a href="#" id="guideWrite">寫第一則</a></p>`;

  const body = `<div style="background:#fff"><div class="sp-b">
  <div class="sp2top">
    <a class="bk" href="/scripts">‹ 返回</a>
    <button class="shb2" id="shareBtn" type="button">分享</button>
  </div>
  <div class="sp2cov">${sc.coverUrl ? `<a href="${escapeHtml(sc.coverUrl)}" target="_blank" rel="noopener">${coverHtml(sc.coverUrl, sc.name)}</a>` : coverHtml("", sc.name)}</div>
  <h1 class="sp2h1">${escapeHtml(sc.name)}</h1>
  <div class="ty2"><span>${escapeHtml(kindLabel)}</span>${genres.map((g) => `<a href="${sc.kind === "escape" ? "/scripts/密室" : `/scripts/${encodeURIComponent(g)}`}">${escapeHtml(g)}</a>`).join("")}</div>
  ${specText ? `<p class="spec">${escapeHtml(specText)}</p>` : ""}
  ${ratingHtml}
  <div class="marks">
    <button class="mk" id="mkWant" type="button">+ 想玩<span class="n" id="mkWantN">${detail.markCounts.want > 0 ? detail.markCounts.want : ""}</span></button>
    <button class="mk" id="mkPlayed" type="button">✓ 玩過<span class="n" id="mkPlayedN">${detail.markCounts.played > 0 ? detail.markCounts.played : ""}</span></button>
  </div>
  <p class="mkhint" id="mkHint" hidden>標記與評論要在 LINE 裡開啟此頁、登入後才能用。</p>
  ${guideHtml}
  ${sc.intro ? `<h2>${sc.kind === "escape" ? "主題介紹" : "簡介"}</h2><p class="intro-t">${escapeHtml(sc.intro)}</p>` : ""}
  ${rolesHtml}
  ${priceHtml}
  ${firmHtml}
  <p id="ctaHost" ${isOwner ? "" : "hidden"} style="margin:18px 0 4px"><a class="bt pink" style="width:100%" href="/party/host">用這本開團</a></p>
  <div class="ptabs" role="tablist">
    <button class="ptab on" data-tab="ev" role="tab" type="button">揪團<span class="n">${detail.openEvents.length}</span></button>
    <button class="ptab" data-tab="cm" role="tab" type="button">評論<span class="n" id="cmTabN">${detail.comments.length}</span></button>
    <button class="ptab" data-tab="pl" role="tab" type="button">哪裡玩<span class="n">${venueCount}</span></button>
  </div>
  <section class="ppanel" data-panel="ev">
    ${eventsHtml}
  </section>
  <section class="ppanel" data-panel="cm" hidden>
    <div id="cmtList">${commentsHtml}</div>
    <p style="margin:14px 0 4px"><button class="pillbtn" id="cmtOpen" type="button">寫評論</button></p>
    <form id="cmtForm" hidden>
      <textarea id="cmtText" rows="3" maxlength="500" placeholder="寫下你對這本的想法"></textarea>
      <p class="ferr" id="cmtErr"></p>
      <button class="bt pink" type="submit">送出評論</button>
    </form>
  </section>
  <section class="ppanel" data-panel="pl" hidden>
    ${venueRows}
  </section>
  ${relatedHtml}
  <div class="repbox">
    <button class="repbtn" id="repOpen" type="button">資料有錯，回報</button>
    <form id="repForm" hidden>
      <textarea id="repText" rows="3" maxlength="500" placeholder="哪裡有錯？寫給站主看（例：人數不對、店家已歇業）"></textarea>
      <p class="ferr" id="repErr"></p>
      <button class="bt pink" type="submit">送出回報</button>
    </form>
  </div>
</div></div>
<div id="toast" hidden></div>
<script>window.__SP__ = { id: ${JSON.stringify(sc.id)}, liffId: ${JSON.stringify(liffId)} };</script>
${liffId ? '<script src="https://static.line-scdn.net/liff/edge/2/sdk.js"></script>' : ""}
<script>
(function(){
  var cfg = window.__SP__ || {};
  var sid = cfg.id;
  var uid = "", dname = "";
  function $(id){ return document.getElementById(id); }
  function toast(msg){ var t=$("toast"); if(!t) return; t.textContent=msg; t.hidden=false; setTimeout(function(){ t.hidden=true; },2200); }
  var sb=$("shareBtn");
  if(sb) sb.addEventListener("click", function(){
    var url=location.href;
    if(navigator.share){ navigator.share({title:document.title,text:document.title,url:url}).catch(function(){}); }
    else if(navigator.clipboard&&navigator.clipboard.writeText){ navigator.clipboard.writeText(url).then(function(){ toast("已複製連結"); }).catch(function(){}); }
  });
  var tabs=document.querySelectorAll(".ptab"), panels=document.querySelectorAll(".ppanel");
  function showTab(name){
    tabs.forEach(function(b){ b.classList.toggle("on", b.getAttribute("data-tab")===name); });
    panels.forEach(function(p){ p.hidden = p.getAttribute("data-panel")!==name; });
  }
  tabs.forEach(function(b){ b.addEventListener("click", function(){ showTab(b.getAttribute("data-tab")); }); });
  function applyState(d){
    if(!d) return;
    var st=d.state||d;
    if(typeof st.want==="number") $("mkWantN").textContent = st.want>0 ? String(st.want) : "";
    if(typeof st.played==="number") $("mkPlayedN").textContent = st.played>0 ? String(st.played) : "";
    if(st.mine){ $("mkWant").classList.toggle("on", !!st.mine.want); $("mkPlayed").classList.toggle("on", !!st.mine.played); }
    if(d.isOwner){ var c=$("ctaHost"); if(c) c.hidden=false; }
  }
  function loadState(){
    var q = uid ? ("?uid="+encodeURIComponent(uid)) : "";
    fetch("/s/"+sid+"/state"+q).then(function(r){ return r.json(); }).then(applyState).catch(function(){});
  }
  function needLogin(){
    // v39：比照 /g v37——裸 liff.login() 登入完成預設回 Endpoint URL
    // （站根首頁）、本頁路徑被丟掉；帶 redirectUri 回本頁，init 會
    // 接著抓 profile 設定 uid 並 loadState，想玩/玩過/評論再按即可送出。
    if(window.liff && cfg.liffId){ try{ liff.login({ redirectUri: location.href }); return; }catch(e){} }
    var h=$("mkHint"); if(h) h.hidden=false;
    toast("請在 LINE 裡開啟此頁並登入");
  }
  function mark(markName){
    if(!uid){ needLogin(); return; }
    fetch("/s/"+sid+"/marks", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ lineUserId: uid, displayName: dname, mark: markName }) })
      .then(function(r){ return r.json(); })
      .then(function(d){ if(d && d.state) applyState(d); else toast("標記失敗，請再試一次"); })
      .catch(function(){ toast("標記失敗，請再試一次"); });
  }
  $("mkWant").addEventListener("click", function(){ mark("want"); });
  $("mkPlayed").addEventListener("click", function(){ mark("played"); });
  function openComment(e){
    if(e) e.preventDefault();
    showTab("cm");
    var f=$("cmtForm"); if(f) f.hidden=false;
    var t=$("cmtText"); if(t) t.focus();
  }
  var gw=$("guideWrite"); if(gw) gw.addEventListener("click", openComment);
  var co=$("cmtOpen"); if(co) co.addEventListener("click", function(){ var f=$("cmtForm"); if(f){ f.hidden=!f.hidden; if(!f.hidden) $("cmtText").focus(); } });
  function bumpComments(){
    var n=$("cmTabN"); var nv=(parseInt(n.textContent||"0",10)||0)+1; n.textContent=String(nv);
    var g=$("cguideTxt"); if(g) g.textContent = nv+" 則評論";
    var a=$("guideWrite"); if(a) a.textContent="寫評論";
  }
  function appendComment(c){
    var list=$("cmtList"); if(!list) return;
    var em=list.querySelector(".cm-empty"); if(em) em.remove();
    var div=document.createElement("div"); div.className="cmt";
    var h=document.createElement("p"); h.className="cm-h";
    var b=document.createElement("b"); b.className="cm-n"; b.textContent=c.displayName;
    var tm=document.createElement("time"); tm.textContent=c.dateText||"";
    h.appendChild(b); h.appendChild(tm);
    var p=document.createElement("p"); p.className="cm-t"; p.textContent=c.text;
    div.appendChild(h); div.appendChild(p);
    list.appendChild(div);
    bumpComments();
  }
  var cmtForm=$("cmtForm");
  if(cmtForm) cmtForm.addEventListener("submit", function(e){
    e.preventDefault();
    if(!uid){ needLogin(); return; }
    var text=$("cmtText").value.trim();
    var err=$("cmtErr");
    if(!text){ err.textContent="請先寫下評論內容"; return; }
    err.textContent="";
    fetch("/s/"+sid+"/comments", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ lineUserId: uid, displayName: dname, text: text }) })
      .then(function(r){ return r.json().then(function(d){ return { status: r.status, d: d }; }); })
      .then(function(x){
        if(x.status!==200 || !x.d.ok){ err.textContent=(x.d&&x.d.error)||"送出失敗"; return; }
        appendComment(x.d.comment);
        $("cmtText").value="";
        toast("評論已送出");
      }).catch(function(){ err.textContent="送出失敗，請再試一次"; });
  });
  var ro=$("repOpen"); if(ro) ro.addEventListener("click", function(){ var f=$("repForm"); if(f) f.hidden=!f.hidden; });
  var repForm=$("repForm");
  if(repForm) repForm.addEventListener("submit", function(e){
    e.preventDefault();
    var text=$("repText").value.trim();
    var err=$("repErr");
    if(!text){ err.textContent="請先寫下哪裡有錯"; return; }
    err.textContent="";
    fetch("/s/"+sid+"/reports", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ lineUserId: uid, displayName: dname, text: text }) })
      .then(function(r){ return r.json().then(function(d){ return { status: r.status, d: d }; }); })
      .then(function(x){
        if(x.status!==200 || !x.d.ok){ err.textContent=(x.d&&x.d.error)||"送出失敗"; return; }
        repForm.hidden=true;
        $("repText").value="";
        toast("已送出，謝謝你的回報");
      }).catch(function(){ err.textContent="送出失敗，請再試一次"; });
  });
  if(cfg.liffId && window.liff){
    liff.init({ liffId: cfg.liffId }).then(function(){
      if(liff.isLoggedIn()){
        return liff.getProfile().then(function(p){ uid=p.userId||""; dname=p.displayName||""; loadState(); });
      }
      loadState();
    }).catch(function(){ loadState(); });
  } else { loadState(); }
})();
</script>`;

  return uiShell({
    title,
    desc,
    ogImage: sc.coverUrl || `${base}/og/default.png`,
    active: "scripts",
    loggedIn: isOwnerRequest(req),
    extraHead: `<meta property="og:url" content="${escapeHtml(pageUrl)}">
<meta property="og:site_name" content="不說揪團">
<meta name="twitter:card" content="summary_large_image">
<style>#toast{position:fixed;left:50%;bottom:calc(96px + env(safe-area-inset-bottom));transform:translateX(-50%);background:var(--dark);color:#fff;padding:10px 18px;border-radius:99px;font-size:14px;z-index:80;box-shadow:0 8px 24px rgba(0,0,0,.3)}</style>`,
    body,
  });
}

router.get("/s/:id", async (req, res) => {
  if (!(await partyDataGate(res))) return;
  const detail = await getScriptDetail(req.params.id);
  if (!detail) {
    res.status(404).type("html").send(notFoundPage("找不到這本", "連結可能打錯，或這本已被移除。"));
    return;
  }
  const [scripts, venues] = await Promise.all([
    listScripts().catch(() => [] as PartyScript[]),
    listVenues().catch(() => [] as PartyVenue[]),
  ]);
  res.type("html").send(
    renderScriptPage(req, detail, {
      scriptByName: new Map(scripts.map((s) => [s.name, s])),
      venuesByName: new Map(venues.map((v) => [v.name, v])),
    }),
  );
});

/**
 * v21：劇本頁互動狀態（標記計數＋我的標記＋是否站主）。
 * 身分比照 join/ask 的信任模型：LIFF 傳 uid；站主判定 uid ==
 * OWNER_LINE_USER_ID 或 admin session cookie。
 */
router.get("/s/:id/state", async (req, res) => {
  const uid = typeof req.query.uid === "string" ? req.query.uid : "";
  const state = await getScriptMarkState(req.params.id, uid);
  if (!state) {
    res.status(404).json({ error: "script not found" });
    return;
  }
  const ownerId = process.env.OWNER_LINE_USER_ID;
  const isOwner = isOwnerRequest(req) || Boolean(uid && ownerId && uid === ownerId);
  res.json({ state, isOwner });
});

/** v21：想玩／玩過標記 toggle（LIFF 身分）。 */
router.post("/s/:id/marks", async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const parsed = validateScriptMarkInput(body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const state = await toggleScriptMark(req.params.id, parsed.value);
  if (!state) {
    res.status(404).json({ error: "script not found" });
    return;
  }
  res.json({ ok: true, state });
});

/** v21：發表評論（LIFF 身分；公開顯示，只存顯示名與 userId）。 */
router.post("/s/:id/comments", async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const parsed = validateScriptCommentInput(body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const c = await addScriptComment(req.params.id, parsed.value);
  if (!c) {
    res.status(404).json({ error: "script not found" });
    return;
  }
  res.json({ ok: true, comment: { ...c, dateText: fmtCommentDate(c.createdAt) } });
});

/** v21：資料回報（頁尾「資料有錯，回報」）——存 DB＋push 站主，
 * 公開頁不顯示；未登入也可送（uid/顯示名可空）。 */
router.post("/s/:id/reports", async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const parsed = validateScriptReportInput(body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const detail = await getScriptDetail(req.params.id);
  if (!detail) {
    res.status(404).json({ error: "script not found" });
    return;
  }
  const rp = await addScriptReport(req.params.id, parsed.value);
  if (!rp) {
    res.status(404).json({ error: "script not found" });
    return;
  }
  await notifyOwnerOfScriptReport(detail.script, rp);
  res.json({ ok: true, report: rp });
});

// v64：許願（/party 篩選無團時的「許個願」，照 que1go）——訪客留下
// 想玩的主題，站主在管理頁看清單決定開什麼團。免登入可送，身分
// 欄位可空（有 LIFF 身分時前端會帶 displayName）。
router.post("/party/wishes", async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const themeName = typeof body.themeName === "string" ? body.themeName.trim() : "";
  if (!themeName || themeName.length > 60) {
    res.status(400).json({ error: "請填想玩的主題（60 字內）" });
    return;
  }
  const displayName = typeof body.displayName === "string" ? body.displayName.trim().slice(0, 40) : "";
  const w = await addWish({ themeName, displayName });
  res.json({ ok: true, wish: w });
});

// ── v26：分享票券圖（1080×405 靜態 PNG；/g 分享彈窗「存圖片」下載
// 與 LIFF shareTargetPicker 圖片訊息共用；公開欄位、免登入） ──────
router.get("/ticket/:code.png", async (req, res) => {
  const ev = await getEventByCode(req.params.code);
  if (!ev) {
    res.status(404).type("text/plain").send("not found");
    return;
  }
  const [venues, scripts] = await Promise.all([
    listVenues().catch(() => [] as PartyVenue[]),
    listScripts().catch(() => [] as PartyScript[]),
  ]);
  const venue = venues.find((v) => v.name === ev.venue && (!ev.city || !v.city || v.city === ev.city)) ?? null;
  const script = scripts.find((s) => s.name === ev.title && s.kind === ev.type) ?? null;
  const placeText = venue?.orgType === "private" ? `私團・${ev.venue}` : ev.city ? `${ev.city}-${ev.venue}` : ev.venue;
  const taken = ev.joins.filter((j) => j.status === "accepted").length;
  const spotsLeft = Math.max(0, ev.seatsTotal - taken);
  const status = ev.status === "cancelled" ? "已取消" : ev.status === "closed" ? "已截止" : spotsLeft <= 0 ? "已額滿" : "招募中";
  const specSegs: string[] = [];
  const players = script?.players || ev.seatsTotal;
  if (players > 0) specSegs.push(ev.type === "larp" ? `${players} 人本` : `${players} 人`);
  if (script) specSegs.push(...splitGenres(script.genres));
  if (script?.durationText) specSegs.push(script.durationText);
  try {
    const png = await renderTicketPng({
      title: ev.title,
      spec: specSegs.join("・"),
      when: formatEventWhen(ev),
      place: placeText,
      fee: ev.fee > 0 ? `每人 ${ev.fee} 元` : "免費",
      host: ev.hostName || "不說",
      subsidy: subsidyBadgeText(ev.subsidy),
      status,
      statusSub: spotsLeft > 0 ? `還缺 ${spotsLeft} 位` : status === "已額滿" ? "可候補" : "",
      coverUrl: ev.coverUrl || script?.coverUrl || "",
      full: spotsLeft <= 0 && ev.status === "open",
      cancelled: ev.status === "cancelled",
      code: ev.code,
    });
    res.type("image/png").setHeader("Cache-Control", "public, max-age=300").send(png);
  } catch {
    res.status(500).type("text/plain").send("ticket render failed");
  }
});

// ── v2：站台預設海報（首頁 OG 圖用；要在 /og/:code.png 之前註冊，
// 否則 "default" 會被當成 code） ──────────────────────────────────
router.get("/og/default.png", (_req, res) => {
  const png = loadDefaultPng();
  if (!png) {
    res.status(500).json({ error: "og image unavailable" });
    return;
  }
  res
    .type("image/png")
    .setHeader("Cache-Control", "public, max-age=86400")
    .send(png);
});

// ── v16：公開站照範本 que1go 版面重做 ─────────────────────────
// 首頁 /party（hero＋pill 篩選＋精選橫幅＋卡片牆＋翻翻劇本＋SEO 連結段）、
// 城市頁 /groups/:city、目錄 /scripts、類型頁 /scripts/:genre、
// 店家 /stores、/stores/:city、/store/:id、/me 引導頁。
// 雙類別（劇本 larp／密室 escape）全程對等：同流程、同版式。

const CITY_ORDER = ["台北", "新北", "桃園", "台中", "台南", "高雄", "基隆", "新竹", "苗栗", "彰化", "南投", "雲林", "嘉義", "屏東", "宜蘭", "花蓮", "台東", "其他"];
const GENRE_ORDER = ["情感", "推理", "還原", "恐怖", "歡樂", "機制", "陣營", "現代", "古風", "民國", "日式", "歐式", "科幻", "武俠", "諜戰", "本格", "變格", "演繹", "沉浸", "新手"];

function sortCities(cities: string[]): string[] {
  return [...cities].sort((a, b) => {
    const ia = CITY_ORDER.indexOf(a); const ib = CITY_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
}

function splitGenres(genres: string): string[] {
  return genres.split(/[・、,\/／\s]+/).map((g) => g.trim()).filter(Boolean);
}

function sortGenres(genres: string[]): string[] {
  return [...genres].sort((a, b) => {
    const ia = GENRE_ORDER.indexOf(a); const ib = GENRE_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
}

function allGenres(scripts: PartyScript[]): string[] {
  const set = new Set<string>();
  for (const sc of scripts) for (const g of splitGenres(sc.genres)) set.add(g);
  return sortGenres([...set]);
}

/** 團 → 卡片資料（server/client 共用形狀，見 party-ui CardData） */
function toCard(
  ev: PartyEventWithJoins,
  scriptByName: Map<string, PartyScript>,
  venuesByName: Map<string, PartyVenue>,
): CardData {
  const sc = scriptByName.get(ev.title);
  const main =
    ev.type === "escape" ? "密室" : ev.type === "other" ? "其他" : sc ? (splitGenres(sc.genres)[0] ?? "劇本") : "劇本";
  const vn = venuesByName.get(ev.venue);
  return {
    code: ev.code,
    title: ev.title,
    cover: ev.coverUrl || sc?.coverUrl || "",
    main,
    city: ev.city,
    venue: ev.venue,
    priv: vn?.orgType === "private",
    host: ev.hostName,
    hostTag: ev.beginnerOk ? "新手可" : "",
    ts: ev.startsAt,
    // v26：日期/時間待定 → 卡片直接顯示待定文字，不露錨點日期。
    date: ev.dateText || fmtD(ev.startsAt),
    time: ev.timeText || fmtT(ev.startsAt),
    m: ev.needMale,
    f: ev.needFemale,
    a: ev.needAny,
    spots: ev.spotsLeft,
    total: ev.seatsTotal,
    fee: ev.fee,
    subsidy: ev.subsidy ?? "",
    type: ev.type,
    full: ev.status !== "open" || ev.spotsLeft <= 0,
  };
}

function scriptMeta(sc: PartyScript): string {
  const parts: string[] = [];
  if (sc.players > 0) parts.push(`${sc.players} 人`);
  const g = splitGenres(sc.genres);
  if (g.length) parts.push(g.slice(0, 2).join("・"));
  else parts.push(sc.kind === "escape" ? "密室" : "劇本");
  return parts.join("・");
}

function openCountByTitle(events: PartyEventWithJoins[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const ev of events) {
    if (ev.spotsLeft > 0) m.set(ev.title, (m.get(ev.title) ?? 0) + 1);
  }
  return m;
}

function jsonForScript(obj: unknown): string {
  return JSON.stringify(obj).replace(/</g, "\\u003c");
}

function linkSeg(title: string, links: Array<[string, string]>): string {
  if (!links.length) return "";
  return `<div class="linkseg"><h3>${escapeHtml(title)}</h3><div class="ln">${links.map(([href, label]) => `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`).join("")}</div></div>`;
}

/**
 * 揪團公開頁 sitemap（比照 que1go：落地頁與內容頁全收錄）。
 * 只列「有資料」的城市/類型：城市取 events/scripts/venues 三邊聯集
 * （與 /party 落地頁入口的口徑一致）、類型取劇本 genres 實際出現值；
 * /g 只列 open 且未來的團（listPublicEvents 的既有口徑）。
 * URL 一律公開站網域，ddd 側 robots.txt 的 Sitemap 行指向這支。
 */
router.get("/sitemap-party.xml", async (_req, res) => {
  // v39：爬蟲撞上冷啟動時先等資料就緒再產 sitemap，避免空 sitemap 被收錄。
  await waitForPartyData(PARTY_READ_WAIT_MS);
  const [events, scripts, venues] = await Promise.all([
    listPublicEvents({}),
    listScripts(),
    listVenues(),
  ]);
  const o = PUBLIC_SITE_ORIGIN;
  const urls: string[] = [`${o}/party`, `${o}/scripts`, `${o}/stores`];
  const groupCities = sortCities([...new Set([
    ...events.map((e) => e.city),
    ...scripts.map((s) => s.city),
    ...venues.map((v) => v.city),
  ].filter(Boolean))]);
  for (const c of groupCities) urls.push(`${o}/groups/${encodeURIComponent(c)}`);
  const larpScripts = scripts.filter((s) => s.kind !== "escape");
  for (const g of allGenres(larpScripts)) urls.push(`${o}/scripts/${encodeURIComponent(g)}`);
  if (scripts.some((s) => s.kind === "escape")) {
    urls.push(`${o}/scripts/${encodeURIComponent("密室逃脫")}`);
  }
  const storeCities = sortCities([...new Set(venues.map((v) => v.city).filter(Boolean))]);
  for (const c of storeCities) urls.push(`${o}/stores/${encodeURIComponent(c)}`);
  for (const v of venues) urls.push(`${o}/store/${encodeURIComponent(v.id)}`);
  for (const sc of scripts) urls.push(`${o}/s/${encodeURIComponent(sc.id)}`);
  for (const ev of events) urls.push(`${o}/g/${encodeURIComponent(ev.code)}`);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${escapeHtml(u)}</loc></url>`).join("\n")}\n</urlset>`;
  res.type("application/xml").send(xml);
});

router.get("/party", async (req, res) => {
  if (!(await partyDataGate(res))) return;
  const [events, scripts, venues] = await Promise.all([
    listPublicEvents({}),
    listScripts(),
    listVenues(),
  ]);
  const scriptByName = new Map(scripts.map((s) => [s.name, s]));
  const venuesByName = new Map(venues.map((v) => [v.name, v]));
  const cards = events.map((ev) => toCard(ev, scriptByName, venuesByName));
  const openByTitle = openCountByTitle(events);

  // 精選橫幅（範本順序：剛剛補滿→剛開的團→新手可以玩；排行榜無資料不做）
  const byCreated = [...events].sort((a, b) => b.createdAt - a.createdAt);
  const slideDefs: Array<{ ev: PartyEventWithJoins; tag: string; pk?: boolean }> = [];
  const fullEv = byCreated.find((e) => e.spotsLeft <= 0);
  if (fullEv) slideDefs.push({ ev: fullEv, tag: "剛剛補滿" });
  const newEv = byCreated.find((e) => e.spotsLeft > 0);
  if (newEv && newEv !== fullEv) slideDefs.push({ ev: newEv, tag: "＋ 剛開的團", pk: true });
  const nbEv = byCreated.find((e) => e.beginnerOk && e.spotsLeft > 0 && e !== newEv);
  if (nbEv) slideDefs.push({ ev: nbEv, tag: "新手可以玩" });
  const slidesHtml = slideDefs
    .map(({ ev, tag, pk }) => {
      const d = toCard(ev, scriptByName, venuesByName);
      const small = `${d.date}・${d.city || d.venue}・${needText(d)}`;
      return `<a class="bn" href="/g/${d.code}">${coverHtml(d.cover, d.title)}<span class="tx"><span class="tg${pk ? " pk" : ""}">${escapeHtml(tag)}</span><b${d.title.length > 11 ? ' class="sm"' : ""}>${escapeHtml(d.title)}</b><small>${escapeHtml(small)}</small></span></a>`;
    })
    .join("");
  const bannerHtml = slideDefs.length
    ? `<div class="bnr" id="bnr">${slidesHtml}</div>${slideDefs.length > 1 ? `<div class="bnd" id="bnd">${slideDefs.map((_, i) => `<i${i === 0 ? ' class="on"' : ""}></i>`).join("")}</div>` : ""}`
    : "";

  // 翻翻劇本／熱門密室：雙類別分列（站主規矩：劇本殺與密室不混排），
  // 各自每日輪替（有封面的優先），帶缺人徽章
  // v38：玩過的（逃脫吧∪劇點∪站主個人標記）不進首頁精選列（站主指示：
  // 玩過的不要 PO 到頁面）。
  const homePlayedIds = playedScriptIds(scripts);
  const larpScripts = scripts.filter((s) => s.kind !== "escape" && !homePlayedIds.has(s.id));
  const escapeScripts = scripts.filter((s) => s.kind === "escape" && !homePlayedIds.has(s.id));
  const dayIdx = Math.floor(Date.now() / 86400000);
  const dailyPicks = (all: PartyScript[]): PartyScript[] => {
    const withCover = all.filter((s) => s.coverUrl);
    const pool = withCover.length >= 12 ? withCover : all;
    const out: PartyScript[] = [];
    if (pool.length) {
      const start = (dayIdx * 12) % pool.length;
      for (let i = 0; i < Math.min(12, pool.length); i++) out.push(pool[(start + i) % pool.length]);
    }
    return out;
  };
  const picks = dailyPicks(larpScripts);
  const escapePicks = dailyPicks(escapeScripts);

  // 篩選資料：劇本 picker（有開團的排前面、帶 kind 供分組）、場地（城市→店名）、私團名單
  const pickerScripts = [...scripts]
    .sort((a, b) => (openByTitle.get(b.name) ?? 0) - (openByTitle.get(a.name) ?? 0))
    .map((s) => ({ n: s.name, c: s.coverUrl, k: s.kind, o: openByTitle.get(s.name) ?? 0 }));
  const vnMap: Record<string, string[]> = {};
  const privNames: string[] = [];
  for (const v of venues) {
    if (v.orgType === "private") { privNames.push(v.name); continue; }
    if (!v.city) continue;
    (vnMap[v.city] = vnMap[v.city] || []).push(v.name);
  }

  const groupCities = sortCities([...new Set([
    ...events.map((e) => e.city),
    ...scripts.map((s) => s.city),
    ...venues.map((v) => v.city),
  ].filter(Boolean))]);
  const genres = allGenres(larpScripts);
  const storeCities = sortCities([...new Set(venues.map((v) => v.city).filter(Boolean))]);

  const pill = (id: string, label: string, chev = true) =>
    `<button class="fp" id="${id}" type="button" aria-pressed="false"><span class="lb">${label}</span>${chev ? FILTER_ICONS.chevD : ""}</button>`;
  // 地點 pill 照範本：預設選定城市（台北優先），粉紅高亮由 HOME_JS 的 .on 同步
  const defaultCity = vnMap["台北"] ? "台北" : (Object.keys(vnMap)[0] ?? "");

  const body = `${heroHtml("這個劇本，還缺你一角", `<span id="cnt"><b>${cards.length}</b> 團缺人</span>`)}
<div class="pan"><div class="w">
  <div class="flt" role="group" aria-label="篩選">
    ${pill("fp-place", defaultCity || "地點")}
    ${pill("fp-date", "日期")}
    ${pill("fp-script", "劇本")}
    ${pill("fp-type", "類型")}
    ${pill("fp-sex", "男女")}
    ${pill("fp-sub", "主揪補貼", false)}
  </div>
  ${bannerHtml}
  <div class="sh"><h2>現在缺人的團</h2></div>
  <ul class="grid" id="gl">${cards.map(eventCardHtml).join("")}</ul>
  <div class="emp" id="emp" ${cards.length ? "hidden" : ""}>${cards.length ? "" : `<p class="big">目前沒有招募中的團</p><p>還沒有人開團，成為第一個主揪吧！</p><div class="row"><a class="bt pink" href="/party/host">主揪開團</a></div>`}</div>
  ${picks.length ? `<div class="sh"><h2>翻翻劇本</h2><a href="/scripts">看全部 ${larpScripts.length} 本 ›</a></div><ul class="sg">${picks.map((sc) => scriptCardHtml({ id: sc.id, name: sc.name, cover: sc.coverUrl, meta: scriptMeta(sc), open: openByTitle.get(sc.name) ?? 0, kind: sc.kind, played: !!sc.played, spotPlayed: !!sc.spotPlayed, rating: sc.rating?.score })).join("")}</ul>` : ""}
  ${escapePicks.length ? `<div class="sh"><h2>熱門密室</h2><a href="/scripts?k=escape">看全部 ${escapeScripts.length} 款 ›</a></div><ul class="sg">${escapePicks.map((sc) => scriptCardHtml({ id: sc.id, name: sc.name, cover: sc.coverUrl, meta: scriptMeta(sc), open: openByTitle.get(sc.name) ?? 0, kind: sc.kind, played: !!sc.played, spotPlayed: !!sc.spotPlayed, rating: sc.rating?.score })).join("")}</ul>` : ""}
  ${(() => { const wt = escapeScripts.filter((s) => s.coverUrl && s.rating && !(openByTitle.get(s.name) ?? 0)).sort((a, b) => (b.rating?.score ?? 0) - (a.rating?.score ?? 0)).slice(0, 6); return wt.length ? `<div class="sh"><h2>想找人一起玩的主題</h2><a href="/scripts?k=escape">看全部 ›</a></div><ul class="sg">${wt.map((sc) => scriptCardHtml({ id: sc.id, name: sc.name, cover: sc.coverUrl, meta: scriptMeta(sc), open: 0, kind: sc.kind, played: !!sc.played, spotPlayed: !!sc.spotPlayed, rating: sc.rating?.score })).join("")}</ul>` : ""; })()}
  ${linkSeg("各縣市揪團", groupCities.map((c) => [`/groups/${encodeURIComponent(c)}`, `${c}揪團`] as [string, string]))}
  ${linkSeg("劇本類型", genres.map((g) => [`/scripts/${encodeURIComponent(g)}`, `${g}劇本殺`] as [string, string]))}
  ${linkSeg("各縣市店家", storeCities.map((c) => [`/stores/${encodeURIComponent(c)}`, `${c}店家`] as [string, string]))}
</div></div>
<div class="shx" id="shx" hidden><div class="shb" role="dialog" aria-modal="true"><div class="grab"></div><div class="shh"><b id="sht"></b><button class="shc" id="shc" type="button" aria-label="關閉">✕</button></div><div id="shbd"></div><div class="shf" id="shf"></div></div></div>
<script>window.__EV=${jsonForScript(cards)};window.__SC=${jsonForScript(pickerScripts)};window.__VN=${jsonForScript(vnMap)};window.__PRIV=${jsonForScript(privNames)};window.__DC=${jsonForScript(defaultCity)};</script>
<script>${HOME_JS}</script>`;

  res.type("html").send(
    uiShell({
      title: "不說揪團｜台灣劇本殺揪團、密室揪團",
      desc: "看現在哪些劇本殺和密室還缺人，挑一團就能加入。",
      ogImage: `${baseUrl(req)}/og/default.png`,
      active: "home",
      loggedIn: isOwnerRequest(req),
      body,
    }),
  );
});

router.get("/groups/:city", async (req, res) => {
  if (!(await partyDataGate(res))) return;
  const city = req.params.city;
  const [events, venues, scripts] = await Promise.all([
    listPublicEvents({ city }),
    listVenues(),
    listScripts(),
  ]);
  const scriptByName = new Map(scripts.map((s) => [s.name, s]));
  const venuesByName = new Map(venues.map((v) => [v.name, v]));
  const openByTitle = openCountByTitle(await listPublicEvents({}).catch(() => [] as PartyEventWithJoins[]));
  const cityVenuesAll = venues.filter((v) => v.city === city);
  const groupCities = sortCities([...new Set([
    ...scripts.map((s) => s.city),
    ...venues.map((v) => v.city),
  ].filter(Boolean))]);
  const storeCardFor = (v: PartyVenue) => {
    const atStore = scripts.filter((s) => s.studio === v.name);
    const open = events.filter((e) => e.venue === v.name && e.spotsLeft > 0).length;
    return storeCardHtml({
      id: v.id,
      name: v.name,
      city: v.orgType === "private" ? `${v.city}・私團` : v.city,
      count: atStore.length,
      open,
      cover: atStore.find((s) => s.coverUrl)?.coverUrl ?? "",
      addr: v.address,
    });
  };
  const body = `${heroHtml(`${city}劇本・密室揪團`, `<b>${events.length}</b> 團缺人`)}
<div class="pan"><div class="w">
  <div class="citychips">${groupCities.map((c) => `<a href="/groups/${encodeURIComponent(c)}"${c === city ? ' aria-current="page"' : ""}>${escapeHtml(c)}</a>`).join("")}</div>
  ${events.length ? `<ul class="grid">${events.map((ev) => eventCardHtml(toCard(ev, scriptByName, venuesByName))).join("")}</ul>` : `<div class="emp"><p class="big">這個縣市目前沒有招募中的團</p><p>成為第一個主揪，或去別的縣市看看。</p><div class="row"><a class="bt pink" href="/party/host">我要開團</a><a class="bt line" href="/party">看全部縣市</a></div></div>`}
  <div class="sh"><h2>${escapeHtml(city)}店家</h2><a href="/stores/${encodeURIComponent(city)}">看全部 ›</a></div>
  ${cityVenuesAll.length ? `<ul class="stgrid">${cityVenuesAll.map(storeCardFor).join("")}</ul>` : `<p style="color:var(--mute)">尚無店家資料</p>`}
</div></div>`;
  res.type("html").send(
    uiShell({
      title: `${city}劇本殺揪團、密室揪團｜不說揪團`,
      desc: `${city}現在缺人的劇本殺、密室團與店家一覽。`,
      ogImage: `${baseUrl(req)}/og/default.png`,
      active: "home",
      loggedIn: isOwnerRequest(req),
      extraHead: seoListHead(
        `/groups/${encodeURIComponent(city)}`,
        events.map((ev) => ({ name: ev.title, path: `/g/${ev.code}` })),
      ),
      body,
    }),
  );
});

router.get("/scripts", async (req, res) => {
  if (!(await partyDataGate(res))) return;
  const [scripts, events] = await Promise.all([listScripts(), listPublicEvents({})]);
  const openByTitle = openCountByTitle(events);
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const k = req.query.k === "escape" ? "escape" : req.query.k === "larp" ? "larp" : "";
  // v38：站主指示（2026-12-31）——玩過的（逃脫吧∪劇點∪站主個人標記）
  // 預設就不要渲進目錄頁（頁面要簡單），舊「只看玩過／只看未玩過」
  // 下拉（v19／v25）就此移除；玩過的去 /played 獨立清單看。
  const playedIds = playedScriptIds(scripts);
  const visible = scripts.filter((s) => !playedIds.has(s.id));
  const playedCount = scripts.length - visible.length;
  const playedNote = playedCount
    ? `<p style="color:var(--mute);margin:22px 0 4px">玩過的 ${playedCount} 本已自動隱藏，<a href="/played" style="color:var(--acc);font-weight:700">看玩過清單 ›</a></p>`
    : "";
  const kindChips = `<div class="citychips">
    <a href="/scripts"${!k && !q ? ' aria-current="page"' : ""}>全部</a>
    <a href="/scripts?k=larp"${k === "larp" ? ' aria-current="page"' : ""}>劇本殺</a>
    <a href="/scripts?k=escape"${k === "escape" ? ' aria-current="page"' : ""}>密室逃脫</a>
  </div>
  <form class="insrch" action="/scripts" method="get" role="search"><input type="search" name="q" placeholder="搜尋劇本名" aria-label="搜尋劇本名" value="${escapeHtml(q)}">${k ? `<input type="hidden" name="k" value="${k}">` : ""}</form>`;
  const toSc = (sc: PartyScript) => ({
    id: sc.id, name: sc.name, cover: sc.coverUrl, meta: scriptMeta(sc),
    open: openByTitle.get(sc.name) ?? 0, kind: sc.kind, played: !!sc.played, spotPlayed: !!sc.spotPlayed,
    rating: sc.rating?.score,
  });
  // v61：g = 類型篩選（密室類型磚連入用；只在該 kind 內以 genres
  // token 對照），與 q/k 可疊加。
  const g = typeof req.query.g === "string" ? req.query.g.trim() : "";
  let sections = "";
  if (q || k) {
    let list = visible.filter((s) => (!k || s.kind === k) && (!q || s.name.includes(q)) && (!g || s.genres.includes(g)));
    list = [...list].sort((a, b) => (b.coverUrl ? 1 : 0) - (a.coverUrl ? 1 : 0) || (openByTitle.get(b.name) ?? 0) - (openByTitle.get(a.name) ?? 0));
    const shown = list.slice(0, 120);
    sections = `<div class="sh"><h2>${q ? `搜尋「${escapeHtml(q)}」` : g ? `${k === "escape" ? "密室" : "劇本"}・${escapeHtml(g)}` : k === "escape" ? "密室逃脫" : "劇本殺"}</h2></div>
    <p style="color:var(--mute);margin:0 0 6px">共 ${list.length} 款${list.length > shown.length ? `，先顯示 ${shown.length} 款（用搜尋縮小範圍）` : ""}</p>
    ${shown.length ? `<ul class="sg" style="grid-template-columns:repeat(auto-fill,minmax(120px,1fr))">${shown.map((sc) => scriptCardHtml(toSc(sc))).join("")}</ul>` : `<div class="emp"><p class="big">找不到符合的作品</p><p>換個關鍵字，或看看全部目錄。</p><div class="row"><a class="bt line" href="/scripts">看全部</a></div></div>`}`;
  } else {
    // 預設落地：劇本殺在前（類型磚/精選列只算 larp）、密室獨立磚與精選列，
    // 不把密室作品混進掛著劇本類型的磚與列（站主規矩：兩類不混排）。
    const larpScripts = visible.filter((s) => s.kind !== "escape");
    const escapeScripts = visible.filter((s) => s.kind === "escape");
    const genres = allGenres(larpScripts);
    const brick = (href: string, label: string, count: number, cover: string, unit = "本") =>
      `<li class="brk"><a href="${escapeHtml(href)}">${coverHtml(cover, label)}<b>${escapeHtml(label)}</b><span class="n">${count} ${unit}</span></a></li>`;
    const bricks =
      genres.map((g) => {
        const ofG = larpScripts.filter((s) => splitGenres(s.genres).includes(g));
        return brick(`/scripts/${encodeURIComponent(g)}`, g, ofG.length, ofG.find((s) => s.coverUrl)?.coverUrl ?? "");
      }).join("") +
      brick("/scripts/密室", "密室逃脫", escapeScripts.length, escapeScripts.find((s) => s.coverUrl)?.coverUrl ?? "", "款");
    const topGenres = [...genres]
      .sort((a, b) => larpScripts.filter((s) => splitGenres(s.genres).includes(b)).length - larpScripts.filter((s) => splitGenres(s.genres).includes(a)).length)
      .slice(0, 4);
    const rowFor = (title: string, list: PartyScript[], moreHref: string) =>
      list.length
        ? `<div class="sh"><h2>${escapeHtml(title)}</h2><a href="${escapeHtml(moreHref)}">看全部 ›</a></div><ul class="sg">${[...list].sort((a, b) => (openByTitle.get(b.name) ?? 0) - (openByTitle.get(a.name) ?? 0)).slice(0, 6).map((sc) => scriptCardHtml(toSc(sc))).join("")}</ul>`
        : "";
    // v61：密室精選合集＋類型磚（照 que1go 密室目錄頁 2027-01-01
    // 錄影：合集列＋類型計數磚＋卡片評分）。資料吃逃脫吧
    // genres／價格／評分；合集列照評分排序（rowForC 不重排）。
    const rowForC = (title: string, list: PartyScript[], moreHref: string) =>
      list.length
        ? `<div class="sh"><h2>${escapeHtml(title)}</h2><a href="${escapeHtml(moreHref)}">看全部 ›</a></div><ul class="sg">${list.slice(0, 6).map((sc) => scriptCardHtml(toSc(sc))).join("")}</ul>`
        : "";
    const escWithCover = escapeScripts.filter((s) => s.coverUrl);
    const byRating = (a: PartyScript, b: PartyScript) => (b.rating?.score ?? 0) - (a.rating?.score ?? 0) || (openByTitle.get(b.name) ?? 0) - (openByTitle.get(a.name) ?? 0);
    // 逃脫吧 genres 是複合詞（如「恐怖驚悚」），對照一律用子字串。
    const hasG = (s: PartyScript, ...kws: string[]) => kws.some((kw) => s.genres.includes(kw));
    const minPrice = (s: PartyScript) => {
      if (!s.priceInfo) return Infinity;
      const vals = [...s.priceInfo.tiers.map((t) => t.perPerson), ...(s.priceInfo.flatPerPerson !== null ? [s.priceInfo.flatPerPerson] : [])];
      return vals.length ? Math.min(...vals) : Infinity;
    };
    const collections =
      rowForC("全台最恐怖", escWithCover.filter((s) => hasG(s, "驚悚", "恐怖", "微恐")).sort(byRating), "/scripts?k=escape&g=" + encodeURIComponent("驚悚"))
      + rowForC("怕鬼也能玩", escWithCover.filter((s) => hasG(s, "歡樂", "溫馨")).sort(byRating), "/scripts?k=escape&g=" + encodeURIComponent("歡樂"))
      + rowForC("600 元以下", escWithCover.filter((s) => minPrice(s) <= 600).sort(byRating), "/scripts?k=escape")
      + rowForC("懸疑推理", escWithCover.filter((s) => hasG(s, "懸疑", "推理")).sort(byRating), "/scripts?k=escape&g=" + encodeURIComponent("懸疑"))
      + rowForC("兩個人就能玩", escWithCover.filter((s) => s.priceInfo && s.priceInfo.tiers.some((t) => t.min <= 2)).sort(byRating), "/scripts?k=escape");
    // 類型磚照 que1go 的單字類型（驚悚／懸疑／冒險…）以子字串計數。
    const escGenreWords = ["驚悚", "恐怖", "懸疑", "推理", "冒險", "奇幻", "歡樂", "溫馨", "民俗", "劇情", "解謎", "新手入門"];
    const escBricks = escGenreWords
      .map((w) => ({ w, n: escapeScripts.filter((s) => s.genres.includes(w)).length }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)
      .slice(0, 8)
      .map(({ w, n }) => brick(`/scripts?k=escape&g=${encodeURIComponent(w)}`, w, n, escapeScripts.find((s) => s.genres.includes(w) && s.coverUrl)?.coverUrl ?? "", "款")).join("");
    const escSection = (escBricks ? `<div class="sh"><h2>密室想玩哪一種？</h2></div><ul class="sgb">${escBricks}</ul>` : "") + collections;
    const allLarp = [...larpScripts].sort((a, b) => (openByTitle.get(b.name) ?? 0) - (openByTitle.get(a.name) ?? 0) || a.name.localeCompare(b.name, "zh-Hant"));
    const allGrid = allLarp.map((sc, i) => {
      const card = scriptCardHtml(toSc(sc));
      return i >= 60 ? card.replace('<li class="sgi"', '<li class="sgi x60" hidden') : card;
    }).join("");
    sections = `<div class="sh"><h2>想玩哪一種？</h2></div><ul class="sgb">${bricks}</ul>`
      + topGenres.map((g) => rowFor(`${g}精選`, larpScripts.filter((s) => splitGenres(s.genres).includes(g) && s.coverUrl), `/scripts/${encodeURIComponent(g)}`)).join("")
      + rowFor("密室逃脫精選", escapeScripts.filter((s) => s.coverUrl), "/scripts?k=escape")
      + escSection
      + `<div class="sh"><h2>全部劇本</h2><a href="/scripts?k=escape">全部密室 ›</a></div><ul class="sg" id="allGrid">${allGrid}</ul>`
      + (allLarp.length > 60 ? `<p style="text-align:center;margin:16px 0 4px"><button class="bt line" id="moreBtn" type="button">再看 60 本</button></p><script>(function(){var b=document.getElementById("moreBtn");b.addEventListener("click",function(){var hs=document.querySelectorAll("#allGrid .x60[hidden]");for(var i=0;i<Math.min(60,hs.length);i++)hs[i].hidden=false;if(document.querySelectorAll("#allGrid .x60[hidden]").length===0)b.style.display="none";});})();</script>` : "");
  }
  const larpTotal = visible.filter((s) => s.kind !== "escape").length;
  const body = `${heroHtml("劇本・密室目錄", `<b>${larpTotal}</b> 本劇本殺・<b>${visible.length - larpTotal}</b> 款密室`)}
<div class="pan"><div class="w">
  ${kindChips}
  ${sections}
  ${playedNote}
</div></div>`;
  res.type("html").send(
    uiShell({
      title: "劇本・密室目錄｜不說揪團",
      desc: "全台劇本殺與密室逃脫目錄：封面、介紹、人數、時長，哪裡玩得到。",
      ogImage: `${baseUrl(req)}/og/default.png`,
      active: "scripts",
      loggedIn: isOwnerRequest(req),
      body,
    }),
  );
});

router.get("/scripts/:genre", async (req, res) => {
  if (!(await partyDataGate(res))) return;
  const genre = req.params.genre;
  const [scripts, events] = await Promise.all([listScripts(), listPublicEvents({})]);
  const openByTitle = openCountByTitle(events);
  const isEscape = genre === "密室" || genre === "密室逃脫";
  // v38：同 /scripts——玩過的預設排除（server 端），不再有玩過篩選下拉。
  const playedIds = playedScriptIds(scripts);
  const matched = scripts.filter((sc) => !playedIds.has(sc.id) && (isEscape ? sc.kind === "escape" : sc.kind !== "escape" && splitGenres(sc.genres).includes(genre)));
  const sorted = [...matched].sort((a, b) => (b.coverUrl ? 1 : 0) - (a.coverUrl ? 1 : 0) || (openByTitle.get(b.name) ?? 0) - (openByTitle.get(a.name) ?? 0));
  const shown = sorted.slice(0, 180);
  const genres = allGenres(scripts);
  const body = `${heroHtml(isEscape ? "密室逃脫" : `${genre}劇本殺`, `<b>${matched.length}</b> 款`)}
<div class="pan"><div class="w">
  <div class="citychips"><a href="/scripts/密室"${isEscape ? ' aria-current="page"' : ""}>密室逃脫</a>${genres.map((g) => `<a href="/scripts/${encodeURIComponent(g)}"${g === genre ? ' aria-current="page"' : ""}>${escapeHtml(g)}</a>`).join("")}</div>
  ${shown.length ? `<ul class="sg" style="grid-template-columns:repeat(auto-fill,minmax(120px,1fr))">${shown.map((sc) => scriptCardHtml({ id: sc.id, name: sc.name, cover: sc.coverUrl, meta: scriptMeta(sc), open: openByTitle.get(sc.name) ?? 0, kind: sc.kind, played: !!sc.played, spotPlayed: !!sc.spotPlayed, rating: sc.rating?.score })).join("")}</ul>${matched.length > shown.length ? `<p style="color:var(--mute)">共 ${matched.length} 款，先顯示 ${shown.length} 款；用上方搜尋找特定的本。</p>` : ""}` : `<div class="emp"><p class="big">尚無此類型的作品</p><div class="row"><a class="bt line" href="/scripts">回目錄</a></div></div>`}
  <p style="color:var(--mute);margin:22px 0 4px">玩過的作品已自動隱藏，<a href="/played" style="color:var(--acc);font-weight:700">看玩過清單 ›</a></p>
</div></div>`;
  res.type("html").send(
    uiShell({
      title: `${isEscape ? "密室逃脫" : `${genre}劇本殺`}有哪些｜人數、時長、哪裡玩｜不說揪團`,
      desc: `${isEscape ? "密室逃脫" : `${genre}劇本殺`}清單：封面、介紹、人數、時長、哪裡玩得到。`,
      ogImage: `${baseUrl(req)}/og/default.png`,
      active: "scripts",
      loggedIn: isOwnerRequest(req),
      extraHead: seoListHead(
        `/scripts/${encodeURIComponent(genre)}`,
        shown.map((sc) => ({ name: sc.name, path: `/s/${sc.id}` })),
      ),
      body,
    }),
  );
});

/**
 * v38：玩過清單（獨立簡單頁）——站主在逃脫吧／劇點玩過、或自己標記
 * 玩過的作品都收在這裡；主目錄與開團選本器預設不渲這些（站主指示：
 * 頁面要簡單、玩過的不要混在主目錄）。
 */
router.get("/played", async (req, res) => {
  const [scripts, events] = await Promise.all([listScripts(), listPublicEvents({})]);
  const openByTitle = openCountByTitle(events);
  const playedIds = playedScriptIds(scripts);
  const list = scripts.filter((s) => playedIds.has(s.id));
  const group = (title: string, items: PartyScript[]) =>
    items.length
      ? `<div class="sh"><h2>${escapeHtml(title)}</h2></div><ul class="sg" style="grid-template-columns:repeat(auto-fill,minmax(120px,1fr))">${items.map((sc) => scriptCardHtml({ id: sc.id, name: sc.name, cover: sc.coverUrl, meta: scriptMeta(sc), open: openByTitle.get(sc.name) ?? 0, kind: sc.kind, played: !!sc.played, spotPlayed: !!sc.spotPlayed, rating: sc.rating?.score })).join("")}</ul>`
      : "";
  const body = `${heroHtml("玩過的作品", `<b>${list.length}</b> 本`)}
<div class="pan"><div class="w">
  <p style="color:var(--mute);margin:0 0 6px">這些是你在逃脫吧／劇點玩過、或自己標記玩過的作品，已自動從目錄與開團選單隱藏。</p>
  ${list.length ? group("劇本殺", list.filter((s) => s.kind !== "escape")) + group("密室逃脫", list.filter((s) => s.kind === "escape")) : `<div class="emp"><p class="big">還沒有玩過的紀錄</p><div class="row"><a class="bt line" href="/scripts">回目錄</a></div></div>`}
</div></div>`;
  res.type("html").send(
    uiShell({
      title: "玩過的作品｜不說揪團",
      desc: "站主玩過的劇本殺與密室清單（已從主目錄隱藏）。",
      ogImage: `${baseUrl(req)}/og/default.png`,
      active: "scripts",
      loggedIn: isOwnerRequest(req),
      body,
    }),
  );
});

router.get("/stores", async (req, res) => {
  if (!(await partyDataGate(res))) return;
  const [venues, scripts, events] = await Promise.all([listVenues(), listScripts(), listPublicEvents({})]);
  const cities = sortCities([...new Set(venues.map((v) => v.city).filter(Boolean))]);
  const cardFor = (v: PartyVenue) => {
    const atStore = scripts.filter((s) => s.studio === v.name);
    const open = events.filter((e) => e.venue === v.name && e.spotsLeft > 0).length;
    return storeCardHtml({ id: v.id, name: v.name, city: v.orgType === "private" ? `${v.city}・私團` : v.city, count: atStore.length, open, cover: atStore.find((s) => s.coverUrl)?.coverUrl ?? "", addr: v.address });
  };
  const sections = cities.map((c) => {
    const ofCity = venues.filter((v) => v.city === c);
    return `<div class="sh"><h2>${escapeHtml(c)}</h2><a href="/stores/${encodeURIComponent(c)}">看全部 ${ofCity.length} 間 ›</a></div><ul class="stgrid">${ofCity.slice(0, 6).map(cardFor).join("")}</ul>`;
  }).join("");
  const body = `${heroHtml("全台店家", `<b>${venues.length}</b> 間`)}
<div class="pan"><div class="w">
  <div class="citychips"><a href="/stores" aria-current="page">全台</a>${cities.map((c) => `<a href="/stores/${encodeURIComponent(c)}">${escapeHtml(c)}</a>`).join("")}</div>
  ${sections || `<div class="emp"><p class="big">尚無店家資料</p></div>`}
</div></div>`;
  res.type("html").send(
    uiShell({
      title: "全台劇本殺・密室店家｜不說揪團",
      desc: "全台劇本殺店家與密室工作室：地址、作品、目前揪團。",
      ogImage: `${baseUrl(req)}/og/default.png`,
      active: "stores",
      loggedIn: isOwnerRequest(req),
      body,
    }),
  );
});

router.get("/stores/:city", async (req, res) => {
  if (!(await partyDataGate(res))) return;
  const city = req.params.city;
  const [venues, scripts, events] = await Promise.all([listVenues(), listScripts(), listPublicEvents({})]);
  const cities = sortCities([...new Set(venues.map((v) => v.city).filter(Boolean))]);
  const cityVenues = venues.filter((v) => v.city === city);
  const cardFor = (v: PartyVenue) => {
    const atStore = scripts.filter((s) => s.studio === v.name);
    const open = events.filter((e) => e.venue === v.name && e.spotsLeft > 0).length;
    return storeCardHtml({ id: v.id, name: v.name, city: v.orgType === "private" ? `${v.city}・私團` : v.city, count: atStore.length, open, cover: atStore.find((s) => s.coverUrl)?.coverUrl ?? "", addr: v.address });
  };
  // 劇本殺與密室分開列（站主規矩：兩類不混排）；kind=both 的店家兩段都列。
  const kindSection = (label: string, vs: PartyVenue[]) =>
    vs.length
      ? `<div class="sh"><h2>${label}</h2></div><ul class="stgrid">${vs.map(cardFor).join("")}</ul>`
      : "";
  const storeSections =
    kindSection("劇本殺店家", cityVenues.filter((v) => v.kind !== "escape")) +
    kindSection("密室工作室", cityVenues.filter((v) => v.kind !== "larp"));
  const body = `${heroHtml(`${city}劇本・密室店家`, `<b>${cityVenues.length}</b> 間`)}
<div class="pan"><div class="w">
  <div class="citychips"><a href="/stores">全台</a>${cities.map((c) => `<a href="/stores/${encodeURIComponent(c)}"${c === city ? ' aria-current="page"' : ""}>${escapeHtml(c)}</a>`).join("")}</div>
  ${cityVenues.length ? storeSections : `<div class="emp"><p class="big">這個縣市尚無店家資料</p></div>`}
  <p style="margin-top:22px"><a href="/groups/${encodeURIComponent(city)}" style="color:var(--acc);font-weight:700">${escapeHtml(city)}劇本・密室揪團 ›</a></p>
</div></div>`;
  res.type("html").send(
    uiShell({
      title: `${city}劇本・密室店家 ${cityVenues.length} 間｜地址、作品、揪團｜不說揪團`,
      desc: `${city}劇本殺與密室店家清單：地址、作品、目前揪團。`,
      ogImage: `${baseUrl(req)}/og/default.png`,
      active: "stores",
      loggedIn: isOwnerRequest(req),
      extraHead: seoListHead(
        `/stores/${encodeURIComponent(city)}`,
        cityVenues.map((v) => ({ name: v.name, path: `/store/${v.id}` })),
      ),
      body,
    }),
  );
});

router.get("/store/:id", async (req, res) => {
  if (!(await partyDataGate(res))) return;
  const venues = await listVenues();
  const venue = venues.find((v) => v.id === req.params.id);
  if (!venue) {
    res.status(404).type("html").send(notFoundPage("找不到這間店", "連結可能打錯，或這間店已被移除。"));
    return;
  }
  const [events, scripts] = await Promise.all([listPublicEvents({}), listScripts()]);
  const scriptByName = new Map(scripts.map((s) => [s.name, s]));
  const venuesByName = new Map(venues.map((v) => [v.name, v]));
  const storeEvents = events.filter((e) => e.venue === venue.name);
  const storeScripts = scripts.filter((sc) => sc.studio === venue.name);
  // v38：店家作品列表同目錄口徑——玩過的預設不渲（站主指示頁面要簡單）。
  const storePlayedIds = playedScriptIds(scripts);
  const visibleStoreScripts = storeScripts.filter((sc) => !storePlayedIds.has(sc.id));
  const openEvents = storeEvents.filter((e) => e.spotsLeft > 0);
  const headCover = storeScripts.find((s) => s.coverUrl)?.coverUrl ?? storeEvents.find((e) => e.coverUrl)?.coverUrl ?? "";
  const mapsUrl = venue.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(venue.address)}` : "";
  const kindLabel = venue.kind === "escape" ? "密室工作室" : venue.kind === "larp" ? "劇本殺店家" : "店家";
  // 作品分種類分段（both 型店家可能兩類都有，不混在一格裡）
  const worksSections = (["larp", "escape"] as const)
    .map((k) => {
      const ofKind = visibleStoreScripts.filter((sc) => sc.kind === k);
      if (!ofKind.length) return "";
      const label = k === "escape" ? "密室主題" : "劇本殺";
      return `<div class="sh"><h2>${label} ${ofKind.length} 款作品</h2></div><ul class="sg">${ofKind.slice(0, 60).map((sc) => scriptCardHtml({ id: sc.id, name: sc.name, cover: sc.coverUrl, meta: scriptMeta(sc), open: 0, kind: sc.kind, played: !!sc.played, spotPlayed: !!sc.spotPlayed, rating: sc.rating?.score })).join("")}</ul>`;
    })
    .join("");
  const sameCity = venues.filter((v) => v.city === venue.city && v.id !== venue.id).slice(0, 6);
  const sameCityHtml = sameCity.length
    ? `<div class="sh"><h2>同城其他店家</h2><a href="/stores/${encodeURIComponent(venue.city)}">看全部 ›</a></div><ul class="stgrid">${sameCity.map((v) => {
        const atStore = scripts.filter((s) => s.studio === v.name);
        const open = events.filter((e) => e.venue === v.name && e.spotsLeft > 0).length;
        return storeCardHtml({ id: v.id, name: v.name, city: v.orgType === "private" ? `${v.city}・私團` : v.city, count: atStore.length, open, cover: atStore.find((s) => s.coverUrl)?.coverUrl ?? "", addr: v.address });
      }).join("")}</ul>`
    : "";
  const body = `${heroHtml(venue.name, `<b>${openEvents.length}</b> 團缺人`, venue.orgType === "private" ? "私團（主揪自訂，集合地點請問主揪）" : kindLabel)}
<div class="pan"><div class="w">
  <div class="store-logo"><span class="stlogo">${coverHtml(headCover, venue.name)}</span></div>
  <p style="text-align:center;margin:10px 0 0"><button class="fol" id="storeFol" type="button">＋追蹤店家</button></p>
  <div class="kv">
    <div class="k"><b>${openEvents.length}</b><small>團缺人</small></div>
    <div class="k"><b>${visibleStoreScripts.length}</b><small>款作品</small></div>
    <div class="k"><b>${escapeHtml(venue.city || "—")}</b><small>縣市</small></div>
  </div>
  <dl class="dl1" style="margin-top:14px">
    ${venue.address ? `<dt>地址</dt><dd>${escapeHtml(venue.address)}（<a href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener" style="color:var(--acc);font-weight:700">Google Maps</a>）</dd>` : ""}
    ${venue.district ? `<dt>區域</dt><dd>${escapeHtml(venue.district)}</dd>` : ""}
    ${venue.source ? `<dt>來源</dt><dd>${escapeHtml(venue.source)}</dd>` : ""}
  </dl>
  <p style="margin:18px 0 4px"><a class="bt pink" href="/party/host">在這裡開團</a></p>
  <div class="sh"><h2>這個店家開的團</h2></div>
  ${storeEvents.length ? `<ul class="grid">${storeEvents.map((ev) => eventCardHtml(toCard(ev, scriptByName, venuesByName))).join("")}</ul>` : `<p style="color:var(--mute)">這間店現在沒有團在找人。</p>`}
  <div class="sh"><h2>店家劇本</h2>${visibleStoreScripts.length ? `<a href="/scripts?q=${encodeURIComponent(venue.name)}">全部 ${visibleStoreScripts.length} 本 ›</a>` : ""}</div>
  ${worksSections || `<p style="color:var(--mute)">尚無作品資料</p>`}
  ${sameCityHtml}
  <div id="toast" hidden></div>
<script>(function(){var b=document.getElementById("storeFol");if(!b)return;b.addEventListener("click",function(){var t=document.getElementById("toast");t.textContent="店家追蹤功能即將推出";t.hidden=false;t.style.cssText="position:fixed;left:50%;bottom:96px;transform:translateX(-50%);background:var(--dark);color:#fff;padding:10px 18px;border-radius:99px;font-size:14px;z-index:80";setTimeout(function(){t.hidden=true;},2000);});})();</script>
</div></div>`;
  res.type("html").send(
    uiShell({
      title: `${venue.name}｜${venue.city}${kindLabel}，${visibleStoreScripts.length} 款作品｜不說揪團`,
      desc: `${venue.name}：地址、現在缺人的團、作品清單。`,
      ogImage: headCover || `${baseUrl(req)}/og/default.png`,
      active: "stores",
      loggedIn: isOwnerRequest(req),
      body,
    }),
  );
});

// ── v31：/me 個人頁（止血版） ────────────────────────────────────────
// v16 的 /me 只是引導頁（owner 還被 302 去管理頁），站主點頭像進 /me
// 看不到自己的東西；且 donttalk.pages.dev 那層原本沒代理 /me、直接
// 404。本版做成真的個人頁，三塊：
//   1. 我開的團——開團是站主專用，所以只有 owner 有內容（全部團）。
//   2. 我申請／加入的團——joins 裡 lineUserId 是本人的，附審核狀態。
//   3. 我的玩過／想玩標記——v21 的 per-user 劇本標記（與逃脫吧目錄
//      標記是兩套資料，頁面上有註明）。
// 身分：admin session（站主桌機）→ 伺服器端直接渲染；LIFF 登入 →
// 前端拿 idToken 打 POST /me/data 驗章（liff-auth）後組字；未登入
// → LINE 登入引導（不 404、不空白）。缺一角 /me 的版式細節等站主
// 給截圖再對齊，本版先求資料正確、可用。

const ME_JOIN_LABEL: Record<string, string> = {
  pending: "申請中",
  accepted: "已加入",
  waitlist: "候補中",
  declined: "已婉拒",
};
const ME_EVENT_LABEL: Record<string, string> = {
  open: "招募中",
  closed: "已截止",
  cancelled: "已取消",
};

interface MeEventSummary {
  code: string;
  title: string;
  type: PartyEventType;
  when: string;
  startsAt: number;
  city: string;
  venue: string;
  fee: number;
  status: string;
  statusLabel: string;
  spotsLeft: number;
  headcount: number;
  seatsTotal: number;
  pendingCount: number;
}

function meEventSummary(ev: PartyEventWithJoins): MeEventSummary {
  return {
    code: ev.code,
    title: ev.title,
    type: ev.type,
    when: formatEventWhen(ev),
    startsAt: ev.startsAt,
    city: ev.city,
    venue: ev.venue,
    fee: ev.fee,
    status: ev.status,
    statusLabel: ME_EVENT_LABEL[ev.status] ?? ev.status,
    spotsLeft: ev.spotsLeft,
    headcount: ev.headcount,
    seatsTotal: ev.seatsTotal,
    pendingCount: ev.pendingCount,
  };
}

/** 未來且未取消的排前面（時間近到遠），其餘照時間新到舊。 */
function sortMeEvents<T extends { startsAt: number; status: string }>(list: T[]): T[] {
  const now = Date.now();
  const rank = (e: T): number =>
    e.status !== "cancelled" && e.startsAt >= now ? 0 : 1;
  return [...list].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    return rank(a) === 0 ? a.startsAt - b.startsAt : b.startsAt - a.startsAt;
  });
}

interface MeData {
  isOwner: boolean;
  hosted: MeEventSummary[];
  joined: Array<MeEventSummary & { myStatus: string; myStatusLabel: string }>;
  marksPlayed: UserScriptMark[];
  marksWant: UserScriptMark[];
}

async function buildMeData(uid: string, sessionOwner: boolean): Promise<MeData> {
  const ownerId = (process.env.OWNER_LINE_USER_ID ?? "").trim();
  const isOwner = sessionOwner || Boolean(uid && ownerId && uid === ownerId);
  const events = await listEvents();
  const hosted = isOwner ? sortMeEvents(events.map(meEventSummary)) : [];
  const joined: MeData["joined"] = [];
  if (uid) {
    for (const ev of events) {
      const mine = ev.joins.find((j) => j.lineUserId === uid);
      if (mine) {
        joined.push({
          ...meEventSummary(ev),
          myStatus: mine.status,
          myStatusLabel: ME_JOIN_LABEL[mine.status] ?? mine.status,
        });
      }
    }
  }
  const marks = await listScriptMarksByUser(uid);
  return {
    isOwner,
    hosted,
    joined: sortMeEvents(joined),
    marksPlayed: marks.filter((m) => m.mark === "played"),
    marksWant: marks.filter((m) => m.mark === "want"),
  };
}

function meRowHtml(href: string, title: string, sub: string, chip: string): string {
  return `<a class="merow" href="${escapeHtml(href)}"><span class="met"><b>${escapeHtml(title)}</b><small>${escapeHtml(sub)}</small></span>${chip ? `<span class="mechip">${escapeHtml(chip)}</span>` : ""}</a>`;
}

const ME_STYLE = `<style>
.mehello{font-size:19px;font-weight:900;margin:6px 0 12px}
.merow{display:flex;align-items:center;gap:12px;padding:13px 4px;border-bottom:1px solid #e8edf1;text-decoration:none;color:inherit}
.merow .met{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.merow .met b{font-size:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.merow .met small{color:var(--sub);font-size:13px}
.mechip{flex:none;font-size:12px;font-weight:800;padding:4px 10px;border-radius:99px;background:var(--dark);color:#fff}
.meempty{color:var(--sub);padding:14px 4px 20px;margin:0}
.menote{color:var(--sub);font-size:14px;line-height:1.7}
.menote a{color:var(--acc);font-weight:700}
.mesub{font-size:15px;font-weight:900;margin:20px 0 2px}
</style>`;

router.get("/me", async (req, res) => {
  const liffId = (process.env.PARTY_LIFF_ID ?? "").trim();

  // 站主桌機（admin session）：伺服器端直接渲染三塊，不必經 LIFF。
  if (isOwnerRequest(req)) {
    const ownerId = (process.env.OWNER_LINE_USER_ID ?? "").trim();
    const [data, events, scripts, venues] = await Promise.all([
      buildMeData(ownerId, true),
      listEvents(),
      listScripts(),
      listVenues(),
    ]);
    const scriptByName = new Map(scripts.map((s) => [s.name, s]));
    const venuesByName = new Map(venues.map((v) => [v.name, v]));
    const byCode = new Map(events.map((e) => [e.code, e]));
    const hostedCards = data.hosted
      .map((s) => byCode.get(s.code))
      .filter((e): e is PartyEventWithJoins => Boolean(e))
      .map((ev) => eventCardHtml(toCard(ev, scriptByName, venuesByName)))
      .join("");
    const pendingTotal = data.hosted.reduce((n, s) => n + s.pendingCount, 0);
    const joinedHtml = data.joined.length
      ? data.joined
          .map((s) =>
            meRowHtml(
              `/g/${s.code}`,
              s.title,
              `${s.when}${s.venue ? `・${s.venue}` : ""}`,
              s.myStatusLabel,
            ),
          )
          .join("")
      : `<p class="meempty">你沒有申請加入的團——你開的團在上面那區。</p>`;
    const markRows = (list: UserScriptMark[]): string =>
      list
        .map((m) =>
          meRowHtml(
            `/s/${m.scriptId}`,
            m.scriptName,
            m.kind === "escape" ? "密室" : "劇本殺",
            m.mark === "played" ? "玩過" : "想玩",
          ),
        )
        .join("");
    const marksHtml =
      data.marksPlayed.length || data.marksWant.length
        ? `${data.marksPlayed.length ? `<p class="mesub">玩過</p>${markRows(data.marksPlayed)}` : ""}${data.marksWant.length ? `<p class="mesub">想玩</p>${markRows(data.marksWant)}` : ""}`
        : `<p class="meempty">還沒有標記。在劇本頁按「+想玩／✓玩過」就會出現在這裡。</p>`;
    const body = `${heroHtml("我的", "")}
<div class="pan"><div class="w">
  <p class="mehello">站主，你好</p>
  <div class="row">
    <a class="bt pink" href="/party-admin">前往開團管理</a>
    <a class="bt line" href="/party/host">我要開團</a>
    <a class="bt line" href="/notifications">通知</a>
  </div>
  <div class="sh"><h2>我開的團</h2><a href="/party-admin">開團管理 ›</a></div>
  ${pendingTotal ? `<p class="menote">有 <b>${pendingTotal}</b> 筆申請待審核，<a href="/party-admin">去管理頁審核 ›</a></p>` : ""}
  ${hostedCards ? `<ul class="grid">${hostedCards}</ul>` : `<p class="meempty">你還沒開過團。</p>`}
  <div class="sh"><h2>我申請／加入的團</h2></div>
  ${joinedHtml}
  <div class="sh"><h2>我的玩過／想玩標記</h2><a href="/scripts">去標記 ›</a></div>
  ${marksHtml}
  <p class="menote">你在逃脫吧／劇點玩過的、跟上面這區你自己標的「玩過」，都已自動從<a href="/scripts">劇本・密室目錄</a>與開團選單隱藏；要回顧去<a href="/played">玩過清單</a>看。</p>
  <p class="memini">服務條款・隱私權政策・<a href="https://line.me/R/ti/p/@787wrtgy" target="_blank" rel="noopener">聯絡我們</a></p>
</div></div>${ME_STYLE}`;
    res.type("html").send(
      uiShell({
        title: "我的｜不說揪團",
        desc: "我開的團、我加入的團、我的玩過標記。",
        active: "me",
        loggedIn: true,
        body,
      }),
    );
    return;
  }

  // 一般訪客：LIFF 登入後由 POST /me/data 組字；未設定 LIFF 時退引導。
  const guide = `<div class="emp" id="meGuide">
    <p class="big">申請與通知都在 LINE 裡</p>
    <p>在單團頁點「我要加入」申請，團主確認後會用 LINE 通知你；<br>主揪開團與審核在管理頁進行。</p>
    <div class="row">
      <a class="bt pink" href="https://line.me/R/ti/p/@787wrtgy" target="_blank" rel="noopener">加 LINE 小幫手</a>
      <a class="bt line" href="/party">去找團</a>
      <a class="bt line" href="/party/host">主揪管理</a>
    </div>
  </div>`;
  const wall = liffId
    ? `<div id="meWall">
    <div class="melogo" aria-hidden="true"></div>
    <p style="text-align:center;color:var(--sub);margin:0 0 16px" id="meHint">用 LINE 登入後，就能看到你加入的團與你的標記。</p>
    <p style="text-align:center"><button class="bt lgreen" id="meLogin" type="button" style="max-width:340px;margin:0 auto">用 LINE 登入</button></p>
  </div>
  <div id="meMain" hidden>
    <p class="mehello" id="meHello">你好</p>
    <div class="row"><a class="bt line" href="/notifications">通知</a></div>
    <div class="row" id="meAdminRow" hidden><a class="bt pink" href="/party-admin">前往開團管理</a></div>
    <div class="sh"><h2>我開的團</h2></div>
    <div id="meHosted"></div>
    <div class="sh"><h2>我申請／加入的團</h2></div>
    <div id="meJoined"></div>
    <div class="sh"><h2>我的玩過／想玩標記</h2></div>
    <div id="meMarks"></div>
  </div>
<script src="https://static.line-scdn.net/liff/edge/2/sdk.js"></script>
<script>
(function(){
  var hint = document.getElementById("meHint");
  var btn = document.getElementById("meLogin");
  function el(tag, cls, text){
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function row(href, title, sub, chip){
    var a = el("a", "merow");
    a.href = href;
    var met = el("span", "met");
    met.appendChild(el("b", "", title));
    met.appendChild(el("small", "", sub));
    a.appendChild(met);
    if (chip) a.appendChild(el("span", "mechip", chip));
    return a;
  }
  function empty(box, text){ box.appendChild(el("p", "meempty", text)); }
  function render(d){
    document.getElementById("meWall").hidden = true;
    document.getElementById("meMain").hidden = false;
    if (d.displayName) document.getElementById("meHello").textContent = d.displayName + "，你好";
    if (d.isOwner) document.getElementById("meAdminRow").hidden = false;
    var H = document.getElementById("meHosted");
    if (d.hosted && d.hosted.length) {
      d.hosted.forEach(function(s){
        H.appendChild(row("/g/" + s.code, s.title, s.when + (s.venue ? "・" + s.venue : ""), s.statusLabel + (s.pendingCount ? "・待審 " + s.pendingCount : "")));
      });
    } else {
      empty(H, d.isOwner ? "你還沒開過團" : "你沒有開團（目前只有站主能開團）");
    }
    var J = document.getElementById("meJoined");
    if (d.joined && d.joined.length) {
      d.joined.forEach(function(s){
        J.appendChild(row("/g/" + s.code, s.title, s.when + (s.venue ? "・" + s.venue : ""), s.myStatusLabel));
      });
    } else {
      empty(J, "還沒有申請或加入的團，去找團看看吧");
    }
    var M = document.getElementById("meMarks");
    var hasMarks = false;
    if (d.marksPlayed && d.marksPlayed.length) {
      hasMarks = true;
      M.appendChild(el("p", "mesub", "玩過"));
      d.marksPlayed.forEach(function(m){
        M.appendChild(row("/s/" + m.scriptId, m.scriptName, m.kind === "escape" ? "密室" : "劇本殺", "玩過"));
      });
    }
    if (d.marksWant && d.marksWant.length) {
      hasMarks = true;
      M.appendChild(el("p", "mesub", "想玩"));
      d.marksWant.forEach(function(m){
        M.appendChild(row("/s/" + m.scriptId, m.scriptName, m.kind === "escape" ? "密室" : "劇本殺", "想玩"));
      });
    }
    if (!hasMarks) empty(M, "還沒有標記。在劇本頁按「+想玩／✓玩過」就會出現在這裡");
  }
  liff.init({ liffId: ${JSON.stringify(liffId)} }).then(function(){
    if (!liff.isLoggedIn()) {
      // v39：比照 /g v37——帶 redirectUri 回 /me 本頁，登入後 init
      // 會接著拿 idToken 載入 /me/data，不要把人丟回站根首頁。
      btn.addEventListener("click", function(){ liff.login({ redirectUri: location.href }); });
      return;
    }
    var token = "";
    try { token = liff.getIDToken() || ""; } catch (e) { token = ""; }
    if (!token) {
      hint.textContent = "拿不到登入憑證，請在 LINE App 裡開啟此頁再試一次。";
      return;
    }
    hint.textContent = "載入中…";
    return fetch("/me/data", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idToken: token })
    }).then(function(r){
      return r.json().then(function(j){
        if (!r.ok) throw new Error(j && j.error ? j.error : "載入失敗");
        return j;
      });
    }).then(render);
  }).catch(function(err){
    hint.textContent = (err && err.message) ? err.message : "LIFF 初始化失敗，請改在 LINE App 裡開啟此頁。";
  });
})();
</script>`
    : "";
  const body = `${heroHtml("我的", "")}
<div class="pan"><div class="w">
  ${wall}
  ${liffId ? "" : guide}
  <p class="memini">服務條款・隱私權政策・<a href="https://line.me/R/ti/p/@787wrtgy" target="_blank" rel="noopener">聯絡我們</a></p>
</div></div>${ME_STYLE}`;
  res.type("html").send(
    uiShell({
      title: "我的｜不說揪團",
      desc: "我開的團、我加入的團、我的玩過標記。",
      active: "me",
      body,
    }),
  );
});

/** v31：/me 個人頁資料（JSON）。身分認法（強到弱）：
 * LIFF idToken 驗章 → admin session（站主）→ PARTY_LIFF_ID 未設時
 * （本機/測試）比照其他讀取端點吃 body.uid。 */
router.post("/me/data", async (req, res) => {
  // v39：JSON 端點不出載入頁，但組資料前先等就緒（有界），避免
  // 冷啟動第一拍回空的 hosted/joined 清單。
  await waitForPartyData(PARTY_READ_WAIT_MS);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const ownerId = (process.env.OWNER_LINE_USER_ID ?? "").trim();
  const idToken = typeof body.idToken === "string" ? body.idToken.trim() : "";
  let uid = "";
  let displayName = "";
  let pictureUrl = "";
  if (idToken) {
    const identity = await verifyLiffIdToken(idToken);
    if (!identity) {
      res
        .status(401)
        .json({ error: "LINE 登入驗證失敗，請在 LINE 裡重新開啟此頁再試一次" });
      return;
    }
    uid = identity.lineUserId;
    displayName = identity.displayName;
    pictureUrl = identity.pictureUrl;
  } else if (isOwnerRequest(req)) {
    uid = ownerId;
    displayName = "站主";
  } else if ((process.env.PARTY_LIFF_ID ?? "").trim()) {
    res.status(401).json({ error: "請先用 LINE 登入" });
    return;
  } else {
    uid = typeof body.uid === "string" ? body.uid.trim() : "";
    displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
  }
  if (!uid) {
    res.status(400).json({ error: "缺少身分" });
    return;
  }
  const data = await buildMeData(uid, isOwnerRequest(req));
  res.json({ ok: true, displayName, pictureUrl, ...data });
});

// ── v66：通知頁（照 que1go 五分頁：全部／待處理／報名／新團／公告）。
// 資料由 service 的 deriveNotifications 從 joins/events/ratings 即時
// 推導，不另存通知事件。待處理分頁帶未處理數徽章；評分待辦卡直接
// 在卡上點星星（POST /notifications/rate）。身分認法比照 /me/data。
async function buildNotificationsData(uid: string, sessionOwner: boolean) {
  const ownerId = (process.env.OWNER_LINE_USER_ID ?? "").trim();
  const isOwner = sessionOwner || Boolean(uid && ownerId && uid === ownerId);
  const [events, ratings] = await Promise.all([
    listEvents(),
    listEventRatingsByUser(uid),
  ]);
  return { isOwner, ...deriveNotifications(events, ratings, uid, isOwner, Date.now()) };
}

/** /me/data 同款身分解析（idToken 驗章 → admin session → 未設 LIFF 時 body.uid）。 */
async function resolveDataIdentity(
  req: Request,
): Promise<
  | { ok: true; uid: string; displayName: string; pictureUrl: string }
  | { ok: false; status: number; error: string }
> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const ownerId = (process.env.OWNER_LINE_USER_ID ?? "").trim();
  const idToken = typeof body.idToken === "string" ? body.idToken.trim() : "";
  if (idToken) {
    const identity = await verifyLiffIdToken(idToken);
    if (!identity) {
      return { ok: false, status: 401, error: "LINE 登入驗證失敗，請在 LINE 裡重新開啟此頁再試一次" };
    }
    return { ok: true, uid: identity.lineUserId, displayName: identity.displayName, pictureUrl: identity.pictureUrl };
  }
  if (isOwnerRequest(req)) {
    return { ok: true, uid: ownerId, displayName: "站主", pictureUrl: "" };
  }
  if ((process.env.PARTY_LIFF_ID ?? "").trim()) {
    return { ok: false, status: 401, error: "請先用 LINE 登入" };
  }
  const uid = typeof body.uid === "string" ? body.uid.trim() : "";
  if (!uid) return { ok: false, status: 400, error: "缺少身分" };
  return {
    ok: true,
    uid,
    displayName: typeof body.displayName === "string" ? body.displayName.trim() : "",
    pictureUrl: "",
  };
}

const NOTIF_STYLE = `<style>
.ntabs{display:flex;gap:8px;flex-wrap:wrap;margin:4px 0 14px}
.ntabs button{font:inherit;font-size:14px;font-weight:800;padding:8px 14px;border-radius:99px;border:1px solid #dfe5ea;background:#fff;color:inherit;cursor:pointer}
.ntabs button.on{background:var(--dark);color:#fff;border-color:var(--dark)}
.nbadge{display:inline-block;min-width:20px;text-align:center;background:#e0245e;color:#fff;border-radius:99px;font-size:12px;padding:1px 6px;margin-left:6px}
.nrow{display:block;padding:13px 4px;border-bottom:1px solid #e8edf1;text-decoration:none;color:inherit}
.nrow b{font-size:15.5px;display:block}
.nrow small{color:var(--sub);font-size:13px;display:block;margin-top:2px;line-height:1.5}
.nrow .ntime{color:var(--sub);font-size:12px}
.ncard{padding:13px 4px;border-bottom:1px solid #e8edf1}
.ncard b{font-size:15.5px;display:block}
.ncard small{color:var(--sub);font-size:13px;display:block;margin-top:2px;line-height:1.5}
.stars{display:flex;gap:6px;margin-top:8px}
.stars button{font-size:26px;line-height:1;background:none;border:none;cursor:pointer;color:#f5a623;padding:2px}
.stars button.off{color:#cfd6dc}
.nrated{color:#1a9e54;font-weight:800;font-size:14px;margin-top:8px}
</style>`;

const NOTIF_TABS_HTML = `<div class="ntabs" role="tablist" aria-label="通知分類">
  <button type="button" data-tab="all" class="on">全部</button>
  <button type="button" data-tab="todo">待處理<span class="nbadge" id="nTodoBadge" hidden></span></button>
  <button type="button" data-tab="application">報名</button>
  <button type="button" data-tab="new">新團</button>
  <button type="button" data-tab="announcement">公告</button>
</div>
<div id="nList"></div>
<p class="meempty" id="nEmpty" hidden>這個分類目前沒有通知。</p>`;

// 通知頁共用前端：window.__NOTIF__ = { mode: "session"|"liff", liffId }
// session 模式資料由伺服器內嵌（window.__NOTIF_DATA__）；liff 模式
// 登入後 POST /notifications/data 取。評分一律 POST /notifications/rate。
const NOTIF_JS = `<script>
(function(){
  var cfg = window.__NOTIF__ || { mode: "session" };
  var tab = "all";
  var data = null;
  var idToken = "";
  function el(tag, cls, text){
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function fmtTime(ts){
    var d = new Date(ts);
    return (d.getMonth() + 1) + "/" + d.getDate() + " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  function render(){
    if (!data) return;
    var badge = document.getElementById("nTodoBadge");
    if (data.todoCount > 0) { badge.hidden = false; badge.textContent = String(data.todoCount); }
    else badge.hidden = true;
    document.querySelectorAll(".ntabs button").forEach(function(b){
      b.classList.toggle("on", b.getAttribute("data-tab") === tab);
    });
    var box = document.getElementById("nList");
    box.innerHTML = "";
    var rows = (data.items || []).filter(function(n){ return tab === "all" || n.category === tab; });
    document.getElementById("nEmpty").hidden = rows.length > 0;
    rows.forEach(function(n){
      if (n.rateEventCode) {
        var card = el("div", "ncard");
        card.appendChild(el("b", "", n.title));
        if (n.body) card.appendChild(el("small", "", n.body));
        var stars = el("div", "stars");
        for (var s = 1; s <= 5; s++) {
          (function(star){
            var b = el("button", "off", "★");
            b.type = "button";
            b.setAttribute("aria-label", star + " 星");
            b.addEventListener("click", function(){ rate(n.rateEventCode, star, card); });
            stars.appendChild(b);
          })(s);
        }
        card.appendChild(stars);
        box.appendChild(card);
        return;
      }
      var a = el("a", "nrow");
      a.href = n.href || "#";
      a.appendChild(el("b", "", n.title));
      if (n.body) a.appendChild(el("small", "", n.body));
      a.appendChild(el("span", "ntime", fmtTime(n.at)));
      box.appendChild(a);
    });
  }
  function rate(code, star, card){
    var body = { code: code, stars: star };
    if (idToken) body.idToken = idToken;
    fetch("/notifications/rate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    }).then(function(r){
      return r.json().then(function(j){
        if (!r.ok) throw new Error(j && j.error ? j.error : "評分失敗");
        return j;
      });
    }).then(function(j){
      if (j.notifications) { data = j.notifications; render(); }
      else {
        card.querySelector(".stars").remove();
        card.appendChild(el("p", "nrated", "已評 " + star + " 星，謝謝！"));
      }
    }).catch(function(err){
      alert((err && err.message) || "評分失敗，請再試一次");
    });
  }
  document.querySelectorAll(".ntabs button").forEach(function(b){
    b.addEventListener("click", function(){ tab = b.getAttribute("data-tab"); render(); });
  });
  if (cfg.mode === "session") {
    data = window.__NOTIF_DATA__ || null;
    render();
    return;
  }
  var hint = document.getElementById("nHint");
  var btn = document.getElementById("nLogin");
  liff.init({ liffId: cfg.liffId }).then(function(){
    if (!liff.isLoggedIn()) {
      btn.addEventListener("click", function(){ liff.login({ redirectUri: location.href }); });
      return;
    }
    try { idToken = liff.getIDToken() || ""; } catch (e) { idToken = ""; }
    if (!idToken) { hint.textContent = "拿不到登入憑證，請在 LINE App 裡開啟此頁再試一次。"; return; }
    document.getElementById("nWall").hidden = true;
    document.getElementById("nMain").hidden = false;
    hint = null;
    return fetch("/notifications/data", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idToken: idToken })
    }).then(function(r){
      return r.json().then(function(j){
        if (!r.ok) throw new Error(j && j.error ? j.error : "載入失敗");
        return j;
      });
    }).then(function(j){ data = j; render(); });
  }).catch(function(err){
    if (hint) hint.textContent = (err && err.message) ? err.message : "LIFF 初始化失敗，請改在 LINE App 裡開啟此頁。";
  });
})();
</script>`;

router.get("/notifications", async (req, res) => {
  const liffId = (process.env.PARTY_LIFF_ID ?? "").trim();
  if (isOwnerRequest(req)) {
    const ownerId = (process.env.OWNER_LINE_USER_ID ?? "").trim();
    const data = await buildNotificationsData(ownerId, true);
    const body = `${heroHtml("通知", "")}
<div class="pan"><div class="w">
  <p class="mehello">站主，你好</p>
  ${NOTIF_TABS_HTML}
  <p class="memini">申請結果也會用 LINE 推播給你，這頁是站內總覽。</p>
</div></div>${ME_STYLE}${NOTIF_STYLE}
<script>window.__NOTIF__ = { mode: "session" }; window.__NOTIF_DATA__ = ${jsonForScript(data)};</script>
${NOTIF_JS}`;
    res.type("html").send(
      uiShell({
        title: "通知｜不說揪團",
        desc: "待處理、報名、新團與公告通知。",
        active: "me",
        loggedIn: true,
        body,
      }),
    );
    return;
  }
  const wall = liffId
    ? `<div id="nWall">
    <p style="text-align:center;color:var(--sub);margin:0 0 16px" id="nHint">用 LINE 登入後，就能看到你的通知。</p>
    <p style="text-align:center"><button class="bt lgreen" id="nLogin" type="button" style="max-width:340px;margin:0 auto">用 LINE 登入</button></p>
  </div>
  <div id="nMain" hidden>
    ${NOTIF_TABS_HTML}
  </div>
<script src="https://static.line-scdn.net/liff/edge/2/sdk.js"></script>
<script>window.__NOTIF__ = { mode: "liff", liffId: ${JSON.stringify(liffId)} };</script>
${NOTIF_JS}`
    : `<div class="emp">
    <p class="big">通知都在 LINE 裡</p>
    <p>申請結果會用 LINE 推播給你；在 LINE 裡開啟此頁並登入，也能看站內通知總覽。</p>
    <div class="row"><a class="bt pink" href="https://line.me/R/ti/p/@787wrtgy" target="_blank" rel="noopener">加 LINE 小幫手</a><a class="bt line" href="/party">去找團</a></div>
  </div>`;
  const body = `${heroHtml("通知", "")}
<div class="pan"><div class="w">
  ${wall}
</div></div>${ME_STYLE}${NOTIF_STYLE}`;
  res.type("html").send(
    uiShell({
      title: "通知｜不說揪團",
      desc: "待處理、報名、新團與公告通知。",
      active: "me",
      body,
    }),
  );
});

router.post("/notifications/data", async (req, res) => {
  await waitForPartyData(PARTY_READ_WAIT_MS);
  const identity = await resolveDataIdentity(req);
  if (!identity.ok) {
    res.status(identity.status).json({ error: identity.error });
    return;
  }
  const data = await buildNotificationsData(identity.uid, isOwnerRequest(req));
  res.json({ ok: true, displayName: identity.displayName, pictureUrl: identity.pictureUrl, ...data });
});

router.post("/notifications/rate", async (req, res) => {
  await waitForPartyData(PARTY_READ_WAIT_MS);
  const identity = await resolveDataIdentity(req);
  if (!identity.ok) {
    res.status(identity.status).json({ error: identity.error });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const code = typeof body.code === "string" ? body.code.trim() : "";
  const stars = Number(body.stars);
  const ev = code ? await getEventByCode(code) : null;
  if (!ev) {
    res.status(404).json({ error: "找不到這一團" });
    return;
  }
  const result = await rateEvent(ev.id, {
    lineUserId: identity.uid,
    displayName: identity.displayName,
    stars,
  });
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  const data = await buildNotificationsData(identity.uid, isOwnerRequest(req));
  res.json({ ok: true, rating: result.rating, notifications: data });
});

// ── v3：開團改站主專用。/party/new 不再是公開表單，直接 302 導向
// 管理頁 /party-admin——該頁未登入會先顯示密碼登入、登入後就是完整
// 開團表單（全站唯一開團入口），舊連結/書籤也不會撞到死頁。 ──
router.get("/party/new", (_req, res) => {
  res.redirect(302, "/party-admin");
});

// ── v16.3：開團前置 gate（照 que1go：開團前先 LINE 登入驗身分） ──────
// 底部「主揪」鈕、頂欄「我要開團」與各頁開團 CTA 一律先連到這裡：
//   已有 admin session（站主已登入）→ 直接 302 /party-admin。
//   否則走既有 LIFF 機制（PARTY_LIFF_ID、與 /g 申請同一套）：
//   liff.init → 未登入先 liff.login() → getProfile 拿 uid →
//   /party/host/status 比對 OWNER_LINE_USER_ID（同 /g status 的驗法）。
//   站主本人 → /party/host/enter 伺服器端再次比對 uid、發既有 admin
//   session cookie（比照密碼登入，不另造 session）→ 302 /party-admin。
//   非站主 → 進表單前就擋下，白話提示「目前只有站主能開團」。
// 權限範圍維持 owner-only（站主 2026-12-30 裁決），LINE 登入只是驗身分。
router.get("/party/host/status", (req, res) => {
  const uid = typeof req.query.uid === "string" ? req.query.uid : "";
  const ownerId = process.env.OWNER_LINE_USER_ID;
  res.json({ isOwner: Boolean(uid && ownerId && uid === ownerId) });
});

router.get("/party/host/enter", (req, res) => {
  const uid = typeof req.query.uid === "string" ? req.query.uid : "";
  const ownerId = process.env.OWNER_LINE_USER_ID;
  if (!uid || !ownerId || uid !== ownerId) {
    res.status(403).type("html").send(notFoundPage("目前只有站主能開團", "開團功能目前只開放站主本人。若你是站主，請確認登入的 LINE 帳號正確。"));
    return;
  }
  res.cookie(SESSION_COOKIE_NAME, createSessionToken(), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: SESSION_MAX_AGE_MS,
  });
  // v66：/g「再開一次」帶 copy=<eventId> 進來 → 換完 session 直接
  // 進管理頁的複製開團（prefillFromEvent 會清日期重選）。
  const copy = typeof req.query.copy === "string" ? req.query.copy : "";
  res.redirect(302, /^[\w-]{1,64}$/.test(copy) ? `/party-admin?copy=${encodeURIComponent(copy)}` : "/party-admin");
});

router.get("/party/host", (req, res) => {
  if (isOwnerRequest(req)) {
    res.redirect(302, "/party-admin");
    return;
  }
  const liffId = (process.env.PARTY_LIFF_ID ?? "").trim();
  const inner = !liffId
    ? `<div class="emp">
    <p class="big">開團前要先用 LINE 登入</p>
    <p>主揪尚未完成 LIFF 設定，暫時請改用管理密碼進入。</p>
    <div class="row"><a class="bt pink" href="/party-admin">用管理密碼進入</a><a class="bt line" href="/party">去找團</a></div>
  </div>`
    : `<div class="emp">
    <p class="big" id="hostTitle">開團前先確認身分</p>
    <p id="hostHint">正在確認你的 LINE 登入狀態…</p>
    <div class="row" id="hostRow" hidden><button class="bt pink" id="hostLogin" type="button">用 LINE 登入</button><a class="bt line" href="/party">去找團</a></div>
  </div>
<script src="https://static.line-scdn.net/liff/edge/2/sdk.js"></script>
<script>
(function(){
  var hint = document.getElementById("hostHint");
  var row = document.getElementById("hostRow");
  var btn = document.getElementById("hostLogin");
  liff.init({ liffId: ${JSON.stringify(liffId)} }).then(function(){
    if (!liff.isLoggedIn()) {
      hint.textContent = "點下方按鈕用 LINE 登入，登入完成後會自動確認身分。";
      row.hidden = false;
      // v39：比照 /g v37——帶 redirectUri 回 /party/host 本頁，登入後
      // init 會接著比對站主身分，不要把人丟回站根首頁斷了流程。
      btn.addEventListener("click", function(){ liff.login({ redirectUri: location.href }); });
      return;
    }
    return liff.getProfile().then(function(p){
      return fetch("/party/host/status?uid=" + encodeURIComponent(p.userId))
        .then(function(r){ return r.json(); })
        .then(function(s){
          if (s && s.isOwner) {
            hint.textContent = "身分確認完成，正在前往開團…";
            location.href = "/party/host/enter?uid=" + encodeURIComponent(p.userId);
          } else {
            document.getElementById("hostTitle").textContent = "目前只有站主能開團";
            hint.textContent = "你已用 LINE 登入，但開團功能目前只開放站主本人。歡迎先找團加入，或看看劇本目錄。";
            row.innerHTML = '<a class="bt pink" href="/party">去找團</a><a class="bt line" href="/scripts">看看劇本</a>';
            row.hidden = false;
          }
        });
    });
  }).catch(function(){
    hint.textContent = "LIFF 初始化失敗，請改在 LINE App 裡開啟此連結；或用管理密碼進入。";
    row.innerHTML = '<a class="bt pink" href="/party-admin">用管理密碼進入</a><a class="bt line" href="/party">去找團</a>';
    row.hidden = false;
  });
})();
</script>`;
  const body = `${heroHtml("主揪開團", "")}
<div class="pan"><div class="w">
  ${inner}
</div></div>`;
  res.type("html").send(
    uiShell({
      title: "主揪開團｜不說揪團",
      desc: "開團前先以 LINE 登入確認身分。",
      active: "",
      body,
    }),
  );
});

router.get("/og/:code.png", async (req, res) => {
  const ev = await getEventByCode(req.params.code);
  if (!ev) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  const png = await renderOgPng(ev);
  if (!png) {
    res.status(500).json({ error: "og image unavailable" });
    return;
  }
  res
    .type("image/png")
    .setHeader("Cache-Control", "public, max-age=300")
    .send(png);
});

// ── v26：團頁留言回覆串（公開讀、LIFF 身分寫入，信任模型比照 v21
// 劇本評論；管理刪除在 /api/party-admin/event-comments） ──────────
router.get("/g/:code/comments", async (req, res) => {
  const ev = await getEventByCode(req.params.code);
  if (!ev) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  const comments = await listEventComments(ev.id);
  res.json({
    comments: comments.map((c) => ({
      id: c.id,
      parentId: c.parentId,
      displayName: c.displayName,
      pictureUrl: c.pictureUrl,
      text: c.text,
      createdAt: c.createdAt,
    })),
  });
});

router.post("/g/:code/comments", async (req, res) => {
  const ev = await getEventByCode(req.params.code);
  if (!ev) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const parsed = validateEventCommentInput(body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const c = await addEventComment(ev.id, parsed.value);
  if (!c) {
    res.status(400).json({ error: "parentId 不合法（只能回覆同團的頂層留言）" });
    return;
  }
  // v37：新留言/回覆 → push 通知主揪（party-bot，失敗不擋；主揪
  // 本人留言不通知自己）。v26 上線時漏了這條，站主實測收不到。
  await notifyOwnerOfComment(ev, c);
  res.status(201).json({ ok: true, comment: c });
});

router.get("/g/:code/status", async (req, res) => {
  const uid = typeof req.query.uid === "string" ? req.query.uid : "";
  const ev = await getEventByCode(req.params.code);
  if (!ev) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  const mine = uid ? ev.joins.find((j) => j.lineUserId === uid) : undefined;
  const acceptedCount = ev.joins.filter((j) => j.status === "accepted" && !j.isTest).length;
  res.json({
    // v14：joined 只認已被收（accepted）；申請中另看 myStatus。
    joined: mine?.status === "accepted",
    myStatus: mine ? mine.status : "none",
    // v22：群組邀請連結只給已被接受的人（其他人拿不到，不外洩）。
    groupUrl: mine?.status === "accepted" ? (ev.groupUrl ?? "") : "",
    // v26：給成員的話同揭露規則——只有 accepted 拿得到；pending、
    // 婉拒、候補、外人一律空字串。公開頁 HTML 本身也不含此欄。
    memberNote: mine?.status === "accepted" ? (ev.memberNote ?? "") : "",
    isOwner: Boolean(uid && process.env.OWNER_LINE_USER_ID && uid === process.env.OWNER_LINE_USER_ID),
    count: acceptedCount,
    headcount: ev.headcount,
    seatsTotal: ev.seatsTotal,
    seatsTaken: ev.seatsTaken,
    capacity: ev.capacity,
    spotsLeft: ev.spotsLeft,
    status: ev.status,
  });
});

/**
 * v22：申請/候補改強制 LINE 登入——後端驗 LIFF idToken 才認身分：
 *   - 有 idToken → 向 LINE 官方端點驗章（liff-auth），身分（userId／
 *     顯示名／頭像）以 token 為準，前端自報值不算數；驗不過 401。
 *   - 沒 idToken → 只有既有 admin session（站主瀏覽器）放行用 body
 *     身分；其餘在已設定 PARTY_LIFF_ID 的正式環境一律 401。
 *     （PARTY_LIFF_ID 未設定的本機/測試環境維持舊信任模型，相容既有
 *     測試與無 LIFF 的部署。）
 * bot 聊天申請走 webhook userId（LINE 伺服器事件），不經此端點。
 */
router.post("/g/:code/join", async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const idToken = typeof body.idToken === "string" ? body.idToken.trim() : "";
  let raw: Record<string, unknown> = body;
  if (idToken) {
    const identity = await verifyLiffIdToken(idToken);
    if (!identity) {
      res.status(401).json({ error: "LINE 登入驗證失敗，請在 LINE 裡重新開啟此頁再試一次" });
      return;
    }
    raw = {
      ...body,
      lineUserId: identity.lineUserId,
      displayName: identity.displayName,
      pictureUrl: identity.pictureUrl,
    };
  } else if ((process.env.PARTY_LIFF_ID ?? "").trim() && !isOwnerRequest(req)) {
    res.status(401).json({ error: "請先用 LINE 登入後再申請" });
    return;
  }
  const parsed = validateJoinInput(raw);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const result = await joinEvent(req.params.code, parsed.value);
  if (result.kind === "notfound") {
    res.status(404).json({ error: "event not found" });
    return;
  }
  if (result.kind === "owner") {
    // v6：主揪本人（LIFF 帶入的身分 == OWNER_LINE_USER_ID）不用報名。
    res.status(409).json({ error: "這是你開的團，不用報名" });
    return;
  }
  if (result.kind === "full") {
    res.status(409).json({ error: "本團已額滿", spotsLeft: 0 });
    return;
  }
  if (result.kind === "closed") {
    res.status(409).json({ error: "本團已截止報名" });
    return;
  }
  // v14：申請成功（pending）→ 通知團主審核（通知在 party-bot，失敗不擋）。
  // v22：候補成功（waitlisted）比照通知（候補版 Flex 卡＋focus 連結）。
  if (result.kind === "joined") {
    await notifyOwnerOfApplication(result.event, result.join);
  } else if (result.kind === "waitlisted") {
    await notifyOwnerOfApplication(result.event, result.join, "waitlist");
  }
  res.json({
    ok: true,
    already: result.kind === "already",
    status: result.kind === "waitlisted" ? "waitlist" : result.join.status,
    join: result.join,
    // v22：已被接受的人才回群組連結（同 status 端點的揭露規則）。
    groupUrl: result.join.status === "accepted" ? (result.event.groupUrl ?? "") : "",
    // v26：給成員的話同揭露規則（只有 accepted 的申請人才拿得到）。
    memberNote: result.join.status === "accepted" ? (result.event.memberNote ?? "") : "",
    count: result.event.joins.filter((j) => j.status === "accepted" && !j.isTest).length,
    spotsLeft: result.event.spotsLeft,
  });
});

/**
 * v20：「問主揪」（對照缺一角單團頁）——訪客私訊主揪，只有主揪看得到。
 * 身分走 LIFF 傳入的 lineUserId + displayName（同 join 的信任模型）；
 * 存檔後 push 通知主揪（party-bot，失敗不擋）。主揪本人在 /g 頁的
 * 名單區（roster）看得到完整問題列表。
 */
router.post("/g/:code/ask", async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const parsed = validateQuestionInput(body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const ev = await getEventByCode(req.params.code);
  if (!ev) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  const q = await addQuestion(ev.id, parsed.value);
  if (!q) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  await notifyOwnerOfQuestion(ev, q);
  res.json({ ok: true, question: q });
});

/**
 * v14：團主名單（完整版，含聯絡方式）——只有開團者本人看得到。
 * 授權兩條路：admin session cookie（站主在瀏覽器開管理/團頁），或
 * LIFF 帶入的 uid == OWNER_LINE_USER_ID。其他人一律 403，
 * 聯絡方式絕不進公開頁面（隱私底線）。
 */
function isOwnerRequest(req: Request): boolean {
  const cookieHeader = req.headers.cookie ?? "";
  const m = cookieHeader.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE_NAME}=([^;]+)`));
  if (m && isValidSessionToken(decodeURIComponent(m[1]))) return true;
  return false;
}

router.get("/g/:code/roster", async (req, res) => {
  const uid = typeof req.query.uid === "string" ? req.query.uid : "";
  const ownerId = process.env.OWNER_LINE_USER_ID;
  const byLiff = Boolean(uid && ownerId && uid === ownerId);
  if (!byLiff && !isOwnerRequest(req)) {
    res.status(403).json({ error: "forbidden" });
    return;
  }
  const ev = await getEventByCode(req.params.code);
  if (!ev) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  // v20：主揪名單區一併回「問主揪」問題列表（同樣只有主揪拿得到）。
  const questions = await listQuestions(ev.id);
  res.json({ event: ev, questions });
});

/**
 * v14：團主在 /g 頁直接審核（LIFF 身分路徑；admin session 路徑走
 * /api/party-admin/* 同名端點）。body: { lineUserId, action }，
 * action = accept | decline | remove；身分不符一律 403。
 */
router.post("/g/:code/joins/:joinId/review", async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const uid = typeof body.lineUserId === "string" ? body.lineUserId : "";
  const ownerId = process.env.OWNER_LINE_USER_ID;
  if (!uid || !ownerId || uid !== ownerId) {
    res.status(403).json({ error: "forbidden" });
    return;
  }
  const action = body.action;
  if (action !== "accept" && action !== "decline" && action !== "remove") {
    res.status(400).json({ error: "action 必須是 accept | decline | remove" });
    return;
  }
  const ev = await getEventByCode(req.params.code);
  if (!ev) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  const joinId = Array.isArray(req.params.joinId) ? req.params.joinId[0] : req.params.joinId;
  if (action === "remove") {
    const removedJoin = ev.joins.find((j) => j.id === joinId);
    const updated = await removeJoin(ev.id, joinId);
    if (!updated) {
      res.status(404).json({ error: "join not found" });
      return;
    }
    // v20：移除已收的人騰出名額 → 通知第一位候補者（失敗不擋）。
    // v23：測試申請不佔位，移除不算騰位。
    if (removedJoin?.status === "accepted" && !removedJoin.isTest) {
      await notifyWaitlistSpotAvailable(updated);
    }
    res.json({ event: updated });
    return;
  }
  const result =
    action === "accept" ? await acceptJoin(ev.id, joinId) : await declineJoin(ev.id, joinId);
  if (result.kind === "notfound") {
    res.status(404).json({ error: "join not found" });
    return;
  }
  if (result.kind === "full") {
    res.status(409).json({ error: "已額滿，無法再收", event: result.event });
    return;
  }
  if (result.kind !== "ok") {
    res.status(409).json({ error: "這筆申請已處理", event: result.event });
    return;
  }
  if (action === "accept") await notifyJoinAccepted(result.event, result.join);
  else await notifyJoinDeclined(result.event, result.join);
  res.json({ event: result.event, join: result.join });
});

// ── 主揪管理頁（殼） ────────────────────────────────────────────
// 頁面本身不含資料：載入後用既有 admin session 打 /api/auth/me 與
// /api/party-admin/*；未登入就顯示密碼表單（送 /api/auth/login）。
const ADMIN_PAGE = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>揪團管理｜不說小幫手</title>
<script>window.__PARTY_ADMIN__ = { liffId: "${(process.env.PARTY_LIFF_ID ?? "").trim()}" };</script>
<script src="https://static.line-scdn.net/liff/edge/2/sdk.js"></script>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #101418; color: #e8edf1; font-family: "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif; }
  .wrap { max-width: 640px; margin: 0 auto; padding: 20px 16px 48px; }
  h1 { font-size: 24px; margin-bottom: 16px; }
  h2 { font-size: 18px; margin: 22px 0 10px; }
  .card { background: #1a2129; border: 1px solid #2b3641; border-radius: 14px; padding: 16px; margin-bottom: 14px; }
  label { display: block; font-size: 14px; color: #9aa7b1; margin: 10px 0 4px; }
  input, select, textarea { width: 100%; min-height: 44px; background: #101418; border: 1px solid #2b3641; border-radius: 10px; color: #e8edf1; font-size: 16px; padding: 10px; }
  /* 日期/時間欄：點整欄跳原生 picker（JS 接 showPicker）；color-scheme 讓原生
     日曆/時鐘彈窗跟頁面一樣走深色、指示器圖示在深底上看得清。 */
  input[type="date"], input[type="time"], input[type="datetime-local"] { color-scheme: dark; cursor: pointer; }
  button.danger { background: #6b2737; color: #fff; }
  button { min-height: 44px; border: none; border-radius: 10px; background: #f5b942; color: #101418; font-size: 16px; font-weight: 700; padding: 0 18px; cursor: pointer; }
  button.sub { background: #39434e; color: #e8edf1; }
  .msg { margin-top: 10px; font-size: 14px; color: #f5b942; white-space: pre-wrap; word-break: break-all; }
  .ev-head { display: flex; justify-content: space-between; gap: 10px; align-items: baseline; }
  .ev-title { font-size: 18px; font-weight: 700; }
  .badge { font-size: 12px; padding: 3px 9px; border-radius: 999px; background: #2e7d4f; color: #fff; }
  .badge.closed { background: #6b2737; }
  .meta { color: #9aa7b1; font-size: 14px; margin: 6px 0; line-height: 1.7; }
  .names { font-size: 15px; line-height: 1.8; }
  .actions { margin-top: 10px; display: flex; gap: 8px; flex-wrap: wrap; }
  a { color: #f5b942; }
  .hidden { display: none; }
  /* v4 點選式開團 */
  .preview { display: flex; gap: 12px; background: #101418; border: 1px solid #2b3641; border-radius: 12px; padding: 12px; margin-bottom: 4px; }
  .pv-tile { flex: none; width: 92px; min-height: 92px; border-radius: 8px; display: flex; align-items: center; justify-content: center; text-align: center; font-weight: 700; font-size: 15px; padding: 6px; color: #fff; line-height: 1.4; background: #2b3641; }
  .pv-info { flex: 1; min-width: 0; }
  .pv-title { font-size: 19px; font-weight: 700; line-height: 1.35; }
  .pv-sub { color: #9aa7b1; font-size: 13px; margin: 2px 0 8px; }
  .pv-line { font-size: 14px; color: #9aa7b1; display: flex; justify-content: space-between; gap: 8px; margin-top: 4px; }
  .pv-need { color: #f5b942; font-weight: 700; flex: none; }
  .pv-badge { display: inline-block; background: #f5b942; color: #101418; font-size: 12.5px; font-weight: 800; padding: 2px 9px; border-radius: 999px; }
  .pv-del { background: none; border: none; color: #e05a6b; font-size: 12.5px; padding: 2px 0; cursor: pointer; text-decoration: underline; }
  .pastebox { margin-top: 14px; border-top: 1px dashed #2c313a; padding-top: 12px; }
  .draft { border: 1px solid #2c313a; border-radius: 10px; padding: 10px 12px; margin-top: 10px; }
  .draft .d-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
  .draft .d-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 10px; }
  .draft label { margin-top: 4px; }
  .sharebar { position: sticky; bottom: 12px; background: #1d2733; border: 1px solid #2c313a; border-radius: 12px; padding: 10px 12px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; z-index: 5; margin-top: 12px; }
  /* v47：站主定版——「LINE 群組」分享鈕一律 LINE 綠 #06C755（公開頁
     .bt.lgreen 早有，管理頁 sharebar 這顆漏了，他 2026-12-31 截圖指出） */
  #shareMultiLine { background: #06C755; color: #fff; }
  .needs-adj { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin: 8px 0 2px; color: #9fb0c3; font-size: 13.5px; }
  .needs-adj button { min-width: 36px; min-height: 36px; padding: 2px 8px; }
  .needs-adj b { min-width: 18px; text-align: center; color: #e8edf3; }
  .pick { display: inline-flex; align-items: center; min-width: 40px; min-height: 40px; }
  .pick input { width: 20px; height: 20px; accent-color: #e91e63; }
  .ev-more summary { cursor: pointer; color: #9fb0c3; padding: 8px 0; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 6px; }
  /* v19：目錄卡片牆（劇本 700+／密室 500+）包進有界捲動容器，搜尋框在
     容器外常駐；表單本體不再被整份目錄攤平撐長。 */
  #scriptGrid { max-height: 320px; overflow-y: auto; align-content: start; padding: 2px; }
  .tile { background: #101418; border: 2px solid #2b3641; border-radius: 12px; padding: 8px; cursor: pointer; position: relative; }
  .tile.sel { border-color: #f5b942; }
  .tile-cover { border-radius: 8px; min-height: 62px; display: flex; align-items: center; justify-content: center; text-align: center; font-weight: 700; font-size: 16px; padding: 8px; color: #fff; line-height: 1.35; }
  .tile-meta { color: #9aa7b1; font-size: 13px; margin-top: 6px; text-align: center; }
  .tile-del { position: absolute; top: 4px; right: 4px; width: 32px; min-height: 32px; padding: 0; background: #39434e; color: #e8edf1; border-radius: 8px; font-size: 13px; line-height: 1; }
  /* v19：開團選主題的「玩過」標（逃脫吧清單對名） */
  .tile-played { position: absolute; top: 4px; left: 4px; background: #2e7d4f; color: #fff; font-size: 12px; font-weight: 700; padding: 3px 9px; border-radius: 999px; z-index: 2; }
  /* v25：劇點「玩過」標（與逃脫吧標上下錯開、藍色區分來源） */
  .tile-played.spot { top: 32px; background: #1668a0; }
  .row2 { display: flex; gap: 10px; }
  .row2 > div { flex: 1; }
  .stepper { display: flex; align-items: center; gap: 10px; margin: 4px 0 8px; }
  .stepper .step { flex: none; width: 52px; min-height: 44px; font-size: 20px; padding: 0; }
  .stepper .step-val { flex: 1; text-align: center; font-size: 17px; font-weight: 700; }
  .checks { display: flex; gap: 22px; margin: 12px 0 2px; }
  .chk { display: flex; align-items: center; gap: 8px; font-size: 16px; color: #e8edf1; margin: 0; }
  .chk input { width: 24px; height: 24px; min-height: 24px; flex: none; }
  details.mini { margin: 12px 0; }
  details.mini summary { cursor: pointer; color: #9aa7b1; font-size: 14px; padding: 6px 0; }
  /* v19：「還差…」列改黏在開團表單卡片底部（sticky），不再用 fixed
     浮在目錄卡片牆中段；dock 本體已移進表單卡片內當最後一個元素。 */
  .dock { position: sticky; bottom: 0; margin: 16px -16px -16px; background: #1a2129; border-top: 1px solid #2b3641; border-radius: 0 0 14px 14px; padding: 10px 16px; display: flex; align-items: center; gap: 12px; z-index: 5; }
  .dock-missing { flex: 1; font-size: 14px; color: #9aa7b1; line-height: 1.5; }
  .dock button { min-height: 48px; flex: none; }
  .dock button:disabled { background: #39434e; color: #9aa7b1; cursor: default; }
  /* v5 地區動態：城市 chips、目錄彙總行、封面圖、場地管理列 */
  .chips { display: flex; gap: 8px; flex-wrap: wrap; margin: 6px 0 2px; }
  .chip { min-height: 40px; padding: 0 16px; border-radius: 999px; background: #101418; border: 1px solid #2b3641; color: #e8edf1; font-size: 15px; font-weight: 700; cursor: pointer; }
  .chip.sel { background: #f5b942; color: #101418; border-color: #f5b942; }
  .venue-btn { width: 100%; min-height: 48px; text-align: left; background: #101418; border: 1px solid #2b3641; border-radius: 10px; color: #e8edf1; font-size: 16px; padding: 10px 14px; cursor: pointer; }
  .venue-list { border: 1px solid #2b3641; border-radius: 10px; margin-top: 6px; max-height: 320px; overflow-y: auto; background: #101418; }
  .venue-group { padding: 10px 14px 4px; color: #9aa7b1; font-size: 13px; font-weight: 700; }
  .venue-row { display: block; width: 100%; text-align: left; background: none; border: none; border-bottom: 1px solid #1c242e; color: #e8edf1; font-size: 16px; padding: 12px 14px; cursor: pointer; }
  .venue-row.sel { color: #f5b942; font-weight: 700; }
  .summary-line { color: #f5b942; font-size: 14px; margin: 8px 0 2px; min-height: 20px; line-height: 1.5; }
  .tile-cover { position: relative; overflow: hidden; }
  .tile-cover img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .pv-tile { position: relative; overflow: hidden; }
  .pv-tile img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  /* v41：場地管理列專用 class——先前與選場地清單共用 .venue-row 造成
     CSS 雙定義互相覆蓋（v18 只修了 JS 側、這條漏網），改名分家。 */
  .venue-mrow { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 7px 0; border-bottom: 1px solid #232c36; font-size: 14px; }
  .venue-mrow button { min-height: 36px; padding: 0 12px; font-size: 13px; flex: none; }
</style>
</head>
<body>
<div class="wrap">
  <h1>揪團管理</h1>
  <div id="loginBox" class="card hidden">
    <label for="pw">管理密碼</label>
    <input id="pw" type="password" autocomplete="current-password">
    <div style="margin-top:12px"><button id="loginBtn">登入</button></div>
    <p class="msg" id="loginMsg"></p>
  </div>
  <div id="mainBox" class="hidden">
    <div class="card">
      <h2 style="margin-top:0">開新團</h2>
      <div class="preview">
        <div class="pv-tile" id="pvTile">劇本<img id="pvCover" class="hidden" alt="" onerror="this.classList.add('hidden')"></div>
        <div class="pv-info">
          <div class="pv-title" id="pvTitle">選一本劇本</div>
          <div class="pv-sub" id="pvSub">人數・類型</div>
          <div class="pv-line"><span id="pvWhen">日期</span></div>
          <div class="pv-line"><span id="pvPlace">地點</span><span class="pv-need" id="pvNeed">缺幾位</span></div>
          <div class="pv-line"><span id="pvSubsidy" class="pv-badge hidden"></span></div>
          <div class="pv-line"><button type="button" id="pvDelScript" class="pv-del hidden">從目錄刪除這本</button></div>
        </div>
      </div>
      <label>分類</label>
      <select id="fType"><option value="larp">劇本殺</option><option value="escape">密室逃脫</option><option value="other">其他局</option></select>
      <label>地區（選城市）</label>
      <select id="citySel"><option value="__none__">選擇地區</option></select>
      <p class="summary-line" id="catalogSummary"></p>
      <label id="scriptLabel">劇本（點一本，或打字搜尋）</label>
      <input id="sSearch" placeholder="打一兩個字找劇本">
      <label>類型</label>
      <select id="genreSel"><option value="">全部類型</option></select>
      <label>玩過篩選</label>
      <select id="playedSel"><option value="">未玩過</option><option value="only">只看玩過</option><option value="all">全部（含玩過）</option></select>
      <div class="grid" id="scriptGrid"></div>
      <div id="customTitleBox" class="hidden">
        <label id="customTitleLabel">自訂劇本名／標題</label><input id="fTitle" placeholder="例：無盡夏的謊言">
      </div>
      <details class="mini">
        <summary>管理劇本目錄（新增／刪除劇本）</summary>
        <label>劇本名</label><input id="nsName" placeholder="例：新劇本">
        <div class="row2">
          <div><label>人數</label><input id="nsPlayers" type="number" min="0" max="99" placeholder="例：6"></div>
          <div><label>類型</label><input id="nsGenres" placeholder="例：情感・歡樂"></div>
        </div>
        <div class="row2">
          <div><label>分類</label><select id="nsKind"><option value="larp">劇本殺</option><option value="escape">密室逃脫</option></select></div>
          <div><label>城市（可空＝不限地區）</label><input id="nsCity" placeholder="例：台北"></div>
        </div>
        <label>店家／工作室（可空）</label><input id="nsStudio" placeholder="例：謀殺衛斯理天祥館">
        <label>封面圖網址（可空，貼圖片網址即可）</label><input id="nsCover" placeholder="https://…">
        <div style="margin-top:10px"><button type="button" class="sub" id="nsAdd">新增到目錄</button></div>
        <p class="msg" id="nsMsg"></p>
        <p class="msg">刪除劇本：先點選該劇本，再按開團預覽區的「從目錄刪除這本」。</p>
      </details>
      <details class="mini">
        <summary>管理場地（新增／刪除場地）</summary>
        <label>場地名稱</label><input id="nvName" placeholder="例：某劇本殺店">
        <div class="row2">
          <div><label>城市</label><input id="nvCity" placeholder="例：台北"></div>
          <div><label>適用分類</label><select id="nvKind"><option value="larp">劇本殺</option><option value="escape">密室逃脫</option><option value="both">兩者皆可</option></select></div>
          <div><label>型態</label><select id="nvOrg"><option value="store">店家</option><option value="private">私團（自訂）</option></select></div>
        </div>
        <div class="row2">
          <div><label>行政區（可空）</label><input id="nvDistrict" placeholder="例：中山區"></div>
          <div><label>地址（可空）</label><input id="nvAddress" placeholder="例：天祥路 35 號 B1"></div>
        </div>
        <div style="margin-top:10px"><button type="button" class="sub" id="nvAdd">新增場地</button></div>
        <p class="msg" id="nvMsg"></p>
        <div id="nvList"></div>
      </details>
      <div class="row2">
        <div><label>日期</label><input id="fDate" type="date"></div>
        <div><label>時間</label><input id="fTime" type="time" step="900"></div>
      </div>
      <div class="checks">
        <label class="chk"><input type="checkbox" id="fDateTbd">日期待定</label>
        <label class="chk"><input type="checkbox" id="fTimeTbd">時間待定</label>
      </div>
      <div id="dateTextBox" class="hidden"><label>日期文字（會照這段顯示，例：六月假日晚上）</label><input id="fDateText" maxlength="30" placeholder="例：六月假日晚上"></div>
      <div id="timeTextBox" class="hidden"><label>時間文字（例：晚上七點左右）</label><input id="fTimeText" maxlength="30" placeholder="例：晚上七點左右"></div>
      <label>地點</label>
      <button type="button" id="fVenueBtn" class="venue-btn">選擇場地</button>
      <div id="venueList" class="venue-list hidden"></div>
      <div id="venueCustomBox" class="hidden">
        <label>私團名稱／自訂地點（會照這個名字顯示）</label><input id="fVenue" placeholder="例：阿明家私團">
      </div>
      <label id="capLabel">總名額（選劇本後自動帶入人數，可改）</label><input id="fCap" type="number" min="1" max="99" value="6">
      <label>缺幾位（用 + / − 調整）</label>
      <div class="stepper" data-need="needFemale"><button type="button" class="step minus">−</button><span class="step-val">缺 0 女</span><button type="button" class="step plus">＋</button></div>
      <div class="stepper" data-need="needMale"><button type="button" class="step minus">−</button><span class="step-val">缺 0 男</span><button type="button" class="step plus">＋</button></div>
      <div class="stepper" data-need="needAny"><button type="button" class="step minus">−</button><span class="step-val">不限 0 位</span><button type="button" class="step plus">＋</button></div>
      <div class="checks">
        <label class="chk"><input type="checkbox" id="fCross">可以反串</label>
        <label class="chk"><input type="checkbox" id="fBeginner">新手可</label>
        <label class="chk"><input type="checkbox" id="fBooked">場次已經訂好</label>
      </div>
      <label>指定角色（可以不填）</label><input id="fRole" placeholder="例：想玩醫生角">
      <label>每人費用（元，0 = 免費）</label><input id="fFee" type="number" min="0" value="0">
      <p id="feeHint" class="hint" hidden></p>
      <div class="checks"><label class="chk"><input type="checkbox" id="fSubsidyOn">主揪補貼</label></div>
      <div id="subsidyBox" class="hidden"><label>每人補貼金額（元）</label><input id="fSubsidyAmt" type="number" min="0" max="100000" placeholder="例：500"></div>
      <label>LINE 群組邀請連結（可以不填；被接受的成員會收到，也會在團頁看到加入按鈕）</label><input id="fGroupUrl" type="url" maxlength="500" placeholder="例：https://line.me/ti/g/xxxxxxxx">
      <details class="mini">
        <summary>說明・給成員的話</summary>
        <label>說明（公開，任何人都看得到）</label>
        <textarea id="fContact" rows="3" placeholder="例：加我 LINE：xxx／請提早 10 分鐘到"></textarea>
        <label>給成員的話（只有被你接受的成員在團頁看得到，例：群組連結、集合地點細節）</label>
        <textarea id="fMemberNote" rows="3" maxlength="500" placeholder="例：進群後請先改暱稱＋自我介紹"></textarea>
      </details>
      <label>主揪顯示名</label><input id="fHost" value="不說">
      <p class="msg" id="createMsg"></p>
      <div class="dock">
        <span class="dock-missing" id="dockMissing">還差：劇本、日期、時間、地點、缺幾位</span>
        <button id="createBtn" disabled>完成</button>
      </div>
      <div class="pastebox">
        <button type="button" class="sub" id="pasteToggle">📋 貼上揪團文一次開好幾團</button>
        <div id="pastePanel" class="hidden">
          <label>把揪團文貼在這裡（分類用上方選的；解析不到的欄位留空自己補，逐團可改）</label>
          <textarea id="pasteText" rows="8" placeholder="例：《龍宴》1/16 週六 10:00 地點：台北-宮月城 缺2女1男 費用 750 元"></textarea>
          <div style="margin-top:8px"><button type="button" class="sub" id="pasteParse">解析</button> <span class="msg" id="pasteMsg"></span></div>
          <div id="pasteDrafts"></div>
          <button type="button" class="hidden" id="pasteCreate" style="margin-top:10px">全部建立</button>
          <p class="msg" id="pasteResult"></p>
        </div>
      </div>
    </div>
    <h2>全部的團</h2>
    <div id="list"></div>
    <div id="shareBar" class="sharebar hidden">
      <span id="shareBarText">已選 0 團</span>
      <button type="button" class="sub" id="shareMultiText">複製文字</button>
      <button type="button" class="sub" id="shareMultiLine">LINE 群組</button>
      <button type="button" class="sub" id="shareMultiUrls">複製網址</button>
      <button type="button" class="sub" id="shareMultiClear">清除選取</button>
      <span class="msg" id="shareBarMsg"></span>
    </div>
    <h2>以前的團</h2>
    <div id="archiveList"><p class="meta">還沒有取消的團。</p></div>
    <h2>許願清單</h2>
    <div class="card">
      <p class="meta">訪客在揪團頁「許個願」留下的想玩主題（新到舊），開團時可參考。</p>
      <div id="wishList"><p class="meta">載入中…</p></div>
    </div>
    <h2>資料回報（劇本頁）</h2>
    <div class="card">
      <p class="meta">訪客在劇本／密室頁尾「資料有錯，回報」送出的內容（新到舊）。</p>
      <div id="reportList"><p class="meta">載入中…</p></div>
    </div>
    <h2>評論管理（劇本頁）</h2>
    <div class="card">
      <p class="meta">最近 100 筆。</p>
      <div id="commentList"><p class="meta">載入中…</p></div>
    </div>
    <h2>留言管理（團頁）</h2>
    <div class="card">
      <p class="meta">最近 100 筆；刪父留言會連同回覆刪除。</p>
      <div id="eventCommentList"><p class="meta">載入中…</p></div>
    </div>
    ${SPOT_UNMATCHED_HTML}
  </div>
</div>
<script>
(function () {
  var $ = function (id) { return document.getElementById(id); };
  function show(id) { $(id).classList.remove("hidden"); }
  function hide(id) { $(id).classList.add("hidden"); }
  // v29：今天（Asia/Taipei）的日期 key（YYYY-MM-DD）——日期欄下限與
  // 送出前「不可選過去日期」檢查共用（後端也會再驗一次）。
  function todayKey() {
    try {
      return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    } catch (e) {
      var d = new Date();
      return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    }
  }
  // 日期/時間欄改點選：點欄位任意位置就跳出原生日曆/時鐘點選（showPicker），
  // 不用打字；開團的 #fDate/#fTime 與清單卡的改時間 .act-time 都走這條委派。
  // 不支援 showPicker 的舊瀏覽器自動退回原生行為（點右側圖示開 picker）。
  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!t || t.tagName !== "INPUT") return;
    if (t.type !== "date" && t.type !== "time" && t.type !== "datetime-local") return;
    if (typeof t.showPicker === "function") { try { t.showPicker(); } catch (err) {} }
  });
  fetch("/api/auth/me").then(function (r) { return r.json(); }).then(function (me) {
    if (me && me.authenticated) {
      show("mainBox"); loadList(); loadReports(); loadWishes(); loadComments(); loadEventComments(); initCreate();
      // v26：/g 頁「複製成新的一團」帶 ?copy=<eventId> 進來 → 自動帶入
      var copyId = "";
      try { copyId = new URLSearchParams(location.search).get("copy") || ""; } catch (e) {}
      if (copyId) {
        fetch("/api/party-admin/events").then(function (r) { return r.json(); }).then(function (d) {
          var ev = (d.events || []).filter(function (e) { return e.id === copyId; })[0];
          if (ev) prefillFromEvent(ev);
          else $("createMsg").textContent = "找不到要複製的那一團（可能已被刪除）。";
        }).catch(function () {});
      }
    } else { show("loginBox"); }
  }).catch(function () { show("loginBox"); });
  $("loginBtn").addEventListener("click", function () {
    fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: $("pw").value }) })
      .then(function (r) { if (!r.ok) throw new Error("bad"); location.reload(); })
      .catch(function () { $("loginMsg").textContent = "密碼不對或登入失敗。"; });
  });
  // ── v4 點選式開團 ──────────────────────────────────────────
  var scripts = [];
  var selected = null; // {kind:"script", script:{...}} 或 {kind:"custom"}
  var needs = { needFemale: 0, needMale: 0, needAny: 0 };
  // ── v5 地區動態 ────────────────────────────────────────────
  var selCity = null; // null=未選地區；""=不限；"台北"=指定城市
  var eventCity = ""; // 送出用的城市（v18 去重複：原本「地區」選單與「城市」輸入欄各一份，改只留地區選單；選到帶城市的劇本/場地時以那邊為準）
  var citiesFromScripts = [];
  var citiesFromVenues = [];
  var venuesCache = [];
  var pendingStudio = ""; // 選到帶 studio 的劇本、等場地清單載完後自動帶入

  function tileColor(genres) {
    var g = genres || "";
    if (g.indexOf("推理") >= 0 || g.indexOf("還原") >= 0) return "#33526b";
    if (g.indexOf("情感") >= 0) return "#7a4a3a";
    if (g.indexOf("歡樂") >= 0) return "#8a6d2f";
    if (g.indexOf("恐怖") >= 0 || g.indexOf("驚悚") >= 0) return "#3d434e";
    if (g.indexOf("機制") >= 0 || g.indexOf("陣營") >= 0) return "#4a5d3a";
    return "#2b3641";
  }
  function scriptMeta(s) {
    var bits = [];
    if (s.players > 0) bits.push(s.players + (s.kind === "escape" ? " 人" : " 人本"));
    if (s.genres) bits.push(s.genres);
    if (s.studio) bits.push(s.studio);
    return bits.join("・");
  }
  function needSum() { return needs.needFemale + needs.needMale + needs.needAny; }
  function needTextClient(f, m, a, cross) {
    if (f + m + a <= 0) return "";
    var segs = [];
    if (f > 0) segs.push("缺 " + f + " 女");
    if (m > 0) segs.push(f > 0 ? m + " 男" : "缺 " + m + " 男");
    if (a > 0) segs.push("不限 " + a + " 位");
    if (cross) segs.push("可反串");
    return segs.join("・");
  }
  function currentTitle() {
    if (curKind() === "other") return $("fTitle").value.trim();
    if (selected && selected.kind === "script") return selected.script.name;
    if (selected && selected.kind === "custom") return $("fTitle").value.trim();
    return "";
  }
  // v17：分類/地區/類型改下拉選單（站主指示：不佔版面，推翻 v10 的
  // 點選清單）；選作品區文案跟著分類走（劇本殺=劇本、密室=主題），
  // 兩邊的已選狀態（選中作品/類型篩選/搜尋字/自訂名）分開
  // 存進 kindState，切換時存舊取新、不互相污染。
  function curKind() { return $("fType").value === "escape" ? "escape" : $("fType").value === "other" ? "other" : "larp"; }
  function kindNoun() { return curKind() === "escape" ? "主題" : curKind() === "other" ? "標題" : "劇本"; }
  var lastKind = "larp";
  var kindState = {
    larp: { selected: null, genre: "", q: "", customTitle: "" },
    escape: { selected: null, genre: "", q: "", customTitle: "" },
    other: { selected: null, genre: "", q: "", customTitle: "" }
  };
  function saveKindState(k) {
    var st = kindState[k];
    st.selected = selected; st.genre = selGenre; st.q = $("sSearch").value;
    st.customTitle = $("fTitle").value;
  }
  function restoreKindState(k) {
    var st = kindState[k];
    selected = st.selected; selGenre = st.genre;
    $("sSearch").value = st.q; $("fTitle").value = st.customTitle;
    if (selected && selected.kind === "custom") show("customTitleBox"); else hide("customTitleBox");
    if (selected && selected.kind === "script" && selected.script.players > 0) $("fCap").value = selected.script.players;
  }
  function applyKindWording() {
    var esc = curKind() === "escape";
    $("scriptLabel").textContent = esc ? "主題（點一款，或打字搜尋）" : "劇本（點一本，或打字搜尋）";
    $("sSearch").placeholder = esc ? "打一兩個字找主題" : "打一兩個字找劇本";
    $("customTitleLabel").textContent = esc ? "自訂主題名／標題" : "自訂劇本名／標題";
    $("capLabel").textContent = esc ? "總名額（選主題後自動帶入人數，可改）" : "總名額（選劇本後自動帶入人數，可改）";
  }
  function detailsBySummary(text) {
    var found = null;
    document.querySelectorAll("details.mini").forEach(function (d) {
      var s = d.querySelector("summary");
      if (s && s.textContent.indexOf(text) >= 0) found = d;
    });
    return found;
  }
  // v66：其他局——不綁目錄/店家：藏起劇本挑選整區與場地挑選鈕，
  // 標題走 fTitle 自由填、地點走自訂地點欄（venueChoice=__custom__）。
  function applyTypeUi() {
    var other = curKind() === "other";
    ["scriptLabel", "sSearch", "scriptGrid", "catalogSummary"].forEach(function (id) {
      var e = $(id); if (e) e.classList.toggle("hidden", other);
    });
    ["genreSel", "playedSel"].forEach(function (id) {
      var e = $(id); if (!e) return;
      if (e.previousElementSibling) e.previousElementSibling.classList.toggle("hidden", other);
      e.classList.toggle("hidden", other);
    });
    var catDetails = detailsBySummary("管理劇本目錄");
    if (catDetails) catDetails.classList.toggle("hidden", other);
    if (other) {
      show("customTitleBox");
      $("customTitleLabel").textContent = "活動標題";
      $("fTitle").placeholder = "例：週六晚上桌遊局";
      $("fVenueBtn").classList.add("hidden");
      $("venueList").classList.add("hidden");
      venueChoice = "__custom__";
      show("venueCustomBox");
    } else {
      $("fVenueBtn").classList.remove("hidden");
      applyKindWording();
    }
  }
  function fillSelect(sel, defs, want) {
    sel.innerHTML = "";
    defs.forEach(function (d) {
      var o = document.createElement("option");
      o.value = d.v; o.textContent = d.label;
      sel.appendChild(o);
    });
    sel.value = defs.some(function (d) { return d.v === want; }) ? want : "";
    return sel.value;
  }
  var venueChoice = "";
  var copyCover = ""; // v26：複製開團帶入的封面（改選劇本後失效）
  var copySubsidy = ""; // v26：複製帶入的文字型補貼（手改補貼欄後失效）
  var pendingCopyVenue = ""; // v26：複製帶入的地點，等場地清單載完套用
  function currentVenue() {
    if (venueChoice === "__custom__") return $("fVenue").value.trim();
    return venueChoice;
  }
  function pickVenue(name, city) {
    venueChoice = name;
    $("fVenueBtn").textContent = name === "__custom__" ? "自訂（私團）" : name || "選擇場地";
    if (name === "__custom__") { show("venueCustomBox"); }
    else {
      hide("venueCustomBox");
      if (city) eventCity = city;
    }
    $("venueList").classList.add("hidden");
    renderVenueList();
    refresh();
  }
  function renderVenueList() {
    var box = $("venueList");
    if (!box) return;
    box.innerHTML = "";
    [["store", "店家"], ["private", "私團"]].forEach(function (pair) {
      var rows = venuesCache.filter(function (v) { return (v.orgType === "private" ? "private" : "store") === pair[0]; });
      if (!rows.length) return;
      var h = document.createElement("div");
      h.className = "venue-group";
      h.textContent = pair[1];
      box.appendChild(h);
      rows.forEach(function (v) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "venue-row" + (venueChoice === v.name ? " sel" : "");
        b.textContent = v.name;
        b.addEventListener("click", function () { pickVenue(v.name, v.city || ""); });
        box.appendChild(b);
      });
    });
    var bc = document.createElement("button");
    bc.type = "button";
    bc.className = "venue-row" + (venueChoice === "__custom__" ? " sel" : "");
    bc.textContent = "自訂（私團）…";
    bc.addEventListener("click", function () { pickVenue("__custom__", ""); });
    box.appendChild(bc);
  }
  var selGenre = "";
  // v17：類型改下拉——選項由目前分類目錄的 genres 即時彙總（劇本殺與
  // 密室各用各的目錄，不共用一面類型牆）。v18 去重複：原本另有一個
  // 「主要類型」select 與此共用同一份清單（畫面兩個類型欄、且其值未
  // 進送出 body），已移除，只留這個篩選用的。
  function buildGenreOptions() {
    var seen = [];
    scripts.forEach(function (sc) {
      (sc.genres || "").split(/[・、,\/／\s]+/).forEach(function (g) {
        if (g && seen.indexOf(g) < 0) seen.push(g);
      });
    });
    var defs = seen.map(function (g) { return { v: g, label: g }; });
    selGenre = fillSelect($("genreSel"), [{ v: "", label: "全部類型" }].concat(defs), selGenre);
  }
  function renderGrid() {
    var q = $("sSearch").value.trim();
    var grid = $("scriptGrid");
    grid.innerHTML = "";
    var shown = 0;
    scripts.forEach(function (s) {
      if (selGenre && (s.genres || "").split(/[・、,\/／\s]+/).indexOf(selGenre) < 0) return;
      if (q && s.name.indexOf(q) < 0 && (s.genres || "").indexOf(q) < 0) return;
      // v38：預設模式下玩過的已由 server 端排除；v46 切到只看玩過／
      // 全部模式時玩過的會進來，靠下方徽章區分。
      if (shown >= 120) return; // 目錄可達數百筆，先渲染前 120 格，搜尋縮小範圍
      shown++;
      var tile = document.createElement("div");
      tile.className = "tile" + (selected && selected.kind === "script" && selected.script.id === s.id ? " sel" : "");
      var cover = document.createElement("div");
      cover.className = "tile-cover";
      cover.style.background = tileColor(s.genres);
      cover.textContent = s.name;
      if (s.coverUrl) {
        var img = document.createElement("img");
        img.src = s.coverUrl;
        img.alt = "";
        img.loading = "lazy";
        img.addEventListener("error", function () { img.remove(); });
        cover.appendChild(img);
      }
      // v46：玩過徽章（.tile-played 樣式 v19 就有，v38 移除產生端、
      // v46 隨玩過篩選加回；徽章掛在 tile 上、壓在封面左上角）
      if (s.played) {
        var pb = document.createElement("span");
        pb.className = "tile-played"; pb.textContent = "逃脫吧玩過";
        tile.appendChild(pb);
      }
      if (s.spotPlayed) {
        var sb2 = document.createElement("span");
        sb2.className = "tile-played spot"; sb2.textContent = "劇點玩過";
        tile.appendChild(sb2);
      }
      var meta = document.createElement("div");
      meta.className = "tile-meta";
      meta.textContent = scriptMeta(s) || kindNoun();
      // v49：格子上不再放 ✕ 刪除鈕——選本時誤觸格角就會跳刪除確認
      // （站主 2026-12-31 錄影實證，差點刪掉《LIFE AGAIN 歸書》）。
      // 刪除改到開團預覽區的「從目錄刪除這本」（refresh 切換顯示）。
      tile.addEventListener("click", function () { selectScript(s); });
      tile.appendChild(cover);
      tile.appendChild(meta);
      grid.appendChild(tile);
    });
    var ct = document.createElement("div");
    ct.className = "tile" + (selected && selected.kind === "custom" ? " sel" : "");
    var cc = document.createElement("div");
    cc.className = "tile-cover";
    cc.style.background = "#2b3641";
    cc.textContent = "＋ 自訂" + kindNoun();
    var cm = document.createElement("div");
    cm.className = "tile-meta";
    cm.textContent = "目錄裡沒有的自己填";
    ct.addEventListener("click", function () {
      selected = { kind: "custom" };
      show("customTitleBox");
      autoFee();
      renderGrid(); refresh();
    });
    ct.appendChild(cc);
    ct.appendChild(cm);
    grid.appendChild(ct);
  }
  // v53：依總人數從逃脫吧價格參考自動帶每人費用（級距優先、再單一價；
  // 只有整場價不自動帶）。選主題與改總名額時觸發，手動改費用後不再
  // 覆蓋（除非又改人數或重選主題）。
  function feeForPeople(info, people) {
    if (!info || !people) return null;
    var tiers = info.tiers || [];
    for (var i = 0; i < tiers.length; i++) {
      if (people >= tiers[i].min && people <= tiers[i].max) return tiers[i].perPerson;
    }
    return (info.flatPerPerson === null || info.flatPerPerson === undefined) ? null : info.flatPerPerson;
  }
  function priceHintText(info) {
    if (!info) return "";
    var parts = [];
    (info.tiers || []).forEach(function (t) { parts.push((t.min === t.max ? t.min + " 人" : t.min + "–" + t.max + " 人") + " 每人 " + t.perPerson + " 元"); });
    if (info.flatPerPerson !== null && info.flatPerPerson !== undefined) parts.push("每人 " + info.flatPerPerson + " 元");
    (info.perSession || []).forEach(function (s) { parts.push(s.label + " " + s.amount + " 元／" + s.unit); });
    return parts.join("・");
  }
  function autoFee() {
    var hint = $("feeHint");
    if (!selected || selected.kind !== "script" || !selected.script.priceInfo) { hint.hidden = true; return; }
    var info = selected.script.priceInfo;
    var txt = priceHintText(info);
    var fee = feeForPeople(info, Number($("fCap").value || 0));
    if (fee !== null) $("fFee").value = fee;
    hint.textContent = txt ? ("價格參考（逃脫吧）：" + txt + (fee !== null ? "——已依人數自動帶入，可再改" : "——此人數無每人價，請手動填")) : "";
    hint.hidden = !txt;
  }
  function selectScript(s) {
    selected = { kind: "script", script: s };
    copyCover = "";
    hide("customTitleBox");
    if (s.players > 0) $("fCap").value = s.players;
    autoFee();
    // v5：劇本帶城市 → 地區跟著切（目錄與場地重新抓）；帶 studio →
    // 場地清單就緒後自動帶入地點。
    if (s.city && s.city !== selCity) {
      selCity = s.city;
      eventCity = s.city;
      pendingStudio = s.studio || "";
      renderCityOptions();
      loadCatalog();
      loadVenues();
    } else if (s.studio) {
      pendingStudio = s.studio;
      applyStudioVenue();
    }
    renderGrid(); refresh();
  }
  // v5：把 pendingStudio 帶進地點欄：下拉有同名場地就選它，沒有就切
  // 自訂並填名（站主可再改）。
  function applyStudioVenue() {
    if (!pendingStudio) return;
    var studio = pendingStudio;
    pendingStudio = "";
    var hit = null;
    venuesCache.forEach(function (v) { if (v.name === studio) hit = v; });
    if (hit) { pickVenue(hit.name, hit.city || ""); return; }
    pickVenue("__custom__", "");
    $("fVenue").value = studio;
    refresh();
  }
  // v17：地區改下拉選單；selCity 語意不變（null=未選、""=不限、
  // 其餘=城市名），select 用 "__none__" 代表未選。
  function renderCityOptions() {
    var sel = $("citySel");
    if (!sel) return;
    var cities = [];
    citiesFromScripts.concat(citiesFromVenues).forEach(function (c) {
      if (c && cities.indexOf(c) < 0) cities.push(c);
    });
    if (selCity && cities.indexOf(selCity) < 0) cities.push(selCity);
    sel.innerHTML = "";
    var o0 = document.createElement("option");
    o0.value = "__none__"; o0.textContent = "選擇地區";
    sel.appendChild(o0);
    var o1 = document.createElement("option");
    o1.value = ""; o1.textContent = "不限";
    sel.appendChild(o1);
    cities.forEach(function (c) {
      var o = document.createElement("option");
      o.value = c; o.textContent = c;
      sel.appendChild(o);
    });
    sel.value = selCity === null ? "__none__" : selCity;
  }
  function renderSummary(summary) {
    var kind = $("fType").value;
    var cityLabel = selCity === null ? "全部地區" : selCity === "" ? "不限地區" : selCity;
    var text;
    if (!summary) text = "";
    else if (kind === "escape") text = cityLabel + " · 密室：" + summary.studioCount + " 家工作室 · " + summary.scriptCount + " 個主題";
    else text = cityLabel + " · 劇本殺：" + summary.studioCount + " 家店 · " + summary.scriptCount + " 本劇本";
    // v38：玩過的已由 server 端排除（不在目錄資料裡），彙總行告知藏了幾本
    // v46：玩過篩選可切換——only/all 時改顯示對應說明。
    var pm = $("playedSel") ? $("playedSel").value : "";
    if (pm === "only") text += "（只看玩過）";
    else if (pm === "all") text += summary.playedHidden ? "（全部顯示，含玩過的 " + summary.playedHidden + " 本）" : "（全部顯示）";
    else if (summary.playedHidden) text += "（玩過的 " + summary.playedHidden + " 本已隱藏）";
    $("catalogSummary").textContent = text;
  }
  function catalogQuery() {
    var q = "?kind=" + encodeURIComponent($("fType").value);
    if (selCity) q += "&city=" + encodeURIComponent(selCity);
    var pm = $("playedSel") ? $("playedSel").value : "";
    if (pm) q += "&played=" + encodeURIComponent(pm);
    return q;
  }
  function loadCatalog() {
    // v66：其他局不綁目錄，不抓劇本（kind=other 後端也沒有目錄）。
    if (curKind() === "other") { scripts = []; renderGrid(); refresh(); return; }
    fetch("/api/party-admin/scripts" + catalogQuery()).then(function (r) { return r.json(); }).then(function (data) {
      scripts = data.scripts || [];
      citiesFromScripts = data.cities || [];
      renderCityOptions();
      renderSummary(data.summary);
      buildGenreOptions();
      renderGrid(); refresh();
    }).catch(function () {});
  }
  function loadVenues() {
    // v66：其他局用地點自由填，不抓場地目錄（避免 kind=other 回空清掉快取）。
    if (curKind() === "other") { renderVenueList(); return; }
    fetch("/api/party-admin/venues" + catalogQuery()).then(function (r) { return r.json(); }).then(function (data) {
      venuesCache = data.venues || [];
      citiesFromVenues = data.cities || [];
      renderCityOptions();
      if (venueChoice && venueChoice !== "__custom__" && !venuesCache.some(function (v) { return v.name === venueChoice; })) {
        venueChoice = "";
        $("fVenueBtn").textContent = "選擇場地";
      }
      renderVenueList();
      renderVenueManageList();
      applyStudioVenue();
      if (pendingCopyVenue) {
        var vn2 = pendingCopyVenue; pendingCopyVenue = "";
        var hit2 = null;
        venuesCache.forEach(function (v) { if (v.name === vn2) hit2 = v; });
        if (hit2) pickVenue(hit2.name, hit2.city || "");
        else { pickVenue("__custom__", ""); $("fVenue").value = vn2; refresh(); }
      }
      refresh();
    }).catch(function () {});
  }
  function renderVenueManageList() {
    var box = $("nvList");
    if (!box) return;
    box.innerHTML = "";
    venuesCache.forEach(function (v) {
      var row = document.createElement("div");
      row.className = "venue-mrow";
      var label = document.createElement("span");
      var kindLabel = v.kind === "escape" ? "密室" : v.kind === "both" ? "兩者" : "劇本殺";
      label.textContent = v.name + "（" + v.city + "・" + kindLabel + (v.source ? "・來源：" + v.source : "") + "）";
      var del = document.createElement("button");
      del.type = "button";
      del.className = "sub";
      del.textContent = "刪除";
      del.addEventListener("click", function () {
        if (!confirm("要把場地「" + v.name + "」刪除嗎？")) return;
        fetch("/api/party-admin/venues/" + v.id, { method: "DELETE" }).then(function () { loadVenues(); });
      });
      row.appendChild(label);
      row.appendChild(del);
      box.appendChild(row);
    });
  }
  // v51：兩段式確認（取代原生 confirm()）：第一次點按鈕變「確定刪除？
  // （無法復原）」，3 秒內再點一次才執行。原生 confirm 在自動化操作與
  // 部分 webview 會被自動取消（2026-12-31 刪重複《第九夜》實證卡住），
  // 改成頁面內兩段式，站主本人操作也更清楚。
  function armConfirm(btn, label, fn) {
    if (btn.dataset.armed) { btn.dataset.armed = ""; fn(); return; }
    btn.dataset.armed = "1";
    var old = btn.textContent;
    btn.textContent = label;
    setTimeout(function () { btn.dataset.armed = ""; btn.textContent = old; }, 3000);
  }
  function refresh() {
    var title = currentTitle();
    var genreText = "";
    if (selected && selected.kind === "script") genreText = scriptMeta(selected.script);
    else genreText = [$("fCap").value ? $("fCap").value + (curKind() === "larp" ? " 人本" : " 人") : "", selGenre].filter(Boolean).join("・");
    $("pvTile").childNodes[0].textContent = title || kindNoun();
    $("pvTile").style.background = tileColor(selected && selected.kind === "script" ? selected.script.genres : selGenre);
    var pvImg = $("pvCover");
    var coverUrl = selected && selected.kind === "script" ? selected.script.coverUrl || "" : "";
    if (coverUrl) { pvImg.src = coverUrl; pvImg.classList.remove("hidden"); }
    else { pvImg.removeAttribute("src"); pvImg.classList.add("hidden"); }
    $("pvTitle").textContent = title ? "《" + title + "》" : (curKind() === "escape" ? "選一款主題" : curKind() === "other" ? "輸入活動標題" : "選一本劇本");
    $("pvSub").textContent = genreText || "人數・類型";
    var whenText = "日期";
    if ($("fDateTbd").checked) {
      whenText = $("fDateText").value.trim() || "日期待定";
      if (!$("fTimeTbd").checked && $("fTime").value) whenText += " " + $("fTime").value;
      if ($("fTimeTbd").checked) whenText += " " + ($("fTimeText").value.trim() || "時間待定");
    } else if ($("fDate").value || $("fTime").value || $("fTimeTbd").checked) {
      var dp = $("fDate").value ? $("fDate").value.split("-") : [];
      whenText = (dp.length === 3 ? Number(dp[1]) + "/" + Number(dp[2]) : "日期") + " " + ($("fTimeTbd").checked ? ($("fTimeText").value.trim() || "時間待定") : ($("fTime").value || "時間"));
    }
    $("pvWhen").textContent = whenText;
    $("pvPlace").textContent = currentVenue() || "地點";
    var subAmt = Math.floor(Number($("fSubsidyAmt").value || 0));
    if ($("fSubsidyOn").checked && subAmt > 0) {
      $("pvSubsidy").textContent = "↓補貼 " + subAmt.toLocaleString("zh-Hant") + " 元";
      $("pvSubsidy").classList.remove("hidden");
    } else {
      $("pvSubsidy").classList.add("hidden");
    }
    // v49：刪除鈕只在已選了目錄劇本時出現（自訂標題沒有目錄可刪）
    if (selected && selected.kind === "script") $("pvDelScript").classList.remove("hidden");
    else $("pvDelScript").classList.add("hidden");
    var nt = needTextClient(needs.needFemale, needs.needMale, needs.needAny, $("fCross").checked);
    $("pvNeed").textContent = nt || "缺幾位";
    var missing = [];
    if (!title) missing.push(kindNoun());
    if (selCity === null) missing.push("地區");
    // v66：日期待定只要勾了就好，文字可空（送出時自動補「日期待定」，
    // 對照 que1go 的待定選項，不必自己想一段文字）。
    if (!$("fDateTbd").checked && !$("fDate").value) missing.push("日期");
    if (!$("fDateTbd").checked && !$("fTimeTbd").checked && !$("fTime").value) missing.push("時間");
    if ($("fTimeTbd").checked && !$("fTimeText").value.trim()) missing.push("時間文字");
    if (!currentVenue()) missing.push("地點");
    if (needSum() <= 0) missing.push("缺幾位");
    $("dockMissing").textContent = missing.length ? "還差：" + missing.join("、") : "都填好了，可以開團";
    $("createBtn").disabled = missing.length > 0;
  }
  function loadScripts() { loadCatalog(); }
  function initCreate() {
    applyKindWording();
    applyTypeUi();
    loadCatalog();
    loadVenues();
    // v29：日期欄下限設今天，日曆直接翻不到過去（後端仍會再驗）。
    $("fDate").min = todayKey();
    // v17：分類切換——先存舊分類的已選狀態、換文案、再取新分類的
    // 狀態；目錄與場地照新分類重新抓（kind 參數本來就有）。
    $("fType").addEventListener("change", function () {
      saveKindState(lastKind);
      lastKind = curKind();
      applyKindWording();
      restoreKindState(lastKind);
      applyTypeUi();
      loadCatalog();
      loadVenues();
      refresh();
    });
    $("citySel").addEventListener("change", function () {
      var v = this.value;
      selCity = v === "__none__" ? null : v;
      if (selCity !== null) eventCity = selCity;
      loadCatalog();
      loadVenues();
      refresh();
    });
    $("genreSel").addEventListener("change", function () {
      selGenre = this.value;
      renderGrid();
    });
    // v46：玩過篩選切換 → 重新跟 server 要目錄（玩過的本不在預設資料裡）
    $("playedSel").addEventListener("change", function () {
      selected = null;
      loadCatalog();
    });
    $("fVenueBtn").addEventListener("click", function () {
      $("venueList").classList.toggle("hidden");
    });
    $("sSearch").addEventListener("input", renderGrid);
    $("fTitle").addEventListener("input", refresh);
    $("fCap").addEventListener("input", autoFee);
    ["fDate", "fTime", "fCap", "fVenue", "fDateText", "fTimeText"].forEach(function (id) {
      $(id).addEventListener("input", refresh);
      $(id).addEventListener("change", refresh);
    });
    $("fDateTbd").addEventListener("change", function () {
      $("dateTextBox").classList.toggle("hidden", !this.checked);
      $("fDate").disabled = this.checked;
      refresh();
    });
    $("fTimeTbd").addEventListener("change", function () {
      $("timeTextBox").classList.toggle("hidden", !this.checked);
      $("fTime").disabled = this.checked;
      refresh();
    });
    $("fSubsidyOn").addEventListener("change", function () {
      copySubsidy = "";
      $("subsidyBox").classList.toggle("hidden", !this.checked);
      refresh();
    });
    $("fSubsidyAmt").addEventListener("input", function () { copySubsidy = ""; refresh(); });
    $("fCross").addEventListener("change", refresh);
    document.querySelectorAll(".stepper").forEach(function (row) {
      var key = row.getAttribute("data-need");
      var val = row.querySelector(".step-val");
      function label() {
        if (key === "needFemale") return "缺 " + needs[key] + " 女";
        if (key === "needMale") return "缺 " + needs[key] + " 男";
        return "不限 " + needs[key] + " 位";
      }
      row._syncLabel = function () { val.textContent = label(); };
      row.querySelector(".minus").addEventListener("click", function () {
        needs[key] = Math.max(0, needs[key] - 1); val.textContent = label(); refresh();
      });
      row.querySelector(".plus").addEventListener("click", function () {
        needs[key] = Math.min(99, needs[key] + 1); val.textContent = label(); refresh();
      });
    });
    // v49：從目錄刪除目前選中的劇本（取代舊的格角 ✕ 誤觸設計）
    $("pvDelScript").addEventListener("click", function () {
      if (!selected || selected.kind !== "script") return;
      var s = selected.script;
      if (!confirm("要把《" + s.name + "》從目錄刪除嗎？")) return;
      fetch("/api/party-admin/scripts/" + s.id, { method: "DELETE" }).then(function () {
        selected = null;
        loadScripts();
        refresh();
      });
    });
    $("nsAdd").addEventListener("click", function () {
      var body = { name: $("nsName").value, players: Number($("nsPlayers").value || 0), genres: $("nsGenres").value, kind: $("nsKind").value, city: $("nsCity").value, studio: $("nsStudio").value, coverUrl: $("nsCover").value };
      fetch("/api/party-admin/scripts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
        .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, b: b }; }); })
        .then(function (res) {
          if (!res.ok) { $("nsMsg").textContent = "新增失敗：" + (res.b.error || ""); return; }
          $("nsMsg").textContent = "已新增《" + res.b.script.name + "》到目錄。";
          $("nsName").value = ""; $("nsPlayers").value = ""; $("nsGenres").value = ""; $("nsCity").value = ""; $("nsStudio").value = ""; $("nsCover").value = "";
          loadCatalog();
        }).catch(function () { $("nsMsg").textContent = "新增失敗：網路不穩。"; });
    });
    $("nvAdd").addEventListener("click", function () {
      var body = { name: $("nvName").value, city: $("nvCity").value, kind: $("nvKind").value, district: $("nvDistrict").value, address: $("nvAddress").value, orgType: $("nvOrg").value };
      fetch("/api/party-admin/venues", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
        .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, b: b }; }); })
        .then(function (res) {
          if (!res.ok) { $("nvMsg").textContent = "新增失敗：" + (res.b.error || ""); return; }
          $("nvMsg").textContent = "已新增場地「" + res.b.venue.name + "」。";
          $("nvName").value = ""; $("nvCity").value = ""; $("nvDistrict").value = ""; $("nvAddress").value = "";
          loadVenues();
        }).catch(function () { $("nvMsg").textContent = "新增失敗：網路不穩。"; });
    });
    refresh();
  }
  $("createBtn").addEventListener("click", function () {
    // v50：送出中鎖住按鈕，防慢網路下重複點按開出兩團（《第九夜》實例）
    if ($("createBtn").disabled) return;
    var dateTbd = $("fDateTbd").checked;
    var timeTbd = $("fTimeTbd").checked;
    // v29：有填日期就不准是過去（日期待定不在此擋）；後端也會再驗。
    if (!dateTbd && $("fDate").value && $("fDate").value < todayKey()) {
      $("createMsg").textContent = "日期不能選過去的日期，請選今天或之後的日期（日期未定的話請勾「日期待定」）。";
      return;
    }
    // 時間待定但有日期：startsAt 用當天 19:00 當錨點（顯示走 timeText）。
    var when = 0;
    if (!dateTbd && $("fDate").value) {
      when = new Date($("fDate").value + "T" + (timeTbd ? "19:00" : ($("fTime").value || "19:00"))).getTime();
    }
    var total = Number($("fCap").value || 0);
    var sum = needSum();
    var body = { type: $("fType").value, title: currentTitle(), startsAt: when, dateText: dateTbd ? ($("fDateText").value.trim() || "日期待定") : "", dateTbd: dateTbd, timeText: timeTbd ? $("fTimeText").value.trim() : "", city: eventCity, venue: currentVenue(), fee: Number($("fFee").value || 0), subsidy: ($("fSubsidyOn").checked && Math.floor(Number($("fSubsidyAmt").value || 0)) > 0) ? String(Math.floor(Number($("fSubsidyAmt").value))) : copySubsidy, groupUrl: $("fGroupUrl").value, seatsTotal: total, seatsTaken: Math.max(0, total - sum), needMale: needs.needMale, needFemale: needs.needFemale, needAny: needs.needAny, canCrossdress: $("fCross").checked, beginnerOk: $("fBeginner").checked, booked: $("fBooked").checked, roleNote: $("fRole").value, contactNote: $("fContact").value, memberNote: $("fMemberNote").value, hostName: $("fHost").value, coverUrl: selected && selected.kind === "script" ? selected.script.coverUrl || "" : (copyCover || "") };
    $("createBtn").disabled = true;
    $("createBtn").textContent = "建立中…";
    fetch("/api/party-admin/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, b: b }; }); })
      .then(function (res) {
        if (!res.ok) { $("createMsg").textContent = "建立失敗：" + (res.b.error || ""); return; }
        var url = location.origin + "/g/" + res.b.event.code;
        $("createMsg").textContent = "已建立！把這條連結貼到 LINE 群組：\\n" + url;
        loadList();
      }).catch(function () { $("createMsg").textContent = "建立失敗：網路不穩。"; })
      .then(function () { $("createBtn").textContent = "完成"; refresh(); });
    // ── v26：貼上揪團文一次開好幾團 ──
    var pasteDraftsData = [];
    function pad2(n) { return String(n).padStart(2, "0"); }
    $("pasteToggle").addEventListener("click", function () { $("pastePanel").classList.toggle("hidden"); });
    $("pasteParse").addEventListener("click", function () {
      var text = $("pasteText").value;
      if (!text.trim()) { $("pasteMsg").textContent = "先貼上揪團文。"; return; }
      $("pasteMsg").textContent = "解析中…";
      fetch("/api/party-admin/events/paste", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: text }) })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d.drafts) { $("pasteMsg").textContent = (d && d.error) || "解析失敗"; return; }
          pasteDraftsData = d.drafts;
          renderPasteDrafts();
          $("pasteMsg").textContent = "解析出 " + d.drafts.length + " 團草稿，逐團確認後按「全部建立」。";
        }).catch(function () { $("pasteMsg").textContent = "解析失敗，請再試一次。"; });
    });
    function renderPasteDrafts() {
      var box = $("pasteDrafts"); box.innerHTML = "";
      pasteDraftsData.forEach(function (dr, i) {
        var div = document.createElement("div"); div.className = "draft";
        var dtVal = "";
        if (dr.startsAt) { var dt = new Date(dr.startsAt); dtVal = dt.getFullYear() + "-" + pad2(dt.getMonth() + 1) + "-" + pad2(dt.getDate()) + "T" + pad2(dt.getHours()) + ":" + pad2(dt.getMinutes()); }
        div.innerHTML =
          "<div class='d-head'><b>草稿 " + (i + 1) + "</b><button type='button' class='danger' data-rm='" + i + "'>移除</button></div>" +
          "<div class='d-grid'>" +
          "<div><label>劇名</label><input data-i='" + i + "' data-k='title' value=''></div>" +
          "<div><label>日期時間（沒選＝用右邊待定文字）</label><input type='datetime-local' min='" + todayKey() + "T00:00' data-i='" + i + "' data-k='dt' value='" + dtVal + "'></div>" +
          "<div><label>日期待定文字</label><input data-i='" + i + "' data-k='dateText' placeholder='例：六月假日'></div>" +
          "<div><label>地點（店名）</label><input data-i='" + i + "' data-k='venue'></div>" +
          "<div><label>城市</label><input data-i='" + i + "' data-k='city'></div>" +
          "<div><label>團人數（0＝自動）</label><input type='number' min='0' max='30' data-i='" + i + "' data-k='seatsTotal'></div>" +
          "<div><label>缺女</label><input type='number' min='0' max='20' data-i='" + i + "' data-k='needFemale'></div>" +
          "<div><label>缺男</label><input type='number' min='0' max='20' data-i='" + i + "' data-k='needMale'></div>" +
          "<div><label>缺不限</label><input type='number' min='0' max='20' data-i='" + i + "' data-k='needAny'></div>" +
          "<div><label>費用</label><input type='number' min='0' max='100000' data-i='" + i + "' data-k='fee'></div>" +
          "</div>";
        box.appendChild(div);
        div.querySelectorAll("input").forEach(function (inp) {
          var k = inp.getAttribute("data-k");
          if (k === "title") inp.value = dr.title || "";
          else if (k === "dateText") inp.value = dr.dateText || "";
          else if (k === "venue") inp.value = dr.venue || "";
          else if (k === "city") inp.value = dr.city || "";
          else if (k === "seatsTotal") inp.value = dr.seatsTotal || 0;
          else if (k === "needFemale") inp.value = dr.needFemale || 0;
          else if (k === "needMale") inp.value = dr.needMale || 0;
          else if (k === "needAny") inp.value = dr.needAny || 0;
          else if (k === "fee") inp.value = dr.fee || 0;
          inp.addEventListener("input", function () {
            var idx = Number(inp.getAttribute("data-i")); var key = inp.getAttribute("data-k"); var cur = pasteDraftsData[idx]; if (!cur) return;
            if (key === "dt") cur.startsAt = inp.value ? new Date(inp.value).getTime() : null;
            else if (key === "title" || key === "dateText" || key === "venue" || key === "city") cur[key] = inp.value;
            else cur[key] = Math.max(0, Math.floor(Number(inp.value || 0)));
          });
        });
        var rm = div.querySelector("[data-rm]");
        rm.addEventListener("click", function () { pasteDraftsData.splice(i, 1); renderPasteDrafts(); });
      });
      $("pasteCreate").classList.toggle("hidden", pasteDraftsData.length === 0);
    }
    $("pasteCreate").addEventListener("click", function () {
      var events = pasteDraftsData.map(function (dr) {
        var needSum = (dr.needFemale || 0) + (dr.needMale || 0) + (dr.needAny || 0);
        return {
          type: curKind(), title: dr.title, startsAt: dr.startsAt || 0,
          dateText: dr.startsAt ? "" : (dr.dateText || ""), timeText: dr.startsAt ? "" : (dr.timeText || ""),
          city: dr.city || "", venue: dr.venue || "",
          seatsTotal: dr.seatsTotal || (needSum > 0 ? needSum + 3 : 6),
          needFemale: dr.needFemale || 0, needMale: dr.needMale || 0, needAny: dr.needAny || 0,
          fee: dr.fee || 0, beginnerOk: false, canCrossdress: false,
          hostName: $("fHost").value || "不說"
        };
      });
      $("pasteResult").textContent = "建立中…";
      fetch("/api/party-admin/events/batch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ events: events }) })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d.results) { $("pasteResult").textContent = "建立失敗：" + ((d && d.error) || ""); return; }
          var fails = d.results.filter(function (r) { return !r.ok; });
          $("pasteResult").textContent = "已建立 " + d.created + " 團。" + (fails.length ? " 失敗：" + fails.map(function (f) { return "《" + (f.title || "?") + "》" + f.error; }).join("；") : "");
          if (d.created > 0) { pasteDraftsData = pasteDraftsData.filter(function (_, i) { return !d.results[i].ok; }); renderPasteDrafts(); loadList(); }
        }).catch(function () { $("pasteResult").textContent = "建立失敗：網路不穩。"; });
    });
  });
  // ── v26：複製成新的一團——全部欄位帶入開團表單，只有日期/時間
  // 重設為未選（待定文字也清掉）。標題走自訂模式帶入（目錄有同名
  // 劇本可再點選覆蓋），封面用 copyCover 沿用。
  function prefillFromEvent(ev) {
    if (!ev) return;
    if ($("fType").value !== ev.type) {
      saveKindState(lastKind);
      $("fType").value = ev.type;
      lastKind = curKind();
      applyKindWording();
      restoreKindState(lastKind);
      applyTypeUi();
    }
    selected = { kind: "custom" };
    show("customTitleBox");
    $("fTitle").value = ev.title;
    copyCover = ev.coverUrl || "";
    selCity = ev.city || "";
    eventCity = ev.city || "";
    renderCityOptions();
    $("fDate").value = ""; $("fTime").value = "";
    $("fDate").disabled = false; $("fTime").disabled = false;
    $("fDateTbd").checked = false; $("fTimeTbd").checked = false;
    $("fDateText").value = ""; $("fTimeText").value = "";
    hide("dateTextBox"); hide("timeTextBox");
    pendingCopyVenue = ev.venue || "";
    if (venuesCache.length && pendingCopyVenue) {
      var vn = pendingCopyVenue; pendingCopyVenue = "";
      var hit = null;
      venuesCache.forEach(function (v) { if (v.name === vn) hit = v; });
      if (hit) pickVenue(hit.name, hit.city || "");
      else { pickVenue("__custom__", ""); $("fVenue").value = vn; }
    }
    $("fCap").value = ev.seatsTotal || ev.capacity || 6;
    needs.needFemale = ev.needFemale || 0;
    needs.needMale = ev.needMale || 0;
    needs.needAny = ev.needAny || 0;
    document.querySelectorAll(".stepper").forEach(function (r) { if (r._syncLabel) r._syncLabel(); });
    $("fCross").checked = !!ev.canCrossdress;
    $("fBeginner").checked = !!ev.beginnerOk;
    var fb = $("fBooked"); if (fb) fb.checked = !!ev.booked;
    $("fRole").value = ev.roleNote || "";
    $("fFee").value = ev.fee || 0;
    if (ev.subsidy && /^\\d+$/.test(String(ev.subsidy).trim())) {
      $("fSubsidyOn").checked = true; show("subsidyBox");
      $("fSubsidyAmt").value = ev.subsidy; copySubsidy = "";
    } else if (ev.subsidy) {
      $("fSubsidyOn").checked = true; show("subsidyBox");
      $("fSubsidyAmt").value = ""; copySubsidy = ev.subsidy;
    } else {
      $("fSubsidyOn").checked = false; hide("subsidyBox");
      $("fSubsidyAmt").value = ""; copySubsidy = "";
    }
    $("fGroupUrl").value = ev.groupUrl || "";
    $("fContact").value = ev.contactNote || "";
    $("fMemberNote").value = ev.memberNote || "";
    $("fHost").value = ev.hostName || "不說";
    loadCatalog(); loadVenues();
    renderGrid(); refresh();
    $("createMsg").textContent = "已帶入《" + ev.title + "》的設定（日期/時間請重新選），選好日期時間就能開團。";
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  // ── v21：資料回報＋評論管理 ──────────────────────────────
  function fmtTs(ts) {
    var d = new Date(ts);
    return d.getFullYear() + "/" + (d.getMonth() + 1) + "/" + d.getDate() + " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  function loadWishes() {
    fetch("/api/party-admin/wishes").then(function (r) { return r.json(); }).then(function (data) {
      var box = $("wishList"); if (!box) return; box.innerHTML = "";
      var rows = data.wishes || [];
      if (!rows.length) { box.innerHTML = "<p class='meta'>目前沒有許願。</p>"; return; }
      rows.forEach(function (w) {
        var row = document.createElement("div"); row.className = "venue-mrow";
        var span = document.createElement("span");
        span.textContent = "《" + w.themeName + "》" + (w.displayName ? "（" + w.displayName + "）" : "") + "（" + fmtTs(w.createdAt) + "）";
        row.appendChild(span);
        box.appendChild(row);
      });
    }).catch(function () { var b = $("wishList"); if (b) b.innerHTML = "<p class='meta'>載入失敗。</p>"; });
  }
  function loadReports() {
    fetch("/api/party-admin/script-reports").then(function (r) { return r.json(); }).then(function (data) {
      var box = $("reportList"); box.innerHTML = "";
      var rows = data.reports || [];
      if (!rows.length) { box.innerHTML = "<p class='meta'>目前沒有回報。</p>"; return; }
      rows.forEach(function (rp) {
        var row = document.createElement("div"); row.className = "venue-row";
        var span = document.createElement("span");
        var kindLabel = rp.scriptKind === "escape" ? "密室" : "劇本";
        span.textContent = "《" + rp.scriptName + "》（" + kindLabel + "）" + (rp.displayName || "訪客") + "：" + rp.text + "（" + fmtTs(rp.createdAt) + "）";
        row.appendChild(span);
        box.appendChild(row);
      });
    }).catch(function () { $("reportList").innerHTML = "<p class='meta'>載入失敗。</p>"; });
  }
  function loadComments() {
    fetch("/api/party-admin/script-comments").then(function (r) { return r.json(); }).then(function (data) {
      var box = $("commentList"); box.innerHTML = "";
      var rows = data.comments || [];
      if (!rows.length) { box.innerHTML = "<p class='meta'>目前沒有評論。</p>"; return; }
      rows.forEach(function (c) {
        var row = document.createElement("div"); row.className = "venue-row";
        var span = document.createElement("span");
        var kindLabel = c.scriptKind === "escape" ? "密室" : "劇本";
        span.textContent = "《" + c.scriptName + "》（" + kindLabel + "）" + c.displayName + "：" + c.text + "（" + fmtTs(c.createdAt) + "）";
        var del = document.createElement("button"); del.className = "danger"; del.textContent = "刪除";
        del.addEventListener("click", function () {
          if (!confirm("確定刪除這則評論嗎？")) return;
          fetch("/api/party-admin/script-comments/" + c.id, { method: "DELETE" }).then(function () { loadComments(); });
        });
        row.appendChild(span); row.appendChild(del);
        box.appendChild(row);
      });
    }).catch(function () { $("commentList").innerHTML = "<p class='meta'>載入失敗。</p>"; });
  }
  function loadEventComments() {
    fetch("/api/party-admin/event-comments").then(function (r) { return r.json(); }).then(function (data) {
      var box = $("eventCommentList"); box.innerHTML = "";
      var rows = data.comments || [];
      if (!rows.length) { box.innerHTML = "<p class='meta'>目前沒有留言。</p>"; return; }
      rows.forEach(function (c) {
        var row = document.createElement("div"); row.className = "venue-row";
        var span = document.createElement("span");
        span.textContent = "《" + c.eventTitle + "》" + c.displayName + (c.parentId ? "（回覆）" : "") + "：" + c.text + "（" + fmtTs(c.createdAt) + "）";
        var del = document.createElement("button"); del.className = "danger"; del.textContent = "刪除";
        del.addEventListener("click", function () {
          if (!confirm("確定刪除這則留言嗎？" + (c.parentId ? "" : "它的回覆會一併刪除。"))) return;
          fetch("/api/party-admin/event-comments/" + c.id, { method: "DELETE" }).then(function () { loadEventComments(); });
        });
        row.appendChild(span); row.appendChild(del);
        box.appendChild(row);
      });
    }).catch(function () { $("eventCommentList").innerHTML = "<p class='meta'>載入失敗。</p>"; });
  }
  // ── v26：多選分享（勾選跨刷新保留、上限 8 團） ──
  var pickedIds = {};
  var lastEvents = [];
  function showShareBar(msg) {
    var n = Object.keys(pickedIds).length;
    var bar = $("shareBar");
    if (bar) bar.classList.toggle("hidden", n === 0);
    var t = $("shareBarText");
    if (t) t.textContent = "已選 " + n + " 團（最多 8）";
    if (msg !== undefined && $("shareBarMsg")) $("shareBarMsg").textContent = msg || "";
  }
  // v52：管理頁 LIFF 只 init 不 login——在 LINE App 內開管理頁時讓
  // shareTargetPicker 可用；失敗就退回複製文字。
  // v58：改懶啟動（站主 2027-01-01 20:01 錄影實證：v52 一進頁
  // 就 init，在 LINE 內開管理頁、網址列仍在 access.line.me 與
  // 本站之間閃，與 /g v56 同病）。改成點了 LINE 分享鈕才 init，
  // 沒點永遠不啟動；adminLiffReady 保持 null 到第一次呼叫
  // ensureAdminLiff() 才建立。
  var adminLiffReady = null;
  function ensureAdminLiff() {
    if (!adminLiffReady) {
      adminLiffReady = new Promise(function (resolve) {
        try {
          var aid = (window.__PARTY_ADMIN__ || {}).liffId;
          if (!window.liff || !aid) { resolve(false); return; }
          liff.init({ liffId: aid }).then(function () {
            resolve(!!(liff.isInClient() && liff.isApiAvailable && liff.isApiAvailable("shareTargetPicker")));
          }).catch(function () { resolve(false); });
        } catch (e) { resolve(false); }
      });
    }
    return adminLiffReady;
  }
  function shareLineFor(ev) {
    var when = new Date(ev.startsAt);
    var wd = "日一二三四五六"[when.getDay()];
    var whenStr = ev.dateText
      ? ev.dateText + (ev.timeText ? " " + ev.timeText : "")
      : (when.getMonth() + 1) + "/" + when.getDate() + " 週" + wd + " " + (ev.timeText || (String(when.getHours()).padStart(2, "0") + ":" + String(when.getMinutes()).padStart(2, "0")));
    var place = [ev.city, ev.venue].filter(Boolean).join("-");
    var accepted = (ev.joins || []).filter(function (j) { return j.status === "accepted" && !j.isTest; }).length;
    var left = Math.max(0, (ev.seatsTotal || 0) - (ev.seatsTaken || 0) - accepted);
    var status = ev.status === "closed" ? "已截止" : left <= 0 ? "已額滿" : "招募中";
    return "《" + ev.title + "》" + whenStr + "・" + place + "／" + status + (ev.canCrossdress ? "（可反串）" : "") + "\\n" + location.origin + "/g/" + ev.code;
  }
  function pickedEvents() {
    return lastEvents.filter(function (e) { return pickedIds[e.id] && e.status !== "cancelled"; });
  }
  function copyTextShared(text, okMsg) {
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { showShareBar(okMsg); }).catch(function () { showShareBar("複製失敗，請再試一次。"); });
  }
  (function wireShareBar() {
    var t = $("shareMultiText"); if (t) t.addEventListener("click", function () {
      var evs = pickedEvents(); if (!evs.length) return;
      copyTextShared(evs.map(shareLineFor).join("\\n\\n"), "已複製 " + evs.length + " 團的分享文字。");
    });
    var l = $("shareMultiLine"); if (l) l.addEventListener("click", function () {
      var evs = pickedEvents(); if (!evs.length) return;
      var text = evs.map(shareLineFor).join("\\n\\n");
      // v52：在 LINE App 內開管理頁時直接叫 shareTargetPicker 跳選
      // 群組畫面（站主 2027-01-01 回報原本只複製文字、選不到群組）；
      // 不在 LINE 內才退回複製文字。
      // v55：照缺一角——多選分享送的是票根卡（每團一張 Flex，
      // 後端附在 events 的 ticketFlex），純文字只當退路。
      var flexes = evs.map(function (e) { return e.ticketFlex; }).filter(Boolean);
      ensureAdminLiff().then(function (ok) {
        if (ok && flexes.length) {
          liff.shareTargetPicker(flexes).then(function () {
            showShareBar("已分享出去了。");
          }).catch(function () {
            liff.shareTargetPicker([{ type: "text", text: text }]).then(function () {
              showShareBar("已分享出去了。");
            }).catch(function () {
              copyTextShared(text, "已複製文字——請貼到 LINE 群組。");
            });
          });
        } else if (ok) {
          liff.shareTargetPicker([{ type: "text", text: text }]).then(function () {
            showShareBar("已分享出去了。");
          }).catch(function () {
            copyTextShared(text, "已複製文字——請貼到 LINE 群組。");
          });
        } else {
          copyTextShared(text, "已複製文字——請貼到 LINE 群組；或在 LINE 裡開管理頁，可直接選群組分享。");
        }
      });
    });
    var u = $("shareMultiUrls"); if (u) u.addEventListener("click", function () {
      var evs = pickedEvents(); if (!evs.length) return;
      copyTextShared(evs.map(function (e) { return location.origin + "/g/" + e.code; }).join("\\n"), "已複製 " + evs.length + " 團的網址。");
    });
    var c = $("shareMultiClear"); if (c) c.addEventListener("click", function () { pickedIds = {}; loadList(); showShareBar(""); });
  })();
  function loadList() {
    fetch("/api/party-admin/events").then(function (r) { return r.json(); }).then(function (data) {
      var box = $("list"); box.innerHTML = "";
      var abox = $("archiveList"); if (abox) abox.innerHTML = "";
      var allEvents = data.events || [];
      lastEvents = allEvents;
      var archived = allEvents.filter(function (e) { return e.status === "cancelled"; });
      var active = allEvents.filter(function (e) { return e.status !== "cancelled"; });
      active.forEach(function (ev) {
        var card = document.createElement("div"); card.className = "card";
        var accNames = (ev.joins || []).filter(function (j) { return j.status === "accepted" && !j.isTest; }).map(function (j) { return j.displayName; });
        var names = accNames.length ? accNames.join("、") : "（還沒有人）";
        if (ev.pendingCount) names += "（另有 " + ev.pendingCount + " 人申請中）";
        var when = new Date(ev.startsAt);
        var whenStr = ev.dateText
          ? ev.dateText + (ev.timeText ? " " + ev.timeText : "")
          : (when.getMonth() + 1) + "/" + when.getDate() + " " + (ev.timeText || (String(when.getHours()).padStart(2, "0") + ":" + String(when.getMinutes()).padStart(2, "0")));
        var typeLabel = ev.type === "escape" ? "密室逃脫" : "劇本殺";
        var place = [ev.city, ev.venue].filter(Boolean).join("・");
        var headcount = typeof ev.headcount === "number" ? ev.headcount : (ev.seatsTaken || 0) + ev.joins.length;
        var total = ev.seatsTotal || ev.capacity;
        card.innerHTML = "<div class='ev-head'><label class='pick'><input type='checkbox' class='pick-box' aria-label='選取這團來分享'></label><span class='ev-title'></span><span class='badge" + (ev.status === "closed" ? " closed" : "") + "'>" + (ev.status === "closed" ? "已截止" : "招募中") + "</span></div>" +
          "<p class='meta'></p><p class='names'></p><div class='joinrows'></div>" +
          "<div class='needs-adj'><span>缺女</span><button type='button' data-adj='needFemale:-1' aria-label='缺女減一'>−</button><b class='nv-f'>0</b><button type='button' data-adj='needFemale:1' aria-label='缺女加一'>＋</button><span>缺男</span><button type='button' data-adj='needMale:-1' aria-label='缺男減一'>−</button><b class='nv-m'>0</b><button type='button' data-adj='needMale:1' aria-label='缺男加一'>＋</button><span>不限</span><button type='button' data-adj='needAny:-1' aria-label='不限減一'>−</button><b class='nv-a'>0</b><button type='button' data-adj='needAny:1' aria-label='不限加一'>＋</button></div>" +
          "<div class='actions'><a target='_blank'>公開頁</a><button class='act-share' style='background:#06C755;color:#fff;border-color:#06C755'>分享到群組</button><button class='sub act-status'></button><button class='sub act-copy'>複製開團</button><button class='danger act-del'>刪除</button></div>" +
          "<details class='ev-more'><summary>更多操作（改時間／取消整團）</summary><div class='actions'><input type='datetime-local' step='900' class='act-time' style='flex:1;min-height:44px'><button class='sub act-reschedule'>改時間（通知報名者）</button><button class='danger act-cancel'>取消整團（通知報名者）</button></div></details>" +
          "<div class='actions'><input type='url' class='act-group' style='flex:1;min-height:44px' placeholder='LINE 群組邀請連結（https://line.me/ti/g/…）'><button class='sub act-group-save'>存群組連結</button></div>" +
          "<div class='actions'><button class='sub act-testjoin'>🧪 送測試申請（練審核）</button></div>";
        // v29：改時間欄下限設今天（後端仍會再驗過去日期）。
        card.querySelector(".act-time").min = todayKey() + "T00:00";
        card.querySelector(".ev-title").textContent = "《" + ev.title + "》";
        var subTxt = ev.subsidy ? (/^\\d+$/.test(String(ev.subsidy).trim()) ? "↓補貼 " + Number(ev.subsidy) + " 元" : "主揪補貼：" + ev.subsidy) : "";
        function paintMeta() {
          var needTxt = needTextClient(ev.needFemale || 0, ev.needMale || 0, ev.needAny || 0, !!ev.canCrossdress) || ev.needNote || ev.note || "";
          card.querySelector(".meta").textContent = typeLabel + "・" + whenStr + "・" + place + "・" + (ev.fee > 0 ? "每人 " + ev.fee + " 元" : "免費") + "・" + headcount + "/" + total + " 人" + (needTxt ? "・" + needTxt : "") + (subTxt ? "・" + subTxt : "") + (ev.beginnerOk ? "・新手可" : "") + (ev.booked ? "・場次已訂" : "") + (ev.roleNote ? "・指定角色：" + ev.roleNote : "") + (ev.contactNote ? "・主揪的話：" + ev.contactNote : "") + (ev.memberNote ? "・給成員的話：" + ev.memberNote : "");
        }
        paintMeta();
        // v26：多選分享勾選（跨 loadList 保留、上限 8 團）
        var pick = card.querySelector(".pick-box");
        pick.checked = !!pickedIds[ev.id];
        pick.addEventListener("change", function () {
          if (pick.checked) {
            if (Object.keys(pickedIds).length >= 8) { pick.checked = false; showShareBar("一次最多選 8 團。"); return; }
            pickedIds[ev.id] = true;
          } else delete pickedIds[ev.id];
          showShareBar("");
        });
        // v26：清單上直接調缺額（步進器 → POST /needs）
        function paintNeeds() {
          card.querySelector(".nv-f").textContent = ev.needFemale || 0;
          card.querySelector(".nv-m").textContent = ev.needMale || 0;
          card.querySelector(".nv-a").textContent = ev.needAny || 0;
        }
        paintNeeds();
        card.querySelectorAll("[data-adj]").forEach(function (b) {
          b.addEventListener("click", function () {
            var parts = b.getAttribute("data-adj").split(":");
            var next = { needFemale: ev.needFemale || 0, needMale: ev.needMale || 0, needAny: ev.needAny || 0 };
            next[parts[0]] = Math.min(20, Math.max(0, next[parts[0]] + Number(parts[1])));
            fetch("/api/party-admin/events/" + ev.id + "/needs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) })
              .then(function (r) { return r.json(); })
              .then(function (d) {
                if (!d.ok) { alert(d.error || "調整失敗"); return; }
                ev.needFemale = d.event.needFemale; ev.needMale = d.event.needMale; ev.needAny = d.event.needAny;
                ev.seatsTaken = d.event.seatsTaken; ev.needNote = d.event.needNote; ev.note = d.event.needNote;
                if (typeof d.event.headcount === "number") headcount = d.event.headcount;
                paintNeeds(); paintMeta();
              }).catch(function () { alert("調整失敗：網路不穩。"); });
          });
        });
        card.querySelector(".names").textContent = "名單：" + names;
        // v6→v14：每筆申請/報名一列：狀態徽章＋性別段＋聯絡/備註（只有
        // 團主在管理頁看得到）；pending 給「收」「婉拒」，accepted 與
        // declined 給「移除」（decline 是改狀態留紀錄，remove 才是刪列）。
        var jbox = card.querySelector(".joinrows");
        (ev.joins || []).forEach(function (j) {
          var row = document.createElement("div");
          row.className = "venue-row";
          var lab = document.createElement("span");
          var segTxt = j.segment === "male" ? "男" : j.segment === "female" ? "女" : j.segment === "any" ? "男女不限" : "";
          var stTxt = j.status === "accepted" ? "已加入" : j.status === "pending" ? "待審核" : j.status === "waitlist" ? "候補" : "已婉拒";
          lab.textContent = j.displayName + (j.isTest ? "・【測試】" : "") + (segTxt ? "（" + segTxt + "）" : "") + "・" + stTxt + (j.lineUserId ? "" : "・無 LINE 身分") + (j.contact ? "・聯絡：" + j.contact : "") + (j.note ? "・備註：" + j.note : "");
          // v22：有 LINE 頭像先放小頭像，主揪一眼認人。
          if (j.pictureUrl) {
            var av = document.createElement("img");
            av.src = j.pictureUrl; av.alt = ""; av.width = 28; av.height = 28;
            av.style.borderRadius = "50%"; av.style.objectFit = "cover"; av.style.verticalAlign = "middle"; av.style.marginRight = "6px";
            row.appendChild(av);
          }
          row.appendChild(lab);
          function reviewBtn(label, act) {
            var b = document.createElement("button");
            b.type = "button";
            b.className = "sub";
            b.textContent = label;
            b.addEventListener("click", function () {
              if (act === "remove" && !confirm("要把「" + j.displayName + "」從《" + ev.title + "》的名單移除嗎？")) return;
              var url = "/api/party-admin/events/" + ev.id + "/joins/" + j.id + (act === "remove" ? "" : "/" + act);
              fetch(url, { method: act === "remove" ? "DELETE" : "POST" })
                .then(function (r) { return r.json().then(function (bd) { return { s: r.status, bd: bd }; }); })
                .then(function (res) {
                  if (res.s !== 200) alert((res.bd && res.bd.error) || "操作失敗");
                  loadList();
                });
            });
            return b;
          }
          if (j.status === "pending") {
            row.appendChild(reviewBtn("收", "accept"));
            row.appendChild(reviewBtn("婉拒", "decline"));
          } else {
            row.appendChild(reviewBtn("移除", "remove"));
          }
          jbox.appendChild(row);
        });
        var link = card.querySelector("a"); link.href = "/g/" + ev.code; link.textContent = "打開公開頁 /g/" + ev.code;
        card.querySelector(".act-copy").addEventListener("click", function () { prefillFromEvent(ev); });
        // v59：每團卡片直接有「分享到群組」鈕（站主 2027-01-01
        // 22:11 回報找不到——原本只有勾選多團後才出現的分享列
        // 有這顆鈕，沒勾選就看不到）。在 LINE 內開管理頁：按了
        // 才 ensureAdminLiff 並送這團的票根卡；不在 LINE 內或
        // 失敗：退回複製這團的分享文字（用 alert 顯示結果，不
        // 寫進隱藏中的分享列）。
        card.querySelector(".act-share").addEventListener("click", function () {
          var text = shareLineFor(ev);
          function shareOneFallback() {
            if (navigator.clipboard) {
              navigator.clipboard.writeText(text).then(function () {
                alert("已複製這團的分享文字，請貼到 LINE 群組。（在 LINE 裡開管理頁，按這顆鈕可以直接選群組。）");
              }).catch(function () { alert("複製失敗，請再試一次。"); });
            } else alert(text);
          }
          ensureAdminLiff().then(function (ok) {
            if (!ok) { shareOneFallback(); return; }
            var msgs = ev.ticketFlex ? [ev.ticketFlex] : [{ type: "text", text: text }];
            liff.shareTargetPicker(msgs).then(function () {
              alert("已分享出去了。");
            }).catch(function () { shareOneFallback(); });
          });
        });
        var btn = card.querySelector(".act-status");
        btn.textContent = ev.status === "closed" ? "重新開放" : "截止報名";
        btn.addEventListener("click", function () {
          fetch("/api/party-admin/events/" + ev.id + "/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: ev.status === "closed" ? "open" : "closed" }) })
            .then(function () { loadList(); });
        });
        // v22：群組邀請連結補填/更換（被接受的成員才看得到）。
        var gInput = card.querySelector(".act-group");
        if (gInput) gInput.value = ev.groupUrl || "";
        card.querySelector(".act-group-save").addEventListener("click", function () {
          var v = gInput.value.trim();
          fetch("/api/party-admin/events/" + ev.id + "/group-url", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ groupUrl: v }) })
            .then(function (r) { return r.json().then(function (b) { return { s: r.status, b: b }; }); })
            .then(function (res) {
              if (res.s !== 200) alert((res.b && res.b.error) || "儲存失敗");
              else alert(v ? "已儲存群組連結，被接受的成員會在團頁看到「加入 LINE 群組」。" : "已清除群組連結。");
              loadList();
            });
        });
        // v23：送測試申請——後端建一筆假申請並推播站主，手機上練審核。
        card.querySelector(".act-testjoin").addEventListener("click", function () {
          var b = this; b.disabled = true;
          fetch("/api/party-admin/events/" + ev.id + "/test-join", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
            .then(function (r) { return r.json().then(function (bd) { return { s: r.status, bd: bd }; }); })
            .then(function (res) {
              b.disabled = false;
              if (res.s !== 200) { alert((res.bd && res.bd.error) || "送出失敗"); return; }
              alert("測試申請已送出！你的 LINE 會收到跟真申請一樣的推播卡，點「審核這筆申請」就能練一次完整審核。");
              loadList();
            })
            .catch(function () { b.disabled = false; alert("網路不穩，請再試一次"); });
        });
        card.querySelector(".act-del").addEventListener("click", function () {
          var btn = this;
          armConfirm(btn, "確定刪除？（無法復原）", function () {
            fetch("/api/party-admin/events/" + ev.id, { method: "DELETE" })
              .then(function () { loadList(); });
          });
        });
        card.querySelector(".act-reschedule").addEventListener("click", function () {
          var v = card.querySelector(".act-time").value;
          if (!v) { alert("先選新的日期時間"); return; }
          // v29：改時間不能改到過去日期（後端也會再驗）。
          if (v.slice(0, 10) < todayKey()) { alert("日期不能選過去的日期，請選今天或之後的日期。"); return; }
          var ts = new Date(v).getTime();
          if (!confirm("要把《" + ev.title + "》改到 " + v.replace("T", " ") + " 嗎？會用 LINE 通知所有有留身分的報名者。")) return;
          fetch("/api/party-admin/events/" + ev.id + "/reschedule", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ startsAt: ts }) })
            .then(function (r) { return r.json(); })
            .then(function (b) {
              if (b && b.error) { alert(b.error); return; }
              if (b && b.notify) alert("已改時間，通知了 " + b.notify.notified + " 位報名者" + (b.notify.skipped ? "（" + b.notify.skipped + " 位無 LINE 身分未通知）" : "") + "。");
              loadList();
            });
        });
        card.querySelector(".act-cancel").addEventListener("click", function () {
          if (!confirm("確定要取消《" + ev.title + "》整團嗎？會先用 LINE 通知報名者，再把這一團移到「以前的團」歸檔（之後仍可在歸檔區徹底刪除）。")) return;
          fetch("/api/party-admin/events/" + ev.id + "/cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) })
            .then(function (r) { return r.json(); })
            .then(function (b) {
              if (b && b.notify) alert("已取消整團，通知了 " + b.notify.notified + " 位報名者" + (b.notify.skipped ? "（" + b.notify.skipped + " 位無 LINE 身分未通知）" : "") + "。這一團已移到「以前的團」。");
              loadList();
            });
        });
        box.appendChild(card);
      });
      if (!active.length) box.innerHTML = "<p class='meta'>還沒有任何團，先在上面開一團。</p>";
      // v26：以前的團（已取消歸檔）——名單保留查閱，只能徹底刪除。
      if (abox) {
        if (!archived.length) abox.innerHTML = "<p class='meta'>還沒有取消的團。</p>";
        archived.forEach(function (ev) {
          var card = document.createElement("div"); card.className = "card";
          var when = new Date(ev.startsAt);
          var whenStr = ev.dateText ? ev.dateText : (when.getMonth() + 1) + "/" + when.getDate() + " " + String(when.getHours()).padStart(2, "0") + ":" + String(when.getMinutes()).padStart(2, "0");
          var typeLabel = ev.type === "escape" ? "密室逃脫" : "劇本殺";
          var place = [ev.city, ev.venue].filter(Boolean).join("・");
          var accNames = (ev.joins || []).filter(function (j) { return j.status === "accepted" && !j.isTest; }).map(function (j) { return j.displayName; });
          card.innerHTML = "<div class='ev-head'><span class='ev-title'></span><span class='badge closed'>已取消</span></div>" +
            "<p class='meta'></p><p class='names'></p>" +
            "<div class='actions'><a target='_blank'>公開頁</a><button class='danger act-del'>徹底刪除</button></div>";
          card.querySelector(".ev-title").textContent = "《" + ev.title + "》";
          card.querySelector(".meta").textContent = typeLabel + "・" + whenStr + "・" + place + "・" + (ev.fee > 0 ? "每人 " + ev.fee + " 元" : "免費");
          card.querySelector(".names").textContent = "名單：" + (accNames.length ? accNames.join("、") : "（還沒有人）");
          var link = card.querySelector("a"); link.href = "/g/" + ev.code; link.textContent = "打開公開頁 /g/" + ev.code;
          card.querySelector(".act-del").addEventListener("click", function () {
            var btn = this;
            armConfirm(btn, "確定徹底刪除？（無法復原）", function () {
              fetch("/api/party-admin/events/" + ev.id, { method: "DELETE" }).then(function () { loadList(); });
            });
          });
          abox.appendChild(card);
        });
      }
      showShareBar("");
    });
  }
})();
</script>
</body>
</html>`;

router.get("/party-admin", (_req, res) => {
  res.type("html").send(ADMIN_PAGE);
});

export default router;
