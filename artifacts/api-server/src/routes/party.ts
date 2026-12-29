import { Router, type IRouter, type Request } from "express";
import {
  formatWhen,
  getEventByCode,
  joinEvent,
  ogDescription,
  ogTitle,
  validateJoinInput,
  type PartyEventWithJoins,
} from "../lib/services/party";
import { renderOgPng } from "../lib/services/party-og";

// ════════════════════════════════════════════════════════════════════════
// 揪團系統 v1 — 公開路由（掛在 app 根目錄，不走 /api）
//   GET  /g/:code           公開活動頁（SSR HTML + OG 標籤，給 LINE 預覽）
//   GET  /og/:code.png      OG 海報圖（SVG→PNG 即時生成）
//   POST /g/:code/join      加入（LIFF 傳 lineUserId + displayName）
//   GET  /g/:code/status    查某 userId 是否已加入（頁面按鈕狀態用）
//   GET  /party-admin       主揪管理頁（資料走 /api/party-admin/*，
//                           認證沿用既有 admin session）
// 必須在 app.ts 的管理面板 SPA fallback 之前掛載，否則 /g/* 會被
// fallback 吃成 index.html。
// ════════════════════════════════════════════════════════════════════════

const router: IRouter = Router();

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function baseUrl(req: Request): string {
  const env = process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL;
  if (env) return env.replace(/\/+$/, "");
  const proto = (req.headers["x-forwarded-proto"] as string) || req.protocol || "https";
  const host = req.headers["x-forwarded-host"] || req.headers.host || "";
  return `${proto}://${host}`;
}

function statusLabel(ev: PartyEventWithJoins): string {
  if (ev.status !== "open") return "本團已截止報名";
  if (ev.spotsLeft <= 0) return "本團已額滿";
  return `還缺 ${ev.spotsLeft} 人`;
}

function renderEventPage(req: Request, ev: PartyEventWithJoins): string {
  const base = baseUrl(req);
  const pageUrl = `${base}/g/${ev.code}`;
  const title = ogTitle(ev);
  const desc = ogDescription(ev);
  const ogImage = `${base}/og/${ev.code}.png?v=${ev.joins.length}`;
  const liffId = process.env.PARTY_LIFF_ID ?? "";
  const roster = ev.joins.length
    ? ev.joins
        .map((j) => `<li>${escapeHtml(j.displayName)}</li>`)
        .join("")
    : `<li class="empty">還沒有人加入，快來卡位</li>`;
  const joinable = ev.status === "open" && ev.spotsLeft > 0;

  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(desc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="不說揪團">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(desc)}">
<meta property="og:image" content="${escapeHtml(ogImage)}">
<meta property="og:url" content="${escapeHtml(pageUrl)}">
<meta name="twitter:card" content="summary_large_image">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #101418; color: #e8edf1; font-family: "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif; }
  .wrap { max-width: 560px; margin: 0 auto; padding: 20px 16px 48px; }
  .brand { display: inline-block; background: #f5b942; color: #101418; font-weight: 700; font-size: 13px; padding: 5px 12px; border-radius: 999px; }
  h1 { font-size: 30px; line-height: 1.3; margin: 16px 0 6px; }
  .state { font-size: 22px; font-weight: 700; color: #f5b942; margin-bottom: 16px; }
  .state.off { color: #9aa7b1; }
  .card { background: #1a2129; border: 1px solid #2b3641; border-radius: 14px; padding: 18px; margin-bottom: 16px; }
  .row { display: flex; justify-content: space-between; gap: 12px; padding: 7px 0; font-size: 16px; }
  .row .k { color: #9aa7b1; flex: none; }
  .row .v { text-align: right; word-break: break-all; }
  h2 { font-size: 17px; margin-bottom: 10px; }
  ul { list-style: none; }
  ul li { padding: 8px 0; border-bottom: 1px solid #232c36; font-size: 16px; }
  ul li:last-child { border-bottom: none; }
  ul li.empty { color: #9aa7b1; }
  #joinBtn { display: block; width: 100%; min-height: 56px; border: none; border-radius: 14px; background: #f5b942; color: #101418; font-size: 19px; font-weight: 700; cursor: pointer; }
  #joinBtn:disabled { background: #39434e; color: #9aa7b1; cursor: default; }
  #joinBtn.joined { background: #2e7d4f; color: #fff; }
  .hint { color: #9aa7b1; font-size: 14px; text-align: center; margin-top: 10px; line-height: 1.6; }
  .share { display: block; text-align: center; margin-top: 18px; color: #f5b942; font-size: 15px; }
</style>
</head>
<body>
<div class="wrap">
  <span class="brand">不說揪團</span>
  <h1>《${escapeHtml(ev.title)}》</h1>
  <div class="state${joinable ? "" : " off"}">${escapeHtml(statusLabel(ev))}</div>
  <div class="card">
    <div class="row"><span class="k">時間</span><span class="v">${escapeHtml(formatWhen(ev.startsAt))}</span></div>
    <div class="row"><span class="k">地點</span><span class="v">${escapeHtml(ev.venue)}</span></div>
    <div class="row"><span class="k">費用</span><span class="v">${ev.fee > 0 ? `每人 ${ev.fee} 元` : "免費"}</span></div>
    ${ev.note ? `<div class="row"><span class="k">備註</span><span class="v">${escapeHtml(ev.note)}</span></div>` : ""}
    <div class="row"><span class="k">主揪</span><span class="v">${escapeHtml(ev.hostName)}</span></div>
    <div class="row"><span class="k">人數</span><span class="v">${ev.joins.length} / ${ev.capacity} 人</span></div>
  </div>
  <div class="card">
    <h2>參加名單</h2>
    <ul>${roster}</ul>
  </div>
  <button id="joinBtn" ${joinable ? "" : "disabled"}>${joinable ? "加入這團" : escapeHtml(statusLabel(ev))}</button>
  <p class="hint" id="joinHint"></p>
  <a class="share" href="https://line.me/R/share?text=${encodeURIComponent(`${title} ${pageUrl}`)}">分享到 LINE</a>
</div>
<script>
  window.__PARTY__ = { code: ${JSON.stringify(ev.code)}, liffId: ${JSON.stringify(liffId)}, joinable: ${joinable} };
</script>
${liffId ? '<script src="https://static.line-scdn.net/liff/edge/2/sdk.js"></script>' : ""}
<script>
(function () {
  var cfg = window.__PARTY__;
  var btn = document.getElementById("joinBtn");
  var hint = document.getElementById("joinHint");
  if (!cfg.joinable) return;
  if (!cfg.liffId) {
    btn.disabled = true;
    btn.textContent = "加入這團";
    hint.textContent = "加入功能要在 LINE 裡開啟此連結才能用（主揪尚未完成 LIFF 設定）；在 LINE 看到這頁的人請直接點連結開啟。";
    return;
  }
  var profile = null;
  function setJoined() {
    btn.disabled = true;
    btn.classList.add("joined");
    btn.textContent = "已加入 ✓";
    hint.textContent = "你已經在名單上了，到時見！";
  }
  liff.init({ liffId: cfg.liffId }).then(function () {
    if (!liff.isLoggedIn()) {
      hint.textContent = "點下方按鈕用 LINE 登入後即可加入。";
      btn.addEventListener("click", function () { liff.login(); });
      return;
    }
    return liff.getProfile().then(function (p) {
      profile = p;
      return fetch("/g/" + cfg.code + "/status?uid=" + encodeURIComponent(p.userId))
        .then(function (r) { return r.json(); })
        .then(function (s) { if (s && s.joined) setJoined(); })
        .catch(function () {});
    });
  }).catch(function () {
    hint.textContent = "LIFF 初始化失敗，請改在 LINE App 裡開啟此連結。";
  });
  btn.addEventListener("click", function () {
    if (!profile) return;
    btn.disabled = true;
    btn.textContent = "加入中…";
    fetch("/g/" + cfg.code + "/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lineUserId: profile.userId, displayName: profile.displayName })
    }).then(function (r) {
      return r.json().then(function (body) { return { status: r.status, body: body }; });
    }).then(function (res) {
      if (res.status === 200) {
        setJoined();
        setTimeout(function () { location.reload(); }, 600);
      } else if (res.status === 409) {
        hint.textContent = (res.body && res.body.error) || "本團已額滿或已截止。";
        btn.textContent = "無法加入";
      } else {
        hint.textContent = (res.body && res.body.error) || "加入失敗，請稍後再試。";
        btn.disabled = false;
        btn.textContent = "加入這團";
      }
    }).catch(function () {
      hint.textContent = "網路不穩，加入失敗，請再試一次。";
      btn.disabled = false;
      btn.textContent = "加入這團";
    });
  });
})();
</script>
</body>
</html>`;
}

router.get("/g/:code", async (req, res) => {
  const ev = await getEventByCode(req.params.code);
  if (!ev) {
    res.status(404).type("html").send("<!DOCTYPE html><html lang=\"zh-Hant\"><head><meta charset=\"utf-8\"><title>找不到這團｜不說揪團</title></head><body style=\"background:#101418;color:#e8edf1;font-family:sans-serif;padding:40px 20px;text-align:center;\"><h1>找不到這團</h1><p>連結可能打錯，或這團已被移除。</p></body></html>");
    return;
  }
  res.type("html").send(renderEventPage(req, ev));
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

router.get("/g/:code/status", async (req, res) => {
  const uid = typeof req.query.uid === "string" ? req.query.uid : "";
  const ev = await getEventByCode(req.params.code);
  if (!ev) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  res.json({
    joined: uid ? ev.joins.some((j) => j.lineUserId === uid) : false,
    count: ev.joins.length,
    capacity: ev.capacity,
    spotsLeft: ev.spotsLeft,
    status: ev.status,
  });
});

router.post("/g/:code/join", async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const parsed = validateJoinInput({
    lineUserId: body.lineUserId,
    displayName: body.displayName,
  });
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const result = await joinEvent(req.params.code, parsed.value);
  if (result.kind === "notfound") {
    res.status(404).json({ error: "event not found" });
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
  res.json({
    ok: true,
    already: result.kind === "already",
    join: result.join,
    count: result.event.joins.length,
    spotsLeft: result.event.spotsLeft,
  });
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
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #101418; color: #e8edf1; font-family: "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif; }
  .wrap { max-width: 640px; margin: 0 auto; padding: 20px 16px 48px; }
  h1 { font-size: 24px; margin-bottom: 16px; }
  h2 { font-size: 18px; margin: 22px 0 10px; }
  .card { background: #1a2129; border: 1px solid #2b3641; border-radius: 14px; padding: 16px; margin-bottom: 14px; }
  label { display: block; font-size: 14px; color: #9aa7b1; margin: 10px 0 4px; }
  input, textarea { width: 100%; min-height: 44px; background: #101418; border: 1px solid #2b3641; border-radius: 10px; color: #e8edf1; font-size: 16px; padding: 10px; }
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
      <label>劇本名／標題</label><input id="fTitle" placeholder="例：無盡夏的謊言">
      <label>日期時間</label><input id="fWhen" type="datetime-local">
      <label>場地</label><input id="fVenue" placeholder="例：台北-優雅謀殺">
      <label>每人費用（元，0 = 免費）</label><input id="fFee" type="number" min="0" value="0">
      <label>總名額</label><input id="fCap" type="number" min="1" max="99" value="6">
      <label>需求備註</label><input id="fNote" placeholder="例：缺 3 女／男女不限">
      <label>主揪顯示名</label><input id="fHost" placeholder="例：不說">
      <div style="margin-top:14px"><button id="createBtn">建立並取得連結</button></div>
      <p class="msg" id="createMsg"></p>
    </div>
    <h2>我的團</h2>
    <div id="list"></div>
  </div>
</div>
<script>
(function () {
  var $ = function (id) { return document.getElementById(id); };
  function show(id) { $(id).classList.remove("hidden"); }
  function hide(id) { $(id).classList.add("hidden"); }
  fetch("/api/auth/me").then(function (r) { return r.json(); }).then(function (me) {
    if (me && me.authenticated) { show("mainBox"); loadList(); } else { show("loginBox"); }
  }).catch(function () { show("loginBox"); });
  $("loginBtn").addEventListener("click", function () {
    fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: $("pw").value }) })
      .then(function (r) { if (!r.ok) throw new Error("bad"); location.reload(); })
      .catch(function () { $("loginMsg").textContent = "密碼不對或登入失敗。"; });
  });
  $("createBtn").addEventListener("click", function () {
    var when = $("fWhen").value ? new Date($("fWhen").value).getTime() : 0;
    var body = { title: $("fTitle").value, startsAt: when, venue: $("fVenue").value, fee: Number($("fFee").value || 0), capacity: Number($("fCap").value || 0), note: $("fNote").value, hostName: $("fHost").value };
    fetch("/api/party-admin/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, b: b }; }); })
      .then(function (res) {
        if (!res.ok) { $("createMsg").textContent = "建立失敗：" + (res.b.error || ""); return; }
        var url = location.origin + "/g/" + res.b.event.code;
        $("createMsg").textContent = "已建立！把這條連結貼到 LINE 群組：\\n" + url;
        loadList();
      }).catch(function () { $("createMsg").textContent = "建立失敗：網路不穩。"; });
  });
  function loadList() {
    fetch("/api/party-admin/events").then(function (r) { return r.json(); }).then(function (data) {
      var box = $("list"); box.innerHTML = "";
      (data.events || []).forEach(function (ev) {
        var card = document.createElement("div"); card.className = "card";
        var names = ev.joins.length ? ev.joins.map(function (j) { return j.displayName; }).join("、") : "（還沒有人）";
        var when = new Date(ev.startsAt);
        var whenStr = (when.getMonth() + 1) + "/" + when.getDate() + " " + String(when.getHours()).padStart(2, "0") + ":" + String(when.getMinutes()).padStart(2, "0");
        card.innerHTML = "<div class='ev-head'><span class='ev-title'></span><span class='badge" + (ev.status === "closed" ? " closed" : "") + "'>" + (ev.status === "closed" ? "已截止" : "招募中") + "</span></div>" +
          "<p class='meta'></p><p class='names'></p>" +
          "<div class='actions'><a target='_blank'>公開頁</a><button class='sub'></button></div>";
        card.querySelector(".ev-title").textContent = "《" + ev.title + "》";
        card.querySelector(".meta").textContent = whenStr + "・" + ev.venue + "・" + (ev.fee > 0 ? "每人 " + ev.fee + " 元" : "免費") + "・" + ev.joins.length + "/" + ev.capacity + " 人" + (ev.note ? "・" + ev.note : "");
        card.querySelector(".names").textContent = "名單：" + names;
        var link = card.querySelector("a"); link.href = "/g/" + ev.code; link.textContent = "打開公開頁 /g/" + ev.code;
        var btn = card.querySelector("button");
        btn.textContent = ev.status === "closed" ? "重新開放" : "截止報名";
        btn.addEventListener("click", function () {
          fetch("/api/party-admin/events/" + ev.id + "/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: ev.status === "closed" ? "open" : "closed" }) })
            .then(function () { loadList(); });
        });
        box.appendChild(card);
      });
      if (!data.events || !data.events.length) box.innerHTML = "<p class='meta'>還沒有任何團，先在上面開一團。</p>";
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
