// 揪團 × LINE 機器人整合(services/party-bot.ts + router.ts 揪團入口 +
// line-webhook 傳 userId 給 routePostback)的測試:
//   node --test test/party-bot.test.mjs
// 重點:
//  - 傳「揪團」→ Flex carousel 列 open/未過期/未額滿的團(上限 10),
//    卡片含 [加入] postback 與 [看詳情] /g 連結;沒團回友善文字。
//  - postback 加入:用 webhook userId + LINE profile 顯示名寫進
//    party_joins(走 party service);成功回人數、重複回「已經報名」,
//    滿團/截止/過期/不存在各有明確訊息。
//  - 加入成功 → push 通知站主(OWNER_LINE_USER_ID),格式照規格;
//    重複加入不重複通知。
// LINE API 全用 fetch stub 攔截(profile 查名、push 紀錄),不打真 LINE。
// DB:刻意不設 DATABASE_URL,走 party service 的 in-memory 退路。
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.NODE_ENV = "production"; // 讓 lib/logger 不要啟 pino-pretty transport
process.env.OWNER_LINE_USER_ID = "U_OWNER_TEST";
process.env.PARTY_LIFF_ID = "2013488028-YjRzqzN3"; // v15:站主審核深連結組 LIFF URL 用
process.env.LINE_CHANNEL_ACCESS_TOKEN = ["test", "token"].join("-");
delete process.env.DATABASE_URL;
delete process.env.PUBLIC_URL; // /g 連結退回正式網域預設值

const OWNER = "U_OWNER_TEST";
const AMIN = "U_AMIN";
const BOB = "U_BOB";

// ── fetch stub:只攔 LINE API(profile/push),其餘一律 404 ─────────
const pushCalls = [];
const PROFILE_NAMES = { [AMIN]: "阿明", [BOB]: "小寶" };
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith("https://api.line.me/v2/bot/profile/")) {
    const uid = decodeURIComponent(u.slice("https://api.line.me/v2/bot/profile/".length));
    const name = PROFILE_NAMES[uid];
    if (!name) {
      return new Response("{}", { status: 404, headers: { "Content-Type": "application/json" } });
    }
    return Response.json({ displayName: name, userId: uid });
  }
  if (u === "https://api.line.me/v2/bot/message/push") {
    pushCalls.push(JSON.parse(init?.body ?? "{}"));
    return Response.json({});
  }
  if (u.startsWith("https://api.line.me/")) return Response.json({});
  return new Response("", { status: 404, headers: { "Content-Type": "text/plain" } });
};

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// bundle 要放在 artifact 目錄內,external 的 pino 等套件才解析得到
// node_modules(放 os.tmpdir() 會 ERR_MODULE_NOT_FOUND,比照 agent-bridge.test)。
const bundlePath = path.join(artifactDir, `.party-bot-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents:
      'export { routeMessage, routePostback } from "./src/lib/services/router.ts";\n' +
      'export { hasPartyKeyword } from "./src/lib/services/party-bot.ts";\n' +
      'export * as party from "./src/lib/services/party.ts";\n',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  // pino 不能 bundle(正式 build 用 esbuild-plugin-pino 處理);
  // 測試改 external,從 node_modules 載真品(比照 agent-bridge.test)。
  external: ["express", "drizzle-orm", "@workspace/db", "pino", "pino-http", "thread-stream"],
  logLevel: "silent",
});
const { routeMessage, routePostback, hasPartyKeyword, party } = await import(
  pathToFileURL(bundlePath).href
);

const CTX = { botName: "測試機器人", introMessage: "intro", websiteUrl: "https://example.com" };
const FUTURE = Date.now() + 7 * 24 * 3600 * 1000;

function makeEvent(over = {}) {
  return party.createEvent({
    type: "larp",
    title: "無盡夏的謊言",
    startsAt: FUTURE,
    city: "台北",
    venue: "優雅謀殺",
    fee: 900,
    seatsTotal: 6,
    seatsTaken: 3,
    needNote: "缺 3 女",
    contactNote: "",
    hostName: "不說",
    ...over,
  });
}

function textOf(msgs) {
  return msgs.map((m) => m.text ?? "").join("\n");
}

beforeEach(() => {
  party.__resetPartyMemory();
  pushCalls.length = 0;
});

test("關鍵字:含「揪團」才成立", () => {
  assert.equal(hasPartyKeyword("揪團"), true);
  assert.equal(hasPartyKeyword("這週末有揪團嗎"), true);
  assert.equal(hasPartyKeyword("揪人打球"), false);
  assert.equal(hasPartyKeyword("今天天氣如何"), false);
});

test("查團:沒有團時回友善文字", async () => {
  const msgs = await routeMessage("揪團", CTX, AMIN);
  assert.equal(msgs.length, 1);
  assert.match(textOf(msgs), /目前沒有缺人的團/);
});

test("查團:Flex carousel 票根卡內容與兩顆鈕", async () => {
  const ev = await makeEvent();
  const msgs = await routeMessage("揪團", CTX, AMIN);
  assert.equal(msgs.length, 1);
  const flex = msgs[0];
  assert.equal(flex.type, "flex");
  assert.equal(flex.contents.type, "carousel");
  assert.equal(flex.contents.contents.length, 1);
  const bubble = flex.contents.contents[0];
  const bubbleJson = JSON.stringify(bubble);
  assert.match(bubbleJson, /無盡夏的謊言/);
  assert.match(bubbleJson, /劇本殺・6 人本/);
  assert.match(bubbleJson, /900 元/);
  assert.match(bubbleJson, /台北-優雅謀殺/);
  assert.match(bubbleJson, /缺 3 女/);
  // v27 票根卡:開放態淡藍底、存根直字「加入」、缺額大字天藍
  assert.equal(bubble.body.backgroundColor, "#F0F9FF");
  assert.match(bubbleJson, /"text":"加"/);
  assert.match(bubbleJson, /"text":"入"/);
  assert.match(bubbleJson, /"text":"3","size":"xxl"/);
  const [joinBtn, detailBtn] = bubble.footer.contents;
  assert.equal(joinBtn.action.type, "postback");
  assert.equal(joinBtn.action.data, `s=party&act=join&code=${ev.code}`);
  assert.equal(detailBtn.action.type, "uri");
  assert.equal(detailBtn.action.uri, `https://line-bot-api-sxhz.onrender.com/g/${ev.code}`);
});

test("查團:額滿的團不列,過期的團不列", async () => {
  await makeEvent({ title: "額滿團", seatsTotal: 2, seatsTaken: 2 });
  await makeEvent({ title: "過期團", startsAt: Date.now() - 3600 * 1000 });
  const msgs = await routeMessage("揪團", CTX, AMIN);
  assert.match(textOf(msgs), /目前沒有缺人的團/);
});

test("查團:carousel 上限 10 張", async () => {
  for (let i = 0; i < 12; i++) {
    await makeEvent({ title: `測試團 ${i}` });
  }
  const msgs = await routeMessage("揪團", CTX, AMIN);
  assert.equal(msgs[0].contents.contents.length, 10);
});

test("postback s=party(無 act)回到揪團列表", async () => {
  await makeEvent();
  const msgs = await routePostback("s=party", CTX, AMIN);
  assert.equal(msgs[0].type, "flex");
  assert.equal(msgs[0].contents.type, "carousel");
});

test("申請（v14）:送出申請回「申請中」,狀態 pending 不佔位,並 push 通知站主", async () => {
  const ev = await makeEvent({ coverUrl: "https://example.com/cover.jpg" });
  const msgs = await routePostback(`s=party&act=join&code=${ev.code}`, CTX, AMIN);
  const text = textOf(msgs);
  assert.match(text, /申請已送出/);
  assert.match(text, /等團主確認/);
  // 申請真的寫進 party service,狀態 pending、不佔位(headcount 仍 3)
  const after = await party.getEventByCode(ev.code);
  assert.equal(after.joins.length, 1);
  assert.equal(after.joins[0].lineUserId, AMIN);
  assert.equal(after.joins[0].displayName, "阿明");
  assert.equal(after.joins[0].status, "pending");
  assert.equal(after.headcount, 3);
  assert.equal(after.spotsLeft, 3);
  // 站主通知:一則 push,內含 Flex 卡 + 純文字版兩則訊息(v15)
  assert.equal(pushCalls.length, 1);
  assert.equal(pushCalls[0].to, OWNER);
  assert.equal(pushCalls[0].messages.length, 2);
  const [flexMsg, textMsg] = pushCalls[0].messages;
  // 第一則 Flex:altText 含團名+申請者名,卡片含封面 hero 與 LIFF 審核連結
  assert.equal(flexMsg.type, "flex");
  assert.match(flexMsg.altText, /《無盡夏的謊言》收到新申請：阿明/);
  const bubbleJson = JSON.stringify(flexMsg.contents);
  assert.match(bubbleJson, /https:\/\/example\.com\/cover\.jpg/);
  // v22：申請者改頭像＋顯示名稱橫列（bot 申請無頭像，只有名字粗體）
  assert.match(bubbleJson, /"text":"阿明"/);
  const reviewBtn = flexMsg.contents.footer.contents[0];
  assert.equal(reviewBtn.action.type, "uri");
  // v22：按鈕改「審核這筆申請」，深連結帶 focus 直達該筆申請
  assert.equal(reviewBtn.action.label, "審核這筆申請");
  assert.equal(reviewBtn.action.uri, `https://liff.line.me/2013488028-YjRzqzN3/g/${ev.code}?focus=${after.joins[0].id}`);
  // 第二則純文字版:完整資訊 + 審核連結（v22 連結同帶 focus）
  assert.equal(
    textMsg.text,
    `《無盡夏的謊言》收到新申請：阿明\n目前 3/6 人，還缺 3 人（另有 1 人申請中）——到團頁或管理頁按「收」審核\n審核連結：https://liff.line.me/2013488028-YjRzqzN3/g/${ev.code}?focus=${after.joins[0].id}`,
  );
});

test("申請:重複申請回「已經申請了」,不重複通知站主", async () => {
  const ev = await makeEvent();
  const data = `s=party&act=join&code=${ev.code}`;
  await routePostback(data, CTX, AMIN);
  const msgs = await routePostback(data, CTX, AMIN);
  assert.match(textOf(msgs), /你已經申請了/);
  const after = await party.getEventByCode(ev.code);
  assert.equal(after.joins.length, 1);
  assert.equal(pushCalls.length, 1);
});

test("申請:accepted 額滿後新申請回額滿訊息(pending 不算滿)", async () => {
  const ev = await makeEvent({ seatsTotal: 2, seatsTaken: 1 });
  const data = `s=party&act=join&code=${ev.code}`;
  const first = await routePostback(data, CTX, AMIN);
  assert.match(textOf(first), /申請已送出/);
  // 團主收了阿明 → accepted 2/2 額滿;小寶再申請 → 額滿
  const cur = await party.getEventByCode(ev.code);
  const acc = await party.acceptJoin(ev.id, cur.joins[0].id);
  assert.equal(acc.kind, "ok");
  const second = await routePostback(data, CTX, BOB);
  assert.match(textOf(second), /已經額滿/);
  assert.equal(pushCalls.length, 1); // 只有申請那次有通知(直接呼叫 service 收人不推)
});

test("加入:已截止(closed)回截止訊息", async () => {
  const ev = await makeEvent();
  await party.setEventStatus(ev.id, "closed");
  const msgs = await routePostback(`s=party&act=join&code=${ev.code}`, CTX, AMIN);
  assert.match(textOf(msgs), /已經截止報名/);
  assert.equal(pushCalls.length, 0);
});

test("加入:已過期(開始時間已過)回截止訊息", async () => {
  const ev = await makeEvent({ startsAt: Date.now() - 3600 * 1000 });
  const msgs = await routePostback(`s=party&act=join&code=${ev.code}`, CTX, AMIN);
  assert.match(textOf(msgs), /已經截止報名/);
  assert.equal(pushCalls.length, 0);
});

test("加入:不存在的短碼回找不到", async () => {
  const msgs = await routePostback("s=party&act=join&code=zzzzzzzz", CTX, AMIN);
  assert.match(textOf(msgs), /找不到這團/);
});

test("加入:沒有 userId 時回友善說明", async () => {
  const ev = await makeEvent();
  const msgs = await routePostback(`s=party&act=join&code=${ev.code}`, CTX, undefined);
  assert.match(textOf(msgs), /認得你是誰/);
  const after = await party.getEventByCode(ev.code);
  assert.equal(after.joins.length, 0);
});
