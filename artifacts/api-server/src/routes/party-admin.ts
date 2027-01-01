import { Router, type IRouter } from "express";
import { requireAuth } from "../lib/auth";
import {
  acceptJoin,
  cancelEvent,
  cleanGroupUrl,
  createEvent,
  createTestApplication,
  createScript,
  createVenue,
  declineJoin,
  deleteEvent,
  deleteEventComment,
  deleteScript,
  deleteScriptComment,
  deleteVenue,
  getEventById,
  listEvents,
  listRecentEventComments,
  listScripts,
  listRecentScriptComments,
  listScriptReports,
  listWishes,
  listScriptsCatalog,
  listVenuesCatalog,
  pastEventDateError,
  removeJoin,
  setEventStatus,
  updateEventGroupUrl,
  updateEventNeeds,
  updateEventStartsAt,
  validateCreateEvent,
  validateCreateScript,
  validateCreateVenue,
  type CatalogFilter,
  type PartyEventType,
} from "../lib/services/party";
import {
  notifyEventCancelled,
  notifyEventTimeChanged,
  notifyJoinAccepted,
  notifyJoinDeclined,
  notifyOwnerOfApplication,
  notifyWaitlistSpotAvailable,
  partyReviewUrl,
} from "../lib/services/party-bot";
import { buildTicketFlexMessage, ticketFlexDataFromEvent } from "../lib/services/party-ticket-flex";
import { parsePartyPaste } from "../lib/services/party-paste";

// ════════════════════════════════════════════════════════════════════════
// 揪團系統 — 主揪管理 API（掛在 /api 下，全部走既有 admin session）
//   GET    /party-admin/events             列出所有團（含名單）
//   POST   /party-admin/events             開新團
//   POST   /party-admin/events/:id/status  截止 / 重開一團 {status}
//   DELETE /party-admin/events/:id         v2：刪除一團（含公開開的團）
//   POST   /party-admin/events/:id/reschedule  v6：改時間 {startsAt}＋通知
//   POST   /party-admin/events/:id/cancel      v6：取消整團（先通知再刪）
//   DELETE /party-admin/events/:id/joins/:joinId  v6：移除單筆報名
//   GET    /party-admin/scripts            v4：劇本目錄列表
//                                          v5：支援 ?kind=larp|escape&city=
//                                          篩選，附 summary（店家數/劇本數）
//                                          與 cities（有資料的城市）
//   POST   /party-admin/scripts            v4：新增一本劇本到目錄
//   DELETE /party-admin/scripts/:id        v4：從目錄刪除一本劇本
//   GET    /party-admin/venues             v5：場地目錄（同樣支援篩選）
//   POST   /party-admin/venues             v5：新增場地
//   DELETE /party-admin/venues/:id         v5：刪除場地
// 認證沿用 lib/auth 的 requireAuth（/line-admin 同一套密碼 session），
// 不另外發明驗證方式。管理頁殼在 routes/party.ts 的 GET /party-admin。
// ════════════════════════════════════════════════════════════════════════

const router: IRouter = Router();

/** v5 目錄篩選 query：kind 只認 larp/escape、city 去空白，爛值視為未給。 */
function parseCatalogFilter(query: Record<string, unknown>): CatalogFilter {
  const filter: CatalogFilter = {};
  const kind = query.kind;
  if (kind === "larp" || kind === "escape") filter.kind = kind as PartyEventType;
  const city = query.city;
  if (typeof city === "string" && city.trim()) filter.city = city.trim();
  // v46：玩過篩選（管理頁專用；only=只看玩過、all=全部，爛值視為未給＝預設排除）
  const played = query.played;
  if (played === "only" || played === "all") filter.playedMode = played;
  return filter;
}

router.get("/party-admin/scripts", requireAuth, async (req, res) => {
  const catalog = await listScriptsCatalog(
    parseCatalogFilter(req.query as Record<string, unknown>),
  );
  res.json({
    scripts: catalog.scripts,
    summary: { studioCount: catalog.studioCount, scriptCount: catalog.scriptCount, playedHidden: catalog.playedHidden },
    cities: catalog.cities,
  });
});

router.get("/party-admin/venues", requireAuth, async (req, res) => {
  const catalog = await listVenuesCatalog(
    parseCatalogFilter(req.query as Record<string, unknown>),
  );
  res.json({ venues: catalog.venues, cities: catalog.cities });
});

router.post("/party-admin/venues", requireAuth, async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const parsed = validateCreateVenue(body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const venue = await createVenue(parsed.value);
  res.status(201).json({ venue });
});

router.delete("/party-admin/venues/:id", requireAuth, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const ok = await deleteVenue(id);
  if (!ok) {
    res.status(404).json({ error: "venue not found" });
    return;
  }
  res.json({ ok: true });
});

router.post("/party-admin/scripts", requireAuth, async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const parsed = validateCreateScript(body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const script = await createScript(parsed.value);
  res.status(201).json({ script });
});

router.delete("/party-admin/scripts/:id", requireAuth, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const ok = await deleteScript(id);
  if (!ok) {
    res.status(404).json({ error: "script not found" });
    return;
  }
  res.json({ ok: true });
});

router.get("/party-admin/events", requireAuth, async (req, res) => {
  const events = await listEvents();
  // v55：每團附票根 Flex——管理頁多選分享（照缺一角）改送票根卡
  // 本體，不再只送純文字；組法與 /g 頁分享同一支（party-ticket-flex），
  // 連結優先 LIFF 深連結（partyReviewUrl），組不起來就省略欄位、
  // 前端自動退回文字分享。已取消的團不附（不會被選來分享）。
  const scripts = await listScripts().catch(() => []);
  const scriptByName = new Map(scripts.map((s) => [s.name, s]));
  const origin = `${req.protocol}://${req.get("host")}`;
  const withFlex = events.map((ev) => {
    if (ev.status === "cancelled") return ev;
    try {
      const url = (process.env.PARTY_LIFF_ID || "").trim()
        ? partyReviewUrl(ev.code)
        : `${origin}/g/${ev.code}`;
      const ticketFlex = buildTicketFlexMessage(
        ticketFlexDataFromEvent(ev, { url, script: scriptByName.get(ev.title) ?? null }),
      );
      return { ...ev, ticketFlex };
    } catch {
      return ev;
    }
  });
  res.json({ events: withFlex });
});

router.post("/party-admin/events", requireAuth, async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const parsed = validateCreateEvent(body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const event = await createEvent(parsed.value);
  res.status(201).json({ event });
});

// v26：貼上揪團文——解析成多團草稿（不建團），主揪在管理頁逐團
// 可改再用 batch 一次建立。解析不到的欄位留空、不硬猜。
router.post("/party-admin/events/paste", requireAuth, async (req, res) => {
  const text = String((req.body as Record<string, unknown> | undefined)?.text ?? "");
  if (!text.trim()) {
    res.status(400).json({ error: "text 必填" });
    return;
  }
  if (text.length > 20000) {
    res.status(400).json({ error: "text 太長（上限 20000 字）" });
    return;
  }
  res.json({ drafts: parsePartyPaste(text) });
});

// v26：一次建立多團——逐團驗證，成功的照建、失敗的回報原因（不整批回滾）
router.post("/party-admin/events/batch", requireAuth, async (req, res) => {
  const list = (req.body as Record<string, unknown> | undefined)?.events;
  if (!Array.isArray(list) || list.length === 0) {
    res.status(400).json({ error: "events 必須是非空陣列" });
    return;
  }
  if (list.length > 20) {
    res.status(400).json({ error: "一次最多建立 20 團" });
    return;
  }
  const results: Array<{ ok: boolean; code?: string; title?: string; error?: string }> = [];
  for (const raw of list) {
    const parsed = validateCreateEvent((raw ?? {}) as Record<string, unknown>);
    if (!parsed.ok) {
      results.push({ ok: false, title: String((raw as Record<string, unknown>)?.title ?? ""), error: parsed.error });
      continue;
    }
    const event = await createEvent(parsed.value);
    results.push({ ok: true, code: event.code, title: event.title });
  }
  res.status(201).json({ created: results.filter((r) => r.ok).length, results });
});

// v6：改時間——更新 startsAt 後 push 通知有 LINE 身分的報名者與站主
// （通知在 party-bot，失敗只記 log、不擋操作；回應附 notified/skipped）。
router.post("/party-admin/events/:id/reschedule", requireAuth, async (req, res) => {
  const startsAt = Number((req.body as Record<string, unknown> | undefined)?.startsAt);
  if (!Number.isFinite(startsAt) || startsAt <= 0) {
    res.status(400).json({ error: "startsAt 必須是 epoch ms" });
    return;
  }
  // v29：改時間也不能改到過去日期（與開團同一條規則）。
  const pastErr = pastEventDateError(startsAt);
  if (pastErr) {
    res.status(400).json({ error: pastErr });
    return;
  }
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const event = await updateEventStartsAt(id, Math.floor(startsAt));
  if (!event) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  const notify = await notifyEventTimeChanged(event);
  res.json({ event, notify });
});

// v22：補填/更換 LINE 群組邀請連結（"" = 清除）。被接受的成員會在
// /g 頁看到「加入 LINE 群組」按鈕，之後新接受的人通知也會附連結。
router.post("/party-admin/events/:id/group-url", requireAuth, async (req, res) => {
  const groupUrl = cleanGroupUrl((req.body ?? {}).groupUrl);
  if (groupUrl === null) {
    res.status(400).json({ error: "groupUrl 必須是 https://line.me/ 開頭的群組邀請連結（最多 500 字），或留空清除" });
    return;
  }
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const event = await updateEventGroupUrl(id, groupUrl);
  if (!event) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  res.json({ ok: true, event });
});

// v26：清單上直接調缺額（缺女/缺男/不限步進）。逐欄 0–20、
// 總數不得超過團人數；service 比照開團公式重算 seatsTaken。
router.post("/party-admin/events/:id/needs", requireAuth, async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const vals = {
    needFemale: Number(body.needFemale),
    needMale: Number(body.needMale),
    needAny: Number(body.needAny),
  };
  for (const [k, v] of Object.entries(vals)) {
    if (!Number.isInteger(v) || v < 0 || v > 20) {
      res.status(400).json({ error: `${k} 必須是 0–20 的整數` });
      return;
    }
  }
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const existing = await getEventById(id);
  if (!existing) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  const sum = vals.needFemale + vals.needMale + vals.needAny;
  if (sum > existing.seatsTotal) {
    res.status(400).json({ error: `缺額總數 ${sum} 超過團人數 ${existing.seatsTotal}` });
    return;
  }
  const event = await updateEventNeeds(id, vals);
  if (!event) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  res.json({ ok: true, event });
});

// v23：站主自測——送一筆測試申請（假身分「測試小明」）並比照真申請
// 推播通知站主本人，讓站主在手機上完整練一次審核流程（點卡→審核頁
// →收/婉拒）。測試申請不佔名額、申請人向推播全面略過（party-bot）。
router.post("/party-admin/events/:id/test-join", requireAuth, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const result = await createTestApplication(id);
  if (!result) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  await notifyOwnerOfApplication(result.event, result.join);
  res.json({ event: result.event, join: result.join });
});

// v6→v26：取消整團——先取快照通知報名者，再改狀態 cancelled 歸檔
// （不刪除；/g 顯示已取消、管理頁進「以前的團」）。已取消再取消 → 404。
router.post("/party-admin/events/:id/cancel", requireAuth, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const snapshot = await cancelEvent(id);
  if (!snapshot) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  const notify = await notifyEventCancelled(snapshot);
  res.json({ ok: true, notify });
});

// v14：審核「收」——pending → accepted 開始佔位，成功後 push 申請者
// 「已被接受」。額滿時 service 回 full → 409，不硬塞。
router.post("/party-admin/events/:id/joins/:joinId/accept", requireAuth, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const joinId = Array.isArray(req.params.joinId) ? req.params.joinId[0] : req.params.joinId;
  const result = await acceptJoin(id, joinId);
  if (result.kind === "notfound") {
    res.status(404).json({ error: "event or join not found" });
    return;
  }
  if (result.kind === "full") {
    res.status(409).json({ error: "已額滿，無法再收", event: result.event });
    return;
  }
  if (result.kind === "notpending") {
    res.status(409).json({ error: "這筆申請已處理", event: result.event });
    return;
  }
  await notifyJoinAccepted(result.event, result.join);
  res.json({ event: result.event, join: result.join });
});

// v14：審核「婉拒」——pending → declined（改狀態不刪列），push 申請者。
router.post("/party-admin/events/:id/joins/:joinId/decline", requireAuth, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const joinId = Array.isArray(req.params.joinId) ? req.params.joinId[0] : req.params.joinId;
  const result = await declineJoin(id, joinId);
  if (result.kind === "notfound") {
    res.status(404).json({ error: "event or join not found" });
    return;
  }
  if (result.kind !== "ok") {
    res.status(409).json({ error: "這筆申請已處理", event: result.event });
    return;
  }
  await notifyJoinDeclined(result.event, result.join);
  res.json({ event: result.event, join: result.join });
});

// v6：移除單筆報名（主揪清掉測試/誤報名單）；人數即時重算。
// v20：移除的是已收的人且因此騰出名額 → 通知第一位候補者。
router.delete("/party-admin/events/:id/joins/:joinId", requireAuth, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const joinId = Array.isArray(req.params.joinId) ? req.params.joinId[0] : req.params.joinId;
  const before = await getEventById(id);
  const removedJoin = before?.joins.find((j) => j.id === joinId);
  const event = await removeJoin(id, joinId);
  if (!event) {
    res.status(404).json({ error: "event or join not found" });
    return;
  }
  // v23：移除的是測試申請不算騰出名額（本來就不佔位），不通知候補。
  if (removedJoin?.status === "accepted" && !removedJoin.isTest) {
    await notifyWaitlistSpotAvailable(event);
  }
  res.json({ event });
});

router.post("/party-admin/events/:id/status", requireAuth, async (req, res) => {
  const status = (req.body as Record<string, unknown> | undefined)?.status;
  if (status !== "open" && status !== "closed") {
    res.status(400).json({ error: "status 必須是 open 或 closed" });
    return;
  }
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const event = await setEventStatus(id, status);
  if (!event) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  res.json({ event });
});

router.delete("/party-admin/events/:id", requireAuth, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const ok = await deleteEvent(id);
  if (!ok) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  res.json({ ok: true });
});

// v21：劇本頁資料回報（訪客在 /s 頁尾送出）——管理頁看全文。
router.get("/party-admin/script-reports", requireAuth, async (_req, res) => {
  const reports = await listScriptReports();
  res.json({ reports });
});

// v64：許願清單（訪客在 /party 許的願，新到舊）。
router.get("/party-admin/wishes", requireAuth, async (_req, res) => {
  const wishes = await listWishes();
  res.json({ wishes });
});

// v21：劇本評論管理——最近 100 筆（附劇本名），可刪除。
router.get("/party-admin/script-comments", requireAuth, async (_req, res) => {
  const comments = await listRecentScriptComments(100);
  res.json({ comments });
});

router.delete("/party-admin/script-comments/:id", requireAuth, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const ok = await deleteScriptComment(id);
  if (!ok) {
    res.status(404).json({ error: "comment not found" });
    return;
  }
  res.json({ ok: true });
});

// v26：團頁留言管理（比照劇本評論；刪父留言連同直接回覆一併刪）
router.get("/party-admin/event-comments", requireAuth, async (_req, res) => {
  const comments = await listRecentEventComments(100);
  res.json({ comments });
});

router.delete("/party-admin/event-comments/:id", requireAuth, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const ok = await deleteEventComment(id);
  if (!ok) {
    res.status(404).json({ error: "comment not found" });
    return;
  }
  res.json({ ok: true });
});

export default router;
