import { Router, type IRouter, type Request } from "express";
import {
  PARTY_TYPE_LABELS,
  PARTY_VENUES,
  acceptJoin,
  declineJoin,
  formatNeed,
  formatWhen,
  getEventByCode,
  getScriptDetail,
  joinEvent,
  joinSegmentLabel,
  listScripts,
  listPublicCities,
  listPublicEvents,
  listVenues,
  needBadges,
  ogDescription,
  ogTitle,
  removeJoin,
  validateJoinInput,
  type PartyEventType,
  type PartyEventWithJoins,
} from "../lib/services/party";
import {
  notifyJoinAccepted,
  notifyJoinDeclined,
  notifyOwnerOfApplication,
} from "../lib/services/party-bot";
import { SESSION_COOKIE_NAME, isValidSessionToken } from "../lib/auth";
import { loadDefaultPng, renderOgPng } from "../lib/services/party-og";

// ════════════════════════════════════════════════════════════════════════
// 揪團系統 — 公開路由（掛在 app 根目錄，不走 /api）
//   GET  /party             v2 公開首頁：全站揪團列表（分類/城市篩選）
//   GET  /party/new         v3 相容導向：302 → /party-admin（開團改站主專用）
//   GET  /g/:code           公開活動頁（SSR HTML + OG 標籤，給 LINE 預覽）
//   GET  /og/:code.png      OG 海報圖（SVG→PNG 即時生成）
//   GET  /og/default.png    站台預設海報（首頁 OG 圖用）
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

function renderEventPage(
  req: Request,
  ev: PartyEventWithJoins,
  opts: { isAdmin: boolean; venueId: string | null },
): string {
  const base = baseUrl(req);
  const pageUrl = `${base}/g/${ev.code}`;
  const title = ogTitle(ev);
  const desc = ogDescription(ev);
  const ogImage = `${base}/og/${ev.code}.png?v=${ev.headcount}`;
  const liffId = process.env.PARTY_LIFF_ID ?? "";
  const accepted = ev.joins.filter((j) => j.status === "accepted");
  const takenLine =
    ev.seatsTaken > 0
      ? `<li class="empty">主揪先卡位 ${ev.seatsTaken} 人（朋友先報）</li>`
      : "";
  const roster =
    takenLine +
    (accepted.length
      ? accepted.map((j) => `<li>${escapeHtml(j.displayName)}</li>`).join("")
      : ev.seatsTaken > 0
        ? ""
        : `<li class="empty">還沒有人加入，快來卡位</li>`);
  const joinable = ev.status === "open" && ev.spotsLeft > 0;
  const needText = formatNeed(ev);
  const badges = needBadges(ev);
  const badgeRow = badges.length
    ? `<div class="badges">${badges.map((b) => `<span class="tag">${escapeHtml(b)}</span>`).join("")}</div>`
    : "";
  // v14 座位格：總格數 = 總人數；已佔位（seatsTaken + accepted）淺色實心，
  // 缺額紅色座椅形塊；pending 不顯示在座位格。
  const seatsHtml = Array.from({ length: ev.seatsTotal }, (_, i) =>
    i < ev.headcount ? `<span class="seat taken"></span>` : `<span class="seat free"></span>`,
  ).join("");
  const lackText =
    ev.status !== "open" ? "已截止" : ev.spotsLeft <= 0 ? "已額滿" : `缺 ${ev.spotsLeft} 人`;
  const venueText = ev.city ? `${ev.city}・${ev.venue}` : ev.venue;
  const venueLine = opts.venueId
    ? `<a class="venue-link" href="/store/${encodeURIComponent(opts.venueId)}">${escapeHtml(venueText)} ›</a>`
    : `<span class="venue-link plain">${escapeHtml(venueText)}</span>`;
  const needSum = ev.needMale + ev.needFemale + ev.needAny;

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
  .wrap { max-width: 560px; margin: 0 auto; padding: 20px 16px 110px; }
  .brand { display: inline-block; background: #f5b942; color: #101418; font-weight: 700; font-size: 13px; padding: 5px 12px; border-radius: 999px; }
  h1 { font-size: 26px; line-height: 1.3; margin: 16px 0 10px; }
  .when-big { font-size: 32px; font-weight: 800; line-height: 1.25; }
  .venue-link { display: inline-block; margin-top: 6px; font-size: 18px; color: #f5b942; text-decoration: none; font-weight: 700; }
  .venue-link.plain { color: #e8edf1; }
  .lack { font-size: 26px; font-weight: 800; color: #ff6b6b; margin-top: 14px; }
  .lack.off { color: #9aa7b1; }
  .seatline { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; margin-top: 10px; }
  .seats { display: flex; gap: 6px; flex-wrap: wrap; }
  .seat { display: inline-block; width: 26px; height: 30px; border-radius: 8px 8px 3px 3px; }
  .seat.taken { background: #c7d0d8; }
  .seat.free { background: #d43a4f; box-shadow: inset 0 -8px 0 rgba(0,0,0,.18); }
  .price { font-size: 20px; font-weight: 800; white-space: nowrap; }
  .card { background: #1a2129; border: 1px solid #2b3641; border-radius: 14px; padding: 18px; margin: 16px 0 0; }
  .row { display: flex; justify-content: space-between; gap: 12px; padding: 7px 0; font-size: 16px; }
  .row .k { color: #9aa7b1; flex: none; }
  .row .v { text-align: right; word-break: break-all; }
  .badges { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
  .tag { font-size: 13px; font-weight: 700; padding: 4px 12px; border-radius: 999px; background: #6b4e16; color: #ffd97a; }
  h2 { font-size: 17px; margin-bottom: 10px; }
  ul { list-style: none; }
  ul li { padding: 8px 0; border-bottom: 1px solid #232c36; font-size: 16px; }
  ul li:last-child { border-bottom: none; }
  ul li.empty { color: #9aa7b1; }
  .cover { display: block; width: 100%; border-radius: 14px; margin-top: 16px; }
  .field { margin-bottom: 12px; }
  .field label { display: block; font-size: 14px; color: #9aa7b1; margin-bottom: 6px; }
  .field input { width: 100%; min-height: 48px; background: #101418; border: 1px solid #2b3641; border-radius: 10px; color: #e8edf1; font-size: 16px; padding: 10px 12px; }
  .segchips { display: flex; gap: 8px; flex-wrap: wrap; }
  .segchips button { min-height: 44px; padding: 0 18px; border-radius: 999px; border: 1px solid #2b3641; background: #101418; color: #e8edf1; font-size: 15px; font-weight: 700; cursor: pointer; }
  .segchips button.on { background: #f5b942; color: #101418; border-color: #f5b942; }
  #joinBtn { display: block; width: 100%; min-height: 56px; border: none; border-radius: 14px; background: #f5b942; color: #101418; font-size: 19px; font-weight: 700; cursor: pointer; }
  #joinBtn:disabled { background: #39434e; color: #9aa7b1; cursor: default; }
  #joinBtn.joined { background: #2e7d4f; color: #fff; }
  #joinBtn.pending { background: #6b4e16; color: #ffd97a; }
  .hint { color: #9aa7b1; font-size: 14px; text-align: center; margin-top: 10px; line-height: 1.6; }
  .jrow { padding: 12px 0; border-bottom: 1px solid #232c36; }
  .jrow:last-child { border-bottom: none; }
  .jtop { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .jname { font-size: 16px; font-weight: 700; }
  .jseg { font-size: 13px; color: #9aa7b1; }
  .jmeta { font-size: 14px; color: #9aa7b1; margin-top: 4px; line-height: 1.6; word-break: break-all; }
  .st { font-size: 12px; font-weight: 700; padding: 3px 10px; border-radius: 999px; }
  .st.acc { background: #2e7d4f; color: #fff; }
  .st.pen { background: #6b4e16; color: #ffd97a; }
  .st.dec { background: #39434e; color: #9aa7b1; }
  .jacts { margin-left: auto; display: flex; gap: 10px; align-items: center; }
  .btn-accept { min-height: 40px; padding: 0 20px; border: none; border-radius: 999px; background: #d43a4f; color: #fff; font-size: 15px; font-weight: 700; cursor: pointer; }
  .btn-text { background: none; border: none; color: #9aa7b1; font-size: 14px; cursor: pointer; padding: 8px 4px; }
  .dock { position: fixed; left: 0; right: 0; bottom: 0; background: #101418; border-top: 1px solid #2b3641; padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); }
  .dock button { display: block; width: 100%; max-width: 560px; margin: 0 auto; min-height: 56px; border: none; border-radius: 14px; background: #d43a4f; color: #fff; font-size: 19px; font-weight: 700; cursor: pointer; }
</style>
</head>
<body>
<div class="wrap">
  <span class="brand">不說揪團</span>
  <h1>《${escapeHtml(ev.title)}》</h1>
  <div class="when-big">${escapeHtml(formatWhen(ev.startsAt))}</div>
  ${venueLine}
  <div class="lack${ev.status === "open" && ev.spotsLeft > 0 ? "" : " off"}">${escapeHtml(lackText)}</div>
  <div class="seatline"><div class="seats">${seatsHtml}</div><div class="price">${ev.fee > 0 ? `${ev.fee} 元` : "免費"}</div></div>
  ${ev.coverUrl ? `<img class="cover" src="${escapeHtml(ev.coverUrl)}" alt="《${escapeHtml(ev.title)}》封面" loading="lazy" onerror="this.remove()">` : ""}
  <div class="card">
    <h2>這一團</h2>
    <div class="row"><span class="k">分類</span><span class="v">${escapeHtml(PARTY_TYPE_LABELS[ev.type])}</span></div>
    ${needText ? `<div class="row"><span class="k">需求</span><span class="v">${escapeHtml(needText)}</span></div>` : ""}
    ${ev.roleNote ? `<div class="row"><span class="k">指定角色</span><span class="v">${escapeHtml(ev.roleNote)}</span></div>` : ""}
    ${ev.contactNote ? `<div class="row"><span class="k">主揪的話</span><span class="v">${escapeHtml(ev.contactNote)}</span></div>` : ""}
    ${badgeRow}
    <div class="row"><span class="k">主揪</span><span class="v">${escapeHtml(ev.hostName)}</span></div>
    <div class="row"><span class="k">人數</span><span class="v">${ev.headcount} / ${ev.seatsTotal} 人</span></div>
  </div>
  <div class="card">
    <h2>報名的人（已加入 ${accepted.length + ev.seatsTaken} 人）</h2>
    <ul>${roster}</ul>
  </div>
  <div class="card" id="ownerCard" hidden>
    <h2>報名的人・團主審核</h2>
    <div id="ownerRoster"></div>
  </div>
  <div class="card" id="applyBox">
    <div id="applyForm">
      <div class="field"><label for="fContact">聯絡方式（團主確認後找得到你）</label><input id="fContact" type="text" maxlength="100" placeholder="例：LINE ID 或電話" autocomplete="off"></div>
      <div class="field"><label for="fNote">備註（選填）</label><input id="fNote" type="text" maxlength="200" placeholder="例：我只有一個人" autocomplete="off"></div>
      ${needSum > 0 ? `<div class="field"><label>申請身分</label><div class="segchips" id="segRow"><button type="button" data-seg="male">男生</button><button type="button" data-seg="female">女生</button><button type="button" data-seg="any">男女不限</button></div></div>` : ""}
    </div>
    <button id="joinBtn" ${joinable ? "" : "disabled"}>${joinable ? "申請加入" : escapeHtml(statusLabel(ev))}</button>
    <p class="hint" id="joinHint"></p>
  </div>
</div>
<div class="dock"><button id="shareBtn" type="button">分享到群組</button></div>
<script>
  window.__PARTY__ = { code: ${JSON.stringify(ev.code)}, liffId: ${JSON.stringify(liffId)}, joinable: ${joinable}, eventId: ${JSON.stringify(ev.id)}, isAdmin: ${opts.isAdmin} };
</script>
${liffId ? '<script src="https://static.line-scdn.net/liff/edge/2/sdk.js"></script>' : ""}
<script>
(function () {
  var cfg = window.__PARTY__;
  var btn = document.getElementById("joinBtn");
  var hint = document.getElementById("joinHint");
  var shareBtn = document.getElementById("shareBtn");
  shareBtn.addEventListener("click", function () {
    var url = location.href;
    var data = { title: document.title, text: document.title, url: url };
    if (navigator.share) {
      navigator.share(data).catch(function () {});
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () {
        shareBtn.textContent = "已複製連結 ✓";
        setTimeout(function () { shareBtn.textContent = "分享到群組"; }, 2000);
      }).catch(function () {});
    }
  });

  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function segLabel(seg) {
    if (seg === "male") return "男";
    if (seg === "female") return "女";
    if (seg === "any") return "男女不限";
    return "";
  }

  // ── 團主審核名單（完整版含聯絡方式，只有團主看得到） ──
  var ownerMode = null; // "admin" | "liff"
  var myUid = "";
  function renderOwner(ev) {
    var box = document.getElementById("ownerRoster");
    var card = document.getElementById("ownerCard");
    if (!box || !ev) return;
    card.hidden = false;
    var joins = ev.joins || [];
    if (!joins.length) {
      box.innerHTML = "<p class='jmeta'>還沒有人申請。</p>";
      return;
    }
    box.innerHTML = "";
    joins.forEach(function (j) {
      var row = document.createElement("div");
      row.className = "jrow";
      var stHtml = j.status === "accepted"
        ? "<span class='st acc'>已加入</span>"
        : j.status === "pending"
          ? "<span class='st pen'>待審核</span>"
          : "<span class='st dec'>已婉拒</span>";
      var acts = "";
      if (j.status === "pending") {
        acts = "<span class='jacts'><button type='button' class='btn-accept' data-act='accept'>收</button><button type='button' class='btn-text' data-act='decline'>婉拒</button></span>";
      } else if (j.status === "accepted") {
        acts = "<span class='jacts'><button type='button' class='btn-text' data-act='remove'>移除</button></span>";
      }
      var meta = "";
      if (j.contact) meta += "<div class='jmeta'>聯絡：" + esc(j.contact) + "</div>";
      if (j.note) meta += "<div class='jmeta'>備註：" + esc(j.note) + "</div>";
      row.innerHTML = "<div class='jtop'><span class='jname'>" + esc(j.displayName) + "</span>" +
        (segLabel(j.segment) ? "<span class='jseg'>" + esc(segLabel(j.segment)) + "</span>" : "") +
        stHtml + acts + "</div>" + meta;
      row.querySelectorAll("[data-act]").forEach(function (b) {
        b.addEventListener("click", function () { review(j.id, b.getAttribute("data-act"), b); });
      });
      box.appendChild(row);
    });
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
      if (ev) renderOwner(ev);
    }).catch(function () {});
  }
  function loadOwnerLiff() {
    ownerMode = "liff";
    fetch("/g/" + cfg.code + "/roster?uid=" + encodeURIComponent(myUid))
      .then(function (r) { return r.json(); })
      .then(function (d) { if (d && d.event) renderOwner(d.event); })
      .catch(function () {});
  }
  if (cfg.isAdmin) loadOwnerAdmin();

  // ── 申請加入 ──
  var seg = "";
  var segRow = document.getElementById("segRow");
  if (segRow) {
    segRow.querySelectorAll("button").forEach(function (b) {
      b.addEventListener("click", function () {
        seg = seg === b.getAttribute("data-seg") ? "" : b.getAttribute("data-seg");
        segRow.querySelectorAll("button").forEach(function (x) {
          x.classList.toggle("on", x.getAttribute("data-seg") === seg);
        });
      });
    });
  }
  function setJoined() {
    btn.disabled = true;
    btn.classList.add("joined");
    btn.textContent = "已加入 ✓";
    var f = document.getElementById("applyForm"); if (f) f.style.display = "none";
    hint.textContent = "你已經在名單上了，到時見！";
  }
  function setPending() {
    btn.disabled = true;
    btn.classList.add("pending");
    btn.textContent = "申請中，等團主確認";
    var f = document.getElementById("applyForm"); if (f) f.style.display = "none";
    hint.textContent = "申請已送出，團主確認後會通知你。";
  }
  if (!cfg.joinable) return;
  if (!cfg.liffId) {
    btn.disabled = true;
    btn.textContent = "申請加入";
    hint.textContent = "申請功能要在 LINE 裡開啟此連結才能用（主揪尚未完成 LIFF 設定）；在 LINE 看到這頁的人請直接點連結開啟。";
    return;
  }
  var profile = null;
  liff.init({ liffId: cfg.liffId }).then(function () {
    if (!liff.isLoggedIn()) {
      hint.textContent = "點下方按鈕用 LINE 登入後即可申請。";
      btn.addEventListener("click", function () { liff.login(); });
      return;
    }
    return liff.getProfile().then(function (p) {
      profile = p;
      myUid = p.userId;
      return fetch("/g/" + cfg.code + "/status?uid=" + encodeURIComponent(p.userId))
        .then(function (r) { return r.json(); })
        .then(function (s) {
          if (!s) return;
          if (s.isOwner) {
            var ab = document.getElementById("applyBox"); if (ab) ab.style.display = "none";
            loadOwnerLiff();
          } else if (s.myStatus === "accepted" || s.joined) {
            setJoined();
          } else if (s.myStatus === "pending") {
            setPending();
          } else if (s.myStatus === "declined") {
            btn.textContent = "重新申請";
            hint.textContent = "你先前的申請被婉拒了，可以再申請一次。";
          }
        })
        .catch(function () {});
    });
  }).catch(function () {
    hint.textContent = "LIFF 初始化失敗，請改在 LINE App 裡開啟此連結。";
  });
  btn.addEventListener("click", function () {
    if (!profile) return;
    var contactEl = document.getElementById("fContact");
    var noteEl = document.getElementById("fNote");
    var contact = contactEl ? contactEl.value.trim() : "";
    var note = noteEl ? noteEl.value.trim() : "";
    if (!contact) {
      hint.textContent = "請先留聯絡方式，團主確認後才找得到你。";
      if (contactEl) contactEl.focus();
      return;
    }
    btn.disabled = true;
    btn.textContent = "送出中…";
    fetch("/g/" + cfg.code + "/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lineUserId: profile.userId, displayName: profile.displayName, contact: contact, note: note, segment: seg })
    }).then(function (r) {
      return r.json().then(function (body) { return { status: r.status, body: body }; });
    }).then(function (res) {
      if (res.status === 200) {
        if (res.body && res.body.already && res.body.status === "accepted") setJoined();
        else setPending();
      } else if (res.status === 409) {
        hint.textContent = (res.body && res.body.error) || "本團已額滿或已截止。";
        btn.textContent = "無法申請";
      } else {
        hint.textContent = (res.body && res.body.error) || "申請失敗，請稍後再試。";
        btn.disabled = false;
        btn.textContent = "申請加入";
      }
    }).catch(function () {
      hint.textContent = "網路不穩，申請失敗，請再試一次。";
      btn.disabled = false;
      btn.textContent = "申請加入";
    });
  });
})();
</script>
</body>
</html>`;
}

router.get("/g/:code", async (req, res) => {
  const ev = await getEventByCode(req.params.code);
  if (ev) {
    // v14：團主視角（admin session）＋場地連結（同名同城市的目錄場地）。
    const venues = await listVenues().catch(() => []);
    const venue = venues.find(
      (v) => v.name === ev.venue && (!ev.city || !v.city || v.city === ev.city),
    );
    res.type("html").send(
      renderEventPage(req, ev, { isAdmin: isOwnerRequest(req), venueId: venue?.id ?? null }),
    );
    return;
  }
  if (!ev) {
    res.status(404).type("html").send("<!DOCTYPE html><html lang=\"zh-Hant\"><head><meta charset=\"utf-8\"><title>找不到這團｜不說揪團</title></head><body style=\"background:#101418;color:#e8edf1;font-family:sans-serif;padding:40px 20px;text-align:center;\"><h1>找不到這團</h1><p>連結可能打錯，或這團已被移除。</p></body></html>");
    return;
  }
});


// ── v8：劇本專屬頁（對照缺一角 /s 頁）：封面、規格列（人數・類型・
// 時長・男女比）、簡介、哪裡玩得到（店家＋地址）、這本現在缺人的團。
function renderScriptPage(req: Request, detail: NonNullable<Awaited<ReturnType<typeof getScriptDetail>>>): string {
  const base = baseUrl(req);
  const sc = detail.script;
  const pageUrl = `${base}/s/${sc.id}`;
  const title = `《${sc.name}》${sc.players > 0 ? `${sc.players} 人` : ""}${sc.kind === "escape" ? "密室主題" : "劇本殺"}｜簡介、時長、哪裡玩｜不說揪團`;
  const metaSegs: string[] = [];
  if (sc.players > 0) metaSegs.push(`${sc.players} 人本`);
  if (sc.genres) metaSegs.push(sc.genres);
  if (sc.durationText) metaSegs.push(sc.durationText);
  if (sc.male > 0 || sc.female > 0) metaSegs.push(`${sc.male} 男 ${sc.female} 女`);
  const desc = sc.intro ? sc.intro.slice(0, 120) : `${sc.name}：${metaSegs.join("・") || "劇本資訊"}。看哪裡玩得到、現在缺人的團。`;
  const venueRows = detail.venues.length
    ? detail.venues.map((v) => `<li><strong>${escapeHtml(v.name)}</strong>${v.address ? `<br><span class="addr">${escapeHtml(v.address)}</span>` : v.city ? `<br><span class="addr">${escapeHtml(v.city)}</span>` : ""}</li>`).join("")
    : sc.studio
      ? `<li><strong>${escapeHtml(sc.studio)}</strong>${sc.city ? `<br><span class="addr">${escapeHtml(sc.city)}</span>` : ""}</li>`
      : `<li class="empty">尚無店家資料</li>`;
  const eventRows = detail.openEvents.length
    ? detail.openEvents.map((ev) => `<li><a href="/g/${ev.code}">${escapeHtml(formatWhen(ev.startsAt))}《${escapeHtml(ev.title)}》${ev.spotsLeft > 0 ? `缺 ${ev.spotsLeft} 人` : "已額滿"}・${escapeHtml([ev.city, ev.venue].filter(Boolean).join("-"))}</a></li>`).join("")
    : `<li class="empty">目前沒有這本缺人的團</li>`;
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
${sc.coverUrl ? `<meta property="og:image" content="${escapeHtml(sc.coverUrl)}">` : ""}
<meta property="og:url" content="${escapeHtml(pageUrl)}">
<meta name="twitter:card" content="summary_large_image">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #101418; color: #e8edf1; font-family: "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif; }
  .wrap { max-width: 560px; margin: 0 auto; padding: 20px 16px 48px; }
  .brand { display: inline-block; background: #f5b942; color: #101418; font-weight: 700; font-size: 13px; padding: 5px 12px; border-radius: 999px; }
  h1 { font-size: 30px; line-height: 1.3; margin: 16px 0 6px; }
  .meta { font-size: 16px; color: #ffd97a; margin-bottom: 16px; line-height: 1.6; }
  .cover { display: block; width: 100%; border-radius: 14px; margin-bottom: 16px; }
  .card { background: #1a2129; border: 1px solid #2b3641; border-radius: 14px; padding: 18px; margin-bottom: 16px; }
  h2 { font-size: 17px; margin-bottom: 10px; }
  .intro { font-size: 16px; line-height: 1.8; white-space: pre-wrap; }
  ul { list-style: none; }
  ul li { padding: 8px 0; border-bottom: 1px solid #232c36; font-size: 16px; line-height: 1.6; }
  ul li:last-child { border-bottom: none; }
  ul li.empty { color: #9aa7b1; }
  ul li a { color: #f5b942; text-decoration: none; }
  .addr { color: #9aa7b1; font-size: 14px; }
  .back { display: inline-block; margin-top: 6px; color: #f5b942; font-size: 15px; }
</style>
</head>
<body>
<div class="wrap">
  <span class="brand">不說揪團</span>
  <h1>《${escapeHtml(sc.name)}》</h1>
  ${metaSegs.length ? `<p class="meta">${escapeHtml(metaSegs.join("・"))}</p>` : ""}
  ${sc.coverUrl ? `<img class="cover" src="${escapeHtml(sc.coverUrl)}" alt="《${escapeHtml(sc.name)}》封面" loading="lazy" onerror="this.remove()">` : ""}
  ${sc.intro ? `<div class="card"><h2>簡介</h2><p class="intro">${escapeHtml(sc.intro)}</p></div>` : ""}
  <div class="card"><h2>這本現在缺人的團</h2><ul>${eventRows}</ul></div>
  <div class="card"><h2>哪裡玩得到</h2><ul>${venueRows}</ul></div>
  <a class="back" href="/party">← 回揪團列表</a>
</div>
</body>
</html>`;
}

router.get("/s/:id", async (req, res) => {
  const detail = await getScriptDetail(req.params.id);
  if (!detail) {
    res.status(404).type("html").send("<!DOCTYPE html><html lang=\"zh-Hant\"><head><meta charset=\"utf-8\"><title>找不到這本劇本｜不說揪團</title></head><body style=\"background:#101418;color:#e8edf1;font-family:sans-serif;padding:40px 20px;text-align:center;\"><h1>找不到這本劇本</h1><p>連結可能打錯，或這本已被移除。</p></body></html>");
    return;
  }
  res.type("html").send(renderScriptPage(req, detail));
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

// ── v2：公開首頁（全國揪團列表，仿 que1go 首頁） ────────────────
const LIST_STYLE = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #101418; color: #e8edf1; font-family: "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif; }
  .wrap { max-width: 640px; margin: 0 auto; padding: 20px 16px 48px; }
  .brand { display: inline-block; background: #f5b942; color: #101418; font-weight: 700; font-size: 13px; padding: 5px 12px; border-radius: 999px; }
  h1 { font-size: 28px; line-height: 1.3; margin: 14px 0 4px; }
  .sub { color: #9aa7b1; font-size: 15px; margin-bottom: 18px; }
  .cta { display: block; width: 100%; min-height: 52px; line-height: 52px; text-align: center; border-radius: 14px; background: #f5b942; color: #101418; font-size: 18px; font-weight: 700; text-decoration: none; margin-bottom: 18px; }
  .filters { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 18px; }
  .filters select { flex: 1; min-width: 120px; min-height: 44px; background: #1a2129; border: 1px solid #2b3641; border-radius: 10px; color: #e8edf1; font-size: 16px; padding: 8px; }
  .filters button { min-height: 44px; border: none; border-radius: 10px; background: #39434e; color: #e8edf1; font-size: 16px; font-weight: 700; padding: 0 20px; cursor: pointer; }
  a.card { display: block; background: #1a2129; border: 1px solid #2b3641; border-radius: 14px; padding: 16px 18px; margin-bottom: 12px; text-decoration: none; color: #e8edf1; }
  .card-cover { display: block; width: 100%; height: 150px; object-fit: cover; border-radius: 10px; margin-bottom: 10px; }
  a.card:active { background: #232d38; }
  .card-top { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 8px; }
  .badge { font-size: 12px; font-weight: 700; padding: 3px 10px; border-radius: 999px; background: #2b3641; color: #e8edf1; }
  .badge.escape { background: #6b4e16; color: #ffd97a; }
  .lack { font-size: 17px; font-weight: 700; color: #f5b942; }
  .lack.full { color: #9aa7b1; }
  .card h2 { font-size: 21px; line-height: 1.35; margin-bottom: 8px; }
  .meta { color: #9aa7b1; font-size: 15px; line-height: 1.75; }
  .meta .need { color: #e8edf1; }
  .tags { margin-top: 8px; display: flex; gap: 6px; flex-wrap: wrap; }
  .tags .tag { font-size: 12px; font-weight: 700; padding: 3px 10px; border-radius: 999px; background: #6b4e16; color: #ffd97a; }
  .empty-box { background: #1a2129; border: 1px solid #2b3641; border-radius: 14px; padding: 28px 18px; text-align: center; color: #9aa7b1; font-size: 16px; line-height: 1.7; }
`;


// ── v9：公開站整站照 que1go（缺一角）結構 1:1 ──────────────────
// 首頁 /party：標語→現在缺人的團→翻翻劇本→各縣市劇本殺揪團→
// 劇本類型→各縣市劇本殺店家。城市頁 /groups/:city、類型頁
// /scripts/:genre、店家列表 /stores/:city、店家頁 /store/:id、
// 劇本頁 /s/:id（v8 已做）、單團頁 /g/:code。

const CITY_ORDER = ["台北", "新北", "桃園", "台中", "台南", "高雄", "基隆", "新竹", "苗栗", "彰化", "南投", "雲林", "嘉義", "屏東", "宜蘭", "花蓮", "台東", "其他"];
const GENRE_ORDER = ["情感", "推理", "還原", "恐怖", "歡樂", "機制", "陣營", "現代", "古風", "民國", "日式", "歐式", "科幻", "武俠", "諜戰", "本格", "變格", "演繹", "沉浸", "歡樂", "新手"];

function sortCities(cities: string[]): string[] {
  return [...cities].sort((a, b) => {
    const ia = CITY_ORDER.indexOf(a); const ib = CITY_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
}

function splitGenres(genres: string): string[] {
  return genres.split(/[・、,\/／\s]+/).map((g) => g.trim()).filter(Boolean);
}

function eventRow(ev: PartyEventWithJoins): string {
  const need = formatNeed(ev);
  const lack = need || (ev.spotsLeft > 0 ? `缺 ${ev.spotsLeft} 人` : "已額滿");
  const place = [ev.city, ev.venue].filter(Boolean).join("-");
  return `<li><a href="/g/${ev.code}">${escapeHtml(formatWhen(ev.startsAt))}《${escapeHtml(ev.title)}》${escapeHtml(lack)}${place ? `・${escapeHtml(place)}` : ""}</a></li>`;
}

function publicShell(req: Request, title: string, desc: string, body: string): string {
  const base = baseUrl(req);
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
<meta property="og:image" content="${escapeHtml(`${base}/og/default.png`)}">
<meta name="twitter:card" content="summary_large_image">
<style>${LIST_STYLE}
  h2.sec { font-size: 20px; margin: 28px 0 12px; }
  ul.rows { list-style: none; }
  ul.rows li { padding: 9px 0; border-bottom: 1px solid #232c36; font-size: 16px; line-height: 1.55; }
  ul.rows li:last-child { border-bottom: none; }
  ul.rows li a { color: #e8edf1; text-decoration: none; }
  ul.rows li a:active { color: #f5b942; }
  ul.rows li .addr { color: #9aa7b1; font-size: 14px; }
  ul.rows li.empty { color: #9aa7b1; }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; }
  .chips a { background: #1a2129; border: 1px solid #2b3641; color: #e8edf1; border-radius: 999px; padding: 8px 14px; font-size: 15px; text-decoration: none; }
</style>
</head>
<body>
<div class="wrap">
  <span class="brand">不說揪團</span>
  ${body}
</div>
</body>
</html>`;
}

function cityLinksHtml(cities: string[]): string {
  return `<h2 class="sec">各縣市劇本殺揪團</h2><ul class="rows">${cities.map((c) => `<li><a href="/groups/${encodeURIComponent(c)}">${escapeHtml(c)}劇本殺揪團</a></li>`).join("")}</ul>`;
}

function genreLinksHtml(genres: string[]): string {
  return `<h2 class="sec">劇本類型</h2><ul class="rows">${genres.map((g) => `<li><a href="/scripts/${encodeURIComponent(g)}">${escapeHtml(g)}劇本殺</a></li>`).join("")}</ul>`;
}

function storeCityLinksHtml(cities: string[]): string {
  return `<h2 class="sec">各縣市劇本殺店家</h2><ul class="rows">${cities.map((c) => `<li><a href="/stores/${encodeURIComponent(c)}">${escapeHtml(c)}劇本殺</a></li>`).join("")}</ul>`;
}

router.get("/party", async (req, res) => {
  const [events, scripts, venues] = await Promise.all([
    listPublicEvents({}),
    listScripts(),
    listVenues(),
  ]);
  const groupCities = sortCities([...new Set([
    ...events.map((e) => e.city),
    ...scripts.map((s) => s.city),
    ...venues.map((v) => v.city),
  ].filter(Boolean))]);
  const genreSet = new Set<string>();
  for (const sc of scripts) for (const g of splitGenres(sc.genres)) genreSet.add(g);
  const genres = [...genreSet].sort((a, b) => {
    const ia = GENRE_ORDER.indexOf(a); const ib = GENRE_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
  const storeCities = sortCities([...new Set(venues.map((v) => v.city).filter(Boolean))]);
  const dayIdx = Math.floor(Date.now() / 86400000);
  const picks: typeof scripts = [];
  if (scripts.length) {
    const start = (dayIdx * 12) % scripts.length;
    for (let i = 0; i < Math.min(12, scripts.length); i++) picks.push(scripts[(start + i) % scripts.length]);
  }
  const body = `
  <h1>這個劇本，還缺你一角</h1>
  <a class="cta" href="/party-admin">主揪開團</a>
  <h2 class="sec">現在缺人的團</h2>
  <ul class="rows">${events.length ? events.map(eventRow).join("") : `<li class="empty">目前沒有招募中的團</li>`}</ul>
  ${picks.length ? `<h2 class="sec">翻翻劇本</h2><div class="chips">${picks.map((sc) => `<a href="/s/${sc.id}">${escapeHtml(sc.name)}</a>`).join("")}</div>` : ""}
  ${cityLinksHtml(groupCities)}
  ${genreLinksHtml(genres)}
  ${storeCityLinksHtml(storeCities)}`;
  res.type("html").send(publicShell(req, "不說揪團｜台灣劇本殺揪團、密室揪團", "看現在哪些劇本殺和密室還缺人，挑一團就能加入。", body));
});

router.get("/groups/:city", async (req, res) => {
  const city = req.params.city;
  const [events, venues, scripts] = await Promise.all([
    listPublicEvents({ city }),
    listVenues(),
    listScripts(),
  ]);
  const cityVenuesAll = venues.filter((v) => v.city === city);
  const cityVenues = cityVenuesAll.filter((v) => v.orgType !== "private");
  const cityPrivates = cityVenuesAll.filter((v) => v.orgType === "private");
  const groupCities = sortCities([...new Set([
    ...scripts.map((s) => s.city),
    ...venues.map((v) => v.city),
  ].filter(Boolean))]);
  const body = `
  <h1>${escapeHtml(city)}劇本殺揪團</h1>
  <h2 class="sec">現在缺人的團</h2>
  <ul class="rows">${events.length ? events.map(eventRow).join("") : `<li class="empty">這個縣市目前沒有招募中的團</li>`}</ul>
  <h2 class="sec">${escapeHtml(city)}劇本殺店家</h2>
  <ul class="rows">${cityVenues.length ? cityVenues.map((v) => `<li><a href="/store/${v.id}">${escapeHtml(v.name)}</a>${v.address ? ` <span class="addr">${escapeHtml(v.address)}</span>` : ""}</li>`).join("") : `<li class="empty">尚無店家資料</li>`}</ul>
  ${cityPrivates.length ? `<h2 class="sec">${escapeHtml(city)}私團（自訂）</h2><ul class="rows">${cityPrivates.map((v) => `<li><a href="/store/${v.id}">${escapeHtml(v.name)}</a> <span class="addr">私團</span></li>`).join("")}</ul>` : ""}
  ${cityLinksHtml(groupCities)}`;
  res.type("html").send(publicShell(req, `${city}劇本殺揪團、密室揪團｜不說揪團`, `${city}現在缺人的劇本殺、密室團與店家一覽。`, body));
});

router.get("/scripts/:genre", async (req, res) => {
  const genre = req.params.genre;
  const scripts = await listScripts();
  const matched = scripts.filter((sc) => splitGenres(sc.genres).includes(genre));
  const genreSet = new Set<string>();
  for (const sc of scripts) for (const g of splitGenres(sc.genres)) genreSet.add(g);
  const genres = [...genreSet].sort((a, b) => {
    const ia = GENRE_ORDER.indexOf(a); const ib = GENRE_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
  const body = `
  <h1>${escapeHtml(genre)}劇本殺</h1>
  <ul class="rows">${matched.length ? matched.map((sc) => `<li><a href="/s/${sc.id}">《${escapeHtml(sc.name)}》${sc.players > 0 ? `${sc.players} 人本` : ""}</a></li>`).join("") : `<li class="empty">尚無此類型的劇本</li>`}</ul>
  ${genreLinksHtml(genres)}`;
  res.type("html").send(publicShell(req, `${genre}劇本殺有哪些｜人數、時長、哪裡玩｜不說揪團`, `${genre}劇本殺清單：人數、時長、哪裡玩得到。`, body));
});

router.get("/stores/:city", async (req, res) => {
  const city = req.params.city;
  const venues = await listVenues();
  const cityVenuesAll = venues.filter((v) => v.city === city);
  const cityVenues = cityVenuesAll.filter((v) => v.orgType !== "private");
  const cityPrivates = cityVenuesAll.filter((v) => v.orgType === "private");
  const body = `
  <h1>${escapeHtml(city)}劇本殺店家</h1>
  <ul class="rows">${cityVenues.length ? cityVenues.map((v) => `<li><a href="/store/${v.id}">${escapeHtml(v.name)}</a>${v.address ? ` <span class="addr">${escapeHtml(v.address)}</span>` : ""}</li>`).join("") : `<li class="empty">尚無店家資料</li>`}</ul>
  ${cityPrivates.length ? `<h2 class="sec">${escapeHtml(city)}私團（自訂）</h2><ul class="rows">${cityPrivates.map((v) => `<li><a href="/store/${v.id}">${escapeHtml(v.name)}</a> <span class="addr">私團</span></li>`).join("")}</ul>` : ""}
  <ul class="rows"><li><a href="/groups/${encodeURIComponent(city)}">${escapeHtml(city)}劇本殺揪團</a></li></ul>`;
  res.type("html").send(publicShell(req, `${city}劇本殺店家 ${cityVenues.length} 間｜地址、劇本、揪團｜不說揪團`, `${city}劇本殺店家清單：地址、劇本、目前揪團。`, body));
});

router.get("/store/:id", async (req, res) => {
  const venues = await listVenues();
  const venue = venues.find((v) => v.id === req.params.id);
  if (!venue) {
    res.status(404).type("html").send("<!DOCTYPE html><html lang=\"zh-Hant\"><head><meta charset=\"utf-8\"><title>找不到這間店｜不說揪團</title></head><body style=\"background:#101418;color:#e8edf1;font-family:sans-serif;padding:40px 20px;text-align:center;\"><h1>找不到這間店</h1><p>連結可能打錯，或這間店已被移除。</p></body></html>");
    return;
  }
  const [events, scripts] = await Promise.all([listPublicEvents({}), listScripts()]);
  const storeEvents = events.filter((e) => e.venue === venue.name);
  const storeScripts = scripts.filter((sc) => sc.studio === venue.name);
  const body = `
  <h1>${escapeHtml(venue.name)}</h1>
  ${venue.orgType === "private" ? `<p class="sub">私團（主揪自訂，集合地點請問主揪）</p>` : venue.address ? `<p class="sub">${escapeHtml(venue.address)}</p>` : ""}
  <h2 class="sec">現在缺人的團</h2>
  <ul class="rows">${storeEvents.length ? storeEvents.map(eventRow).join("") : `<li class="empty">這間店現在沒有團在找人</li>`}</ul>
  <h2 class="sec">${storeScripts.length} 本劇本</h2>
  <ul class="rows">${storeScripts.length ? storeScripts.map((sc) => `<li><a href="/s/${sc.id}">${escapeHtml(sc.name)}</a></li>`).join("") : `<li class="empty">尚無劇本資料</li>`}</ul>`;
  res.type("html").send(publicShell(req, `${venue.name}｜${venue.city}劇本殺，${storeScripts.length} 本劇本｜不說揪團`, `${venue.name}：地址、現在缺人的團、劇本清單。`, body));
});

// ── v3：開團改站主專用。/party/new 不再是公開表單，直接 302 導向
// 管理頁 /party-admin——該頁未登入會先顯示密碼登入、登入後就是完整
// 開團表單（全站唯一開團入口），舊連結/書籤也不會撞到死頁。 ──
router.get("/party/new", (_req, res) => {
  res.redirect(302, "/party-admin");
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
  const mine = uid ? ev.joins.find((j) => j.lineUserId === uid) : undefined;
  const acceptedCount = ev.joins.filter((j) => j.status === "accepted").length;
  res.json({
    // v14：joined 只認已被收（accepted）；申請中另看 myStatus。
    joined: mine?.status === "accepted",
    myStatus: mine ? mine.status : "none",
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

router.post("/g/:code/join", async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const parsed = validateJoinInput(body);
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
  if (result.kind === "joined") {
    await notifyOwnerOfApplication(result.event, result.join);
  }
  res.json({
    ok: true,
    already: result.kind === "already",
    status: result.join.status,
    join: result.join,
    count: result.event.joins.filter((j) => j.status === "accepted").length,
    spotsLeft: result.event.spotsLeft,
  });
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
  res.json({ event: ev });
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
    const updated = await removeJoin(ev.id, joinId);
    if (!updated) {
      res.status(404).json({ error: "join not found" });
      return;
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
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #101418; color: #e8edf1; font-family: "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif; }
  .wrap { max-width: 640px; margin: 0 auto; padding: 20px 16px 48px; }
  h1 { font-size: 24px; margin-bottom: 16px; }
  h2 { font-size: 18px; margin: 22px 0 10px; }
  .card { background: #1a2129; border: 1px solid #2b3641; border-radius: 14px; padding: 16px; margin-bottom: 14px; }
  label { display: block; font-size: 14px; color: #9aa7b1; margin: 10px 0 4px; }
  input, select, textarea { width: 100%; min-height: 44px; background: #101418; border: 1px solid #2b3641; border-radius: 10px; color: #e8edf1; font-size: 16px; padding: 10px; }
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
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 6px; }
  .tile { background: #101418; border: 2px solid #2b3641; border-radius: 12px; padding: 8px; cursor: pointer; position: relative; }
  .tile.sel { border-color: #f5b942; }
  .tile-cover { border-radius: 8px; min-height: 62px; display: flex; align-items: center; justify-content: center; text-align: center; font-weight: 700; font-size: 16px; padding: 8px; color: #fff; line-height: 1.35; }
  .tile-meta { color: #9aa7b1; font-size: 13px; margin-top: 6px; text-align: center; }
  .tile-del { position: absolute; top: 4px; right: 4px; width: 32px; min-height: 32px; padding: 0; background: #39434e; color: #e8edf1; border-radius: 8px; font-size: 13px; line-height: 1; }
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
  .dock { position: fixed; left: 50%; transform: translateX(-50%); bottom: 0; width: 100%; max-width: 640px; background: #1a2129; border-top: 1px solid #2b3641; padding: 10px 16px; display: flex; align-items: center; gap: 12px; z-index: 5; }
  .dock-missing { flex: 1; font-size: 14px; color: #9aa7b1; line-height: 1.5; }
  .dock button { min-height: 48px; flex: none; }
  .dock button:disabled { background: #39434e; color: #9aa7b1; cursor: default; }
  .dockpad { height: 84px; }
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
  .venue-row { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 7px 0; border-bottom: 1px solid #232c36; font-size: 14px; }
  .venue-row button { min-height: 36px; padding: 0 12px; font-size: 13px; flex: none; }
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
        </div>
      </div>
      <label>分類</label>
      <input type="hidden" id="fType" value="larp">
      <div class="chips" id="typeChips"><button type="button" class="chip sel" data-v="larp">劇本殺</button><button type="button" class="chip" data-v="escape">密室逃脫</button></div>
      <label>地區（點選城市；選「不限」也算選好）</label>
      <div class="chips" id="cityChips"></div>
      <p class="summary-line" id="catalogSummary"></p>
      <label>劇本（點一本，或打字搜尋）</label>
      <input id="sSearch" placeholder="打一兩個字找劇本">
      <div class="chips" id="genreChips"></div>
      <div class="grid" id="scriptGrid"></div>
      <div id="customTitleBox" class="hidden">
        <label>自訂劇本名／標題</label><input id="fTitle" placeholder="例：無盡夏的謊言">
      </div>
      <details class="mini">
        <summary>管理劇本目錄（新增／刪除劇本）</summary>
        <label>劇本名</label><input id="nsName" placeholder="例：新劇本">
        <div class="row2">
          <div><label>人數</label><input id="nsPlayers" type="number" min="0" max="99" placeholder="例：6"></div>
          <div><label>類型</label><input id="nsGenres" placeholder="例：情感・歡樂"></div>
        </div>
        <div class="row2">
          <div><label>分類</label><input type="hidden" id="nsKind" value="larp"><div class="chips" id="nsKindChips"><button type="button" class="chip sel" data-v="larp">劇本殺</button><button type="button" class="chip" data-v="escape">密室逃脫</button></div></div>
          <div><label>城市（可空＝不限地區）</label><input id="nsCity" placeholder="例：台北"></div>
        </div>
        <label>店家／工作室（可空）</label><input id="nsStudio" placeholder="例：謀殺衛斯理天祥館">
        <label>封面圖網址（可空，貼圖片網址即可）</label><input id="nsCover" placeholder="https://…">
        <div style="margin-top:10px"><button type="button" class="sub" id="nsAdd">新增到目錄</button></div>
        <p class="msg" id="nsMsg"></p>
        <p class="msg">刪除劇本：點目錄格右上角的 ✕。</p>
      </details>
      <details class="mini">
        <summary>管理場地（新增／刪除場地）</summary>
        <label>場地名稱</label><input id="nvName" placeholder="例：某劇本殺店">
        <div class="row2">
          <div><label>城市</label><input id="nvCity" placeholder="例：台北"></div>
          <div><label>適用分類</label><input type="hidden" id="nvKind" value="larp"><div class="chips" id="nvKindChips"><button type="button" class="chip sel" data-v="larp">劇本殺</button><button type="button" class="chip" data-v="escape">密室逃脫</button><button type="button" class="chip" data-v="both">兩者皆可</button></div></div>
          <div><label>型態</label><input type="hidden" id="nvOrg" value="store"><div class="chips" id="nvOrgChips"><button type="button" class="chip sel" data-v="store">店家</button><button type="button" class="chip" data-v="private">私團（自訂）</button></div></div>
        </div>
        <div class="row2">
          <div><label>行政區（可空）</label><input id="nvDistrict" placeholder="例：中山區"></div>
          <div><label>地址（可空）</label><input id="nvAddress" placeholder="例：天祥路 35 號 B1"></div>
        </div>
        <div style="margin-top:10px"><button type="button" class="sub" id="nvAdd">新增場地</button></div>
        <p class="msg" id="nvMsg"></p>
        <div id="nvList"></div>
      </details>
      <label>主要類型（選劇本後自動帶入，可改）</label>
      <input type="hidden" id="fGenre" value="">
      <div class="chips" id="genreChipsMain"><button type="button" class="chip sel" data-v="">未選</button><button type="button" class="chip" data-v="推理">推理</button><button type="button" class="chip" data-v="情感">情感</button><button type="button" class="chip" data-v="歡樂">歡樂</button><button type="button" class="chip" data-v="恐怖">恐怖</button><button type="button" class="chip" data-v="還原">還原</button><button type="button" class="chip" data-v="機制">機制</button><button type="button" class="chip" data-v="陣營">陣營</button><button type="button" class="chip" data-v="現代">現代</button><button type="button" class="chip" data-v="古風">古風</button><button type="button" class="chip" data-v="其他">其他</button></div>
      <div class="row2">
        <div><label>日期</label><input id="fDate" type="date"></div>
        <div><label>時間</label><input id="fTime" type="time"></div>
      </div>
      <label>地點</label>
      <button type="button" id="fVenueBtn" class="venue-btn">選擇場地</button>
      <div id="venueList" class="venue-list hidden"></div>
      <div id="venueCustomBox" class="hidden">
        <label>自訂地點</label><input id="fVenue" placeholder="例：某桌遊店">
      </div>
      <label>城市</label><input id="fCity" value="台北" placeholder="例：台北">
      <label>總名額（選劇本後自動帶入人數，可改）</label><input id="fCap" type="number" min="1" max="99" value="6">
      <label>缺幾位（用 + / − 調整）</label>
      <div class="stepper" data-need="needFemale"><button type="button" class="step minus">−</button><span class="step-val">缺 0 女</span><button type="button" class="step plus">＋</button></div>
      <div class="stepper" data-need="needMale"><button type="button" class="step minus">−</button><span class="step-val">缺 0 男</span><button type="button" class="step plus">＋</button></div>
      <div class="stepper" data-need="needAny"><button type="button" class="step minus">−</button><span class="step-val">不限 0 位</span><button type="button" class="step plus">＋</button></div>
      <div class="checks">
        <label class="chk"><input type="checkbox" id="fCross">可以反串</label>
        <label class="chk"><input type="checkbox" id="fBeginner">新手可</label>
      </div>
      <label>指定角色（可以不填）</label><input id="fRole" placeholder="例：想玩醫生角">
      <label>每人費用（元，0 = 免費）</label><input id="fFee" type="number" min="0" value="0">
      <details class="mini">
        <summary>說明・給成員的話</summary>
        <textarea id="fContact" rows="3" placeholder="例：加我 LINE：xxx／請提早 10 分鐘到"></textarea>
      </details>
      <label>主揪顯示名</label><input id="fHost" value="不說">
      <p class="msg" id="createMsg"></p>
    </div>
    <div class="dock">
      <span class="dock-missing" id="dockMissing">還差：劇本、日期、時間、地點、缺幾位</span>
      <button id="createBtn" disabled>完成</button>
    </div>
    <h2>全部的團</h2>
    <div id="list"></div>
    <div class="dockpad"></div>
  </div>
</div>
<script>
(function () {
  var $ = function (id) { return document.getElementById(id); };
  function show(id) { $(id).classList.remove("hidden"); }
  function hide(id) { $(id).classList.add("hidden"); }
  fetch("/api/auth/me").then(function (r) { return r.json(); }).then(function (me) {
    if (me && me.authenticated) { show("mainBox"); loadList(); initCreate(); } else { show("loginBox"); }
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
    if (s.players > 0) bits.push(s.players + " 人本");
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
    if (selected && selected.kind === "script") return selected.script.name;
    if (selected && selected.kind === "custom") return $("fTitle").value.trim();
    return "";
  }
  // v10：分類/類型改點選清單（照參考站不用下拉選單）
  function chipGroup(elId, hiddenId, onPick) {
    var box = $(elId);
    if (!box) return;
    box.querySelectorAll(".chip").forEach(function (b) {
      b.addEventListener("click", function () {
        $(hiddenId).value = b.getAttribute("data-v") || "";
        box.querySelectorAll(".chip").forEach(function (x) { x.classList.toggle("sel", x === b); });
        if (onPick) onPick($(hiddenId).value);
      });
    });
  }
  function chipGroupSet(elId, hiddenId, v) {
    $(hiddenId).value = v;
    var box = $(elId);
    if (!box) return;
    box.querySelectorAll(".chip").forEach(function (x) {
      x.classList.toggle("sel", (x.getAttribute("data-v") || "") === v);
    });
  }
  var venueChoice = "";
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
      if (city) $("fCity").value = city;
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
  function renderGenreChips() {
    var box = $("genreChips");
    if (!box) return;
    var seen = [];
    scripts.forEach(function (sc) {
      (sc.genres || "").split(/[・、,\/／\s]+/).forEach(function (g) {
        if (g && seen.indexOf(g) < 0) seen.push(g);
      });
    });
    if (selGenre && seen.indexOf(selGenre) < 0) selGenre = "";
    box.innerHTML = "";
    [{ v: "", label: "全部類型" }].concat(seen.map(function (g) { return { v: g, label: g }; })).forEach(function (d) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (selGenre === d.v ? " sel" : "");
      b.textContent = d.label;
      b.addEventListener("click", function () { selGenre = d.v; renderGenreChips(); renderGrid(); });
      box.appendChild(b);
    });
  }
  function renderGrid() {
    var q = $("sSearch").value.trim();
    var grid = $("scriptGrid");
    grid.innerHTML = "";
    var shown = 0;
    scripts.forEach(function (s) {
      if (selGenre && (s.genres || "").split(/[・、,\/／\s]+/).indexOf(selGenre) < 0) return;
      if (q && s.name.indexOf(q) < 0 && (s.genres || "").indexOf(q) < 0) return;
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
      var meta = document.createElement("div");
      meta.className = "tile-meta";
      meta.textContent = scriptMeta(s) || "劇本";
      var del = document.createElement("button");
      del.type = "button";
      del.className = "tile-del";
      del.textContent = "✕";
      del.addEventListener("click", function (e) {
        e.stopPropagation();
        if (!confirm("要把《" + s.name + "》從目錄刪除嗎？")) return;
        fetch("/api/party-admin/scripts/" + s.id, { method: "DELETE" }).then(function () {
          if (selected && selected.kind === "script" && selected.script.id === s.id) selected = null;
          loadScripts();
        });
      });
      tile.addEventListener("click", function () { selectScript(s); });
      tile.appendChild(cover);
      tile.appendChild(meta);
      tile.appendChild(del);
      grid.appendChild(tile);
    });
    var ct = document.createElement("div");
    ct.className = "tile" + (selected && selected.kind === "custom" ? " sel" : "");
    var cc = document.createElement("div");
    cc.className = "tile-cover";
    cc.style.background = "#2b3641";
    cc.textContent = "＋ 自訂劇本";
    var cm = document.createElement("div");
    cm.className = "tile-meta";
    cm.textContent = "目錄裡沒有的自己填";
    ct.addEventListener("click", function () {
      selected = { kind: "custom" };
      show("customTitleBox");
      renderGrid(); refresh();
    });
    ct.appendChild(cc);
    ct.appendChild(cm);
    grid.appendChild(ct);
  }
  function selectScript(s) {
    selected = { kind: "script", script: s };
    hide("customTitleBox");
    if (s.players > 0) $("fCap").value = s.players;
    var first = (s.genres || "").split("・")[0];
    if (first) chipGroupSet("genreChipsMain", "fGenre", first);
    // v5：劇本帶城市 → 地區跟著切（目錄與場地重新抓）；帶 studio →
    // 場地清單就緒後自動帶入地點。
    if (s.city && s.city !== selCity) {
      selCity = s.city;
      $("fCity").value = s.city;
      pendingStudio = s.studio || "";
      renderChips();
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
  function renderChips() {
    var box = $("cityChips");
    box.innerHTML = "";
    var cities = [];
    citiesFromScripts.concat(citiesFromVenues).forEach(function (c) {
      if (c && cities.indexOf(c) < 0) cities.push(c);
    });
    if (selCity && cities.indexOf(selCity) < 0) cities.push(selCity);
    var defs = [{ v: "", label: "不限" }].concat(cities.map(function (c) { return { v: c, label: c }; }));
    defs.forEach(function (d) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (selCity === d.v ? " sel" : "");
      b.textContent = d.label;
      b.addEventListener("click", function () {
        selCity = d.v;
        $("fCity").value = d.v;
        renderChips();
        loadCatalog();
        loadVenues();
        refresh();
      });
      box.appendChild(b);
    });
  }
  function renderSummary(summary) {
    var kind = $("fType").value;
    var cityLabel = selCity === null ? "全部地區" : selCity === "" ? "不限地區" : selCity;
    var text;
    if (!summary) text = "";
    else if (kind === "escape") text = cityLabel + " · 密室：" + summary.studioCount + " 家工作室 · " + summary.scriptCount + " 個主題";
    else text = cityLabel + " · 劇本殺：" + summary.studioCount + " 家店 · " + summary.scriptCount + " 本劇本";
    $("catalogSummary").textContent = text;
  }
  function catalogQuery() {
    var q = "?kind=" + encodeURIComponent($("fType").value);
    if (selCity) q += "&city=" + encodeURIComponent(selCity);
    return q;
  }
  function loadCatalog() {
    fetch("/api/party-admin/scripts" + catalogQuery()).then(function (r) { return r.json(); }).then(function (data) {
      scripts = data.scripts || [];
      citiesFromScripts = data.cities || [];
      renderChips();
      renderSummary(data.summary);
      renderGenreChips();
      renderGrid(); refresh();
    }).catch(function () {});
  }
  function loadVenues() {
    fetch("/api/party-admin/venues" + catalogQuery()).then(function (r) { return r.json(); }).then(function (data) {
      venuesCache = data.venues || [];
      citiesFromVenues = data.cities || [];
      renderChips();
      if (venueChoice && venueChoice !== "__custom__" && !venuesCache.some(function (v) { return v.name === venueChoice; })) {
        venueChoice = "";
        $("fVenueBtn").textContent = "選擇場地";
      }
      renderVenueList();
      applyStudioVenue();
      refresh();
    }).catch(function () {});
  }
  function renderVenueList() {
    var box = $("nvList");
    if (!box) return;
    box.innerHTML = "";
    venuesCache.forEach(function (v) {
      var row = document.createElement("div");
      row.className = "venue-row";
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
  function refresh() {
    var title = currentTitle();
    var genreText = "";
    if (selected && selected.kind === "script") genreText = scriptMeta(selected.script);
    else genreText = [$("fCap").value ? $("fCap").value + " 人本" : "", $("fGenre").value].filter(Boolean).join("・");
    $("pvTile").childNodes[0].textContent = title || "劇本";
    $("pvTile").style.background = tileColor(selected && selected.kind === "script" ? selected.script.genres : $("fGenre").value);
    var pvImg = $("pvCover");
    var coverUrl = selected && selected.kind === "script" ? selected.script.coverUrl || "" : "";
    if (coverUrl) { pvImg.src = coverUrl; pvImg.classList.remove("hidden"); }
    else { pvImg.removeAttribute("src"); pvImg.classList.add("hidden"); }
    $("pvTitle").textContent = title ? "《" + title + "》" : "選一本劇本";
    $("pvSub").textContent = genreText || "人數・類型";
    var whenText = "日期";
    if ($("fDate").value || $("fTime").value) {
      var dp = $("fDate").value ? $("fDate").value.split("-") : [];
      whenText = (dp.length === 3 ? Number(dp[1]) + "/" + Number(dp[2]) : "日期") + " " + ($("fTime").value || "時間");
    }
    $("pvWhen").textContent = whenText;
    $("pvPlace").textContent = currentVenue() || "地點";
    var nt = needTextClient(needs.needFemale, needs.needMale, needs.needAny, $("fCross").checked);
    $("pvNeed").textContent = nt || "缺幾位";
    var missing = [];
    if (!title) missing.push("劇本");
    if (selCity === null) missing.push("地區");
    if (!$("fDate").value) missing.push("日期");
    if (!$("fTime").value) missing.push("時間");
    if (!currentVenue()) missing.push("地點");
    if (needSum() <= 0) missing.push("缺幾位");
    $("dockMissing").textContent = missing.length ? "還差：" + missing.join("、") : "都填好了，可以開團";
    $("createBtn").disabled = missing.length > 0;
  }
  function loadScripts() { loadCatalog(); }
  function initCreate() {
    loadCatalog();
    loadVenues();
    chipGroup("typeChips", "fType", function () {
      selected = null;
      hide("customTitleBox");
      loadCatalog();
      loadVenues();
      refresh();
    });
    chipGroup("genreChipsMain", "fGenre", function () { refresh(); });
    chipGroup("nsKindChips", "nsKind", null);
    chipGroup("nvKindChips", "nvKind", null);
    chipGroup("nvOrgChips", "nvOrg", null);
    $("fVenueBtn").addEventListener("click", function () {
      $("venueList").classList.toggle("hidden");
    });
    $("sSearch").addEventListener("input", renderGrid);
    $("fTitle").addEventListener("input", refresh);
    ["fDate", "fTime", "fCity", "fCap", "fGenre", "fVenue"].forEach(function (id) {
      $(id).addEventListener("input", refresh);
      $(id).addEventListener("change", refresh);
    });
    $("fCross").addEventListener("change", refresh);
    document.querySelectorAll(".stepper").forEach(function (row) {
      var key = row.getAttribute("data-need");
      var val = row.querySelector(".step-val");
      function label() {
        if (key === "needFemale") return "缺 " + needs[key] + " 女";
        if (key === "needMale") return "缺 " + needs[key] + " 男";
        return "不限 " + needs[key] + " 位";
      }
      row.querySelector(".minus").addEventListener("click", function () {
        needs[key] = Math.max(0, needs[key] - 1); val.textContent = label(); refresh();
      });
      row.querySelector(".plus").addEventListener("click", function () {
        needs[key] = Math.min(99, needs[key] + 1); val.textContent = label(); refresh();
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
    var when = ($("fDate").value && $("fTime").value) ? new Date($("fDate").value + "T" + $("fTime").value).getTime() : 0;
    var total = Number($("fCap").value || 0);
    var sum = needSum();
    var body = { type: $("fType").value, title: currentTitle(), startsAt: when, city: $("fCity").value, venue: currentVenue(), fee: Number($("fFee").value || 0), seatsTotal: total, seatsTaken: Math.max(0, total - sum), needMale: needs.needMale, needFemale: needs.needFemale, needAny: needs.needAny, canCrossdress: $("fCross").checked, beginnerOk: $("fBeginner").checked, roleNote: $("fRole").value, contactNote: $("fContact").value, hostName: $("fHost").value, coverUrl: selected && selected.kind === "script" ? selected.script.coverUrl || "" : "" };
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
        var accNames = (ev.joins || []).filter(function (j) { return j.status === "accepted"; }).map(function (j) { return j.displayName; });
        var names = accNames.length ? accNames.join("、") : "（還沒有人）";
        if (ev.pendingCount) names += "（另有 " + ev.pendingCount + " 人申請中）";
        var when = new Date(ev.startsAt);
        var whenStr = (when.getMonth() + 1) + "/" + when.getDate() + " " + String(when.getHours()).padStart(2, "0") + ":" + String(when.getMinutes()).padStart(2, "0");
        var typeLabel = ev.type === "escape" ? "密室逃脫" : "劇本殺";
        var place = [ev.city, ev.venue].filter(Boolean).join("・");
        var headcount = typeof ev.headcount === "number" ? ev.headcount : (ev.seatsTaken || 0) + ev.joins.length;
        var total = ev.seatsTotal || ev.capacity;
        card.innerHTML = "<div class='ev-head'><span class='ev-title'></span><span class='badge" + (ev.status === "closed" ? " closed" : "") + "'>" + (ev.status === "closed" ? "已截止" : "招募中") + "</span></div>" +
          "<p class='meta'></p><p class='names'></p><div class='joinrows'></div>" +
          "<div class='actions'><a target='_blank'>公開頁</a><button class='sub act-status'></button><button class='danger act-del'>刪除</button></div>" +
          "<div class='actions'><input type='datetime-local' class='act-time' style='flex:1;min-height:44px'><button class='sub act-reschedule'>改時間（通知報名者）</button><button class='danger act-cancel'>取消整團（通知報名者）</button></div>";
        card.querySelector(".ev-title").textContent = "《" + ev.title + "》";
        var needTxt = needTextClient(ev.needFemale || 0, ev.needMale || 0, ev.needAny || 0, !!ev.canCrossdress) || ev.needNote || ev.note || "";
        card.querySelector(".meta").textContent = typeLabel + "・" + whenStr + "・" + place + "・" + (ev.fee > 0 ? "每人 " + ev.fee + " 元" : "免費") + "・" + headcount + "/" + total + " 人" + (needTxt ? "・" + needTxt : "") + (ev.beginnerOk ? "・新手可" : "") + (ev.roleNote ? "・指定角色：" + ev.roleNote : "") + (ev.contactNote ? "・主揪的話：" + ev.contactNote : "");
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
          var stTxt = j.status === "accepted" ? "已加入" : j.status === "pending" ? "待審核" : "已婉拒";
          lab.textContent = j.displayName + (segTxt ? "（" + segTxt + "）" : "") + "・" + stTxt + (j.lineUserId ? "" : "・無 LINE 身分") + (j.contact ? "・聯絡：" + j.contact : "") + (j.note ? "・備註：" + j.note : "");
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
        var btn = card.querySelector(".act-status");
        btn.textContent = ev.status === "closed" ? "重新開放" : "截止報名";
        btn.addEventListener("click", function () {
          fetch("/api/party-admin/events/" + ev.id + "/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: ev.status === "closed" ? "open" : "closed" }) })
            .then(function () { loadList(); });
        });
        card.querySelector(".act-del").addEventListener("click", function () {
          if (!confirm("確定要刪除《" + ev.title + "》這一團嗎？名單會一起刪除，無法復原。")) return;
          fetch("/api/party-admin/events/" + ev.id, { method: "DELETE" })
            .then(function () { loadList(); });
        });
        card.querySelector(".act-reschedule").addEventListener("click", function () {
          var v = card.querySelector(".act-time").value;
          if (!v) { alert("先選新的日期時間"); return; }
          var ts = new Date(v).getTime();
          if (!confirm("要把《" + ev.title + "》改到 " + v.replace("T", " ") + " 嗎？會用 LINE 通知所有有留身分的報名者。")) return;
          fetch("/api/party-admin/events/" + ev.id + "/reschedule", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ startsAt: ts }) })
            .then(function (r) { return r.json(); })
            .then(function (b) {
              if (b && b.notify) alert("已改時間，通知了 " + b.notify.notified + " 位報名者" + (b.notify.skipped ? "（" + b.notify.skipped + " 位無 LINE 身分未通知）" : "") + "。");
              loadList();
            });
        });
        card.querySelector(".act-cancel").addEventListener("click", function () {
          if (!confirm("確定要取消《" + ev.title + "》整團嗎？會先用 LINE 通知報名者，再刪除這一團（無法復原）。")) return;
          fetch("/api/party-admin/events/" + ev.id + "/cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) })
            .then(function (r) { return r.json(); })
            .then(function (b) {
              if (b && b.notify) alert("已取消整團，通知了 " + b.notify.notified + " 位報名者" + (b.notify.skipped ? "（" + b.notify.skipped + " 位無 LINE 身分未通知）" : "") + "。");
              loadList();
            });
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
