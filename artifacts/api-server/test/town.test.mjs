// AI 小鎮代理(town.ts)的 stub 測試:
//   node --test test/town.test.mjs
// 上游是桌機小鎮服務(Funnel + X-Town-Secret),fixture 照桌機
// service.py 的契約與 web/state.json 的真形狀,不打真 API。
// 重點:密鑰只在後端轉打時帶上;上游失敗 state 回 null 不崩、
// announce 用 reason 分流;未設定 env 時功能停用不打上游。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.TOWN_API_URL = "https://town.example.test/town";
process.env.TOWN_SECRET = "test-town-secret";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `town-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export * from "./src/lib/services/town.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  logLevel: "silent",
});

// 照桌機 web/state.json 真形狀造的假狀態(欄位/型別一致,內容縮減)
const TOWN_STATE = {
  tick: 52,
  time: "第3天 12:00",
  brain_mode: "strata",
  places: {
    廣場: { x: 50, y: 46 },
    麵包店: { x: 24, y: 24 },
    咖啡店: { x: 76, y: 24 },
    雜貨店: { x: 24, y: 72 },
    河邊: { x: 78, y: 74 },
  },
  announcements: [
    { tick: 6, time: "第1天 14:00", text: "河邊新涼亭落成,命名為『望月亭』。" },
  ],
  dialogues: [
    {
      time: "第3天 11:00",
      place: "河邊",
      a: "黑社會老大",
      b: "郵差",
      topic: "茶會登記",
      lines: ["黑社會老大:茶會你去不去?", "郵差:去,我幫大家送信順便登記。"],
    },
  ],
  events_tail: [
    { tick: 51, time: "第3天 11:00", kind: "meet", text: "黑社會老大和郵差在河邊聊了起來" },
  ],
  residents: [
    {
      id: "boss",
      name: "黑社會老大",
      job: "黑道老大",
      intro: "他決定親自出馬走一趟。",
      trait: "講義氣、嗓門大。",
      home: "老大宅",
      place: "河邊",
      activity: "午休",
      money: 821,
      mood: 100,
      x: 74,
      y: 71,
      memory: ["聽說望月亭週日要辦茶會"],
    },
  ],
  service: { tick_seconds: 240, port: 8893, resumed_from: "latest.json" },
};

// 照桌機引擎第九階段回放格的真形狀造的假回放(欄位/型別一致,內容縮減)
const TOWN_REPLAY = {
  day: 3,
  tick: 52,
  time: "第3天 12:00",
  frames: [
    {
      tick: 51, day: 3, hour: 11, time: "第3天 11:00",
      pos: { boss: [74, 71, "河邊", "午休"] },
      events: [{ kind: "chat", text: "黑社會老大 與 郵差 在河邊聊天", who: null }],
      dialogue: {
        a: "boss", b: "courier", a_name: "黑社會老大", b_name: "郵差",
        place: "河邊", topic: "茶會登記",
        lines: ["黑社會老大：茶會你去不去？", "郵差：去，我幫大家送信順便登記。"],
      },
      announce: [],
    },
    {
      tick: 52, day: 3, hour: 12, time: "第3天 12:00",
      pos: { boss: [50, 46, "廣場", "散步"] },
      events: [{ kind: "announce", text: "📢 公告板新公告：「河邊新涼亭落成」", who: null }],
      dialogue: null,
      announce: ["河邊新涼亭落成,命名為『望月亭』。"],
    },
  ],
};

let upstreamMode = "ok"; // ok | fail500 | badjson
let lastCall = null; // { url, method, secret, body }
let fetchCount = 0;
globalThis.fetch = async (url, init = {}) => {
  fetchCount++;
  const u = String(url);
  lastCall = {
    url: u,
    method: init.method || "GET",
    secret: init.headers?.["X-Town-Secret"],
    body: init.body ? JSON.parse(init.body) : null,
  };
  if (upstreamMode === "fail500") return new Response("", { status: 500 });
  if (u === "https://town.example.test/town/state") {
    if (lastCall.secret !== "test-town-secret") return new Response('{"error":"unauthorized"}', { status: 401 });
    if (upstreamMode === "badjson") return new Response("not json", { status: 200 });
    return new Response(JSON.stringify(TOWN_STATE), { status: 200 });
  }
  if (u === "https://town.example.test/town/replay") {
    if (lastCall.secret !== "test-town-secret") return new Response('{"error":"unauthorized"}', { status: 401 });
    if (upstreamMode === "badjson") return new Response("not json", { status: 200 });
    return new Response(JSON.stringify(TOWN_REPLAY), { status: 200 });
  }
  if (u === "https://town.example.test/town/announce") {
    if (lastCall.secret !== "test-town-secret") return new Response('{"error":"unauthorized"}', { status: 401 });
    if (!lastCall.body?.text) return new Response('{"error":"empty text"}', { status: 400 });
    return new Response(JSON.stringify({ ok: true, queued: true, tick_now: 52 }), { status: 200 });
  }
  if (u === "https://town.example.test/town/resident") {
    if (lastCall.secret !== "test-town-secret") return new Response('{"error":"unauthorized"}', { status: 401 });
    if (!lastCall.body?.name) {
      return new Response(JSON.stringify({ error: "名字要 1 到 12 個字" }), { status: 400 });
    }
    if (lastCall.body.name === "撞名") {
      return new Response(JSON.stringify({ error: "小鎮已經有居民叫「撞名」了，換個名字吧" }), { status: 400 });
    }
    return new Response(JSON.stringify({ ok: true, resident_id: "custom1", resident: { id: "custom1" } }), { status: 200 });
  }
  return new Response("", { status: 404 });
};

const svc = await import(pathToFileURL(bundlePath).href);

test("state:轉發成功,帶密鑰打上游,狀態原樣回來", async () => {
  assert.equal(svc.isTownEnabled(), true);
  const state = await svc.fetchTownState();
  assert.equal(lastCall.url, "https://town.example.test/town/state");
  assert.equal(lastCall.method, "GET");
  assert.equal(lastCall.secret, "test-town-secret");
  assert.equal(state.tick, 52);
  assert.equal(state.time, "第3天 12:00");
  assert.equal(state.residents[0].name, "黑社會老大");
  assert.equal(state.residents[0].money, 821);
  assert.equal(state.announcements[0].text.includes("望月亭"), true);
});

test("announce:轉發成功,body 與密鑰正確", async () => {
  const r = await svc.postTownAnnounce("  明晚廣場辦星空電影夜!  ");
  assert.deepEqual(r, { ok: true });
  assert.equal(lastCall.url, "https://town.example.test/town/announce");
  assert.equal(lastCall.method, "POST");
  assert.equal(lastCall.secret, "test-town-secret");
  assert.equal(lastCall.body.text, "明晚廣場辦星空電影夜!");
});

test("announce:空白內容直接擋下,不打上游", async () => {
  const before = fetchCount;
  const r = await svc.postTownAnnounce("   ");
  assert.deepEqual(r, { ok: false, reason: "empty" });
  assert.equal(fetchCount, before);
});

test("上游失敗:state 回 null 不崩,announce 回 failed", async () => {
  upstreamMode = "fail500";
  try {
    assert.equal(await svc.fetchTownState(), null);
    assert.deepEqual(await svc.postTownAnnounce("測試公告"), { ok: false, reason: "failed" });
  } finally {
    upstreamMode = "ok";
  }
});

test("上游回壞 JSON:state 回 null 不崩", async () => {
  upstreamMode = "badjson";
  try {
    assert.equal(await svc.fetchTownState(), null);
  } finally {
    upstreamMode = "ok";
  }
});

test("resident:轉發成功,規格原樣帶密鑰打上游,回 resident_id", async () => {
  const spec = {
    name: "阿哲", job: "愛釣魚的退休船長",
    traits: { extraversion: 95, friendliness: 80, ambition: 85, thrift: 90 },
    tags: ["ENTP"], money: 1200,
    relations: [{ resident_id: "courier", value: 60, note: "老交情" }],
  };
  const r = await svc.postTownResident(spec);
  assert.deepEqual(r, { ok: true, residentId: "custom1" });
  assert.equal(lastCall.url, "https://town.example.test/town/resident");
  assert.equal(lastCall.method, "POST");
  assert.equal(lastCall.secret, "test-town-secret");
  assert.deepEqual(lastCall.body, spec);
});

test("resident:上游 400 的白話訊息原樣帶回(reason=invalid)", async () => {
  const r = await svc.postTownResident({ name: "撞名", job: "x" });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "invalid");
  assert.equal(r.message, "小鎮已經有居民叫「撞名」了，換個名字吧");
});

test("resident:body 形狀壞掉直接擋下,不打上游", async () => {
  const before = fetchCount;
  const r = await svc.postTownResident("不是物件");
  assert.equal(r.ok, false);
  assert.equal(r.reason, "invalid");
  assert.equal(fetchCount, before);
});

test("resident:上游失敗回 failed 不崩", async () => {
  upstreamMode = "fail500";
  try {
    const r = await svc.postTownResident({ name: "阿哲", job: "x" });
    assert.deepEqual(r, { ok: false, reason: "failed" });
  } finally {
    upstreamMode = "ok";
  }
});

test("replay:轉發成功,帶密鑰打上游 /replay,格原樣回來", async () => {
  const replay = await svc.fetchTownReplay();
  assert.equal(lastCall.url, "https://town.example.test/town/replay");
  assert.equal(lastCall.method, "GET");
  assert.equal(lastCall.secret, "test-town-secret");
  assert.equal(replay.day, 3);
  assert.equal(replay.frames.length, 2);
  assert.equal(replay.frames[0].pos.boss[2], "河邊");
  assert.equal(replay.frames[0].dialogue.lines.length, 2);
  assert.equal(replay.frames[1].announce[0].includes("望月亭"), true);
});

test("replay:上游失敗/壞 JSON 回 null 不崩", async () => {
  upstreamMode = "fail500";
  try {
    assert.equal(await svc.fetchTownReplay(), null);
  } finally {
    upstreamMode = "ok";
  }
  upstreamMode = "badjson";
  try {
    assert.equal(await svc.fetchTownReplay(), null);
  } finally {
    upstreamMode = "ok";
  }
});

test("未設定 env:功能停用,state 回 null、announce 回 disabled,都不打上游", async () => {
  const savedUrl = process.env.TOWN_API_URL;
  const savedSecret = process.env.TOWN_SECRET;
  delete process.env.TOWN_API_URL;
  delete process.env.TOWN_SECRET;
  try {
    assert.equal(svc.isTownEnabled(), false);
    const before = fetchCount;
    assert.equal(await svc.fetchTownState(), null);
    assert.equal(await svc.fetchTownReplay(), null);
    assert.deepEqual(await svc.postTownAnnounce("測試公告"), { ok: false, reason: "disabled" });
    assert.deepEqual(await svc.postTownResident({ name: "阿哲" }), { ok: false, reason: "disabled" });
    assert.equal(fetchCount, before);
  } finally {
    process.env.TOWN_API_URL = savedUrl;
    process.env.TOWN_SECRET = savedSecret;
  }
});
