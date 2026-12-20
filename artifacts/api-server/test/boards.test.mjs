// 網站看板今日行程(getTodaySchedule,calendar.ts)的 stub 測試:
//   node --test test/boards.test.mjs
// 上游是 Google Calendar API(服務帳號 JWT 換 token + events.list),
// fixture 照 Google Calendar API 的公開回應形狀,不打真 API。
// 重點:只取今天(Asia/Taipei 00:00–24:00)的事件、欄位映射正確;
// 功能未啟用或上游失敗 → 空清單,不丟例外。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import express from "express";
import { generateKeyPairSync } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

// 服務帳號 JWT 要真的簽得出 RS256,所以測試用一組現生的一次性 RSA 金鑰。
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const privatePem = privateKey.export({ type: "pkcs8", format: "pem" });
process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({
  client_email: "boards-test@example.iam.gserviceaccount.com",
  private_key: privatePem,
});
process.env.GOOGLE_CALENDAR_ID = "owner@example.com";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `boards-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export * from "./src/lib/services/calendar.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  logLevel: "silent",
});

function taipeiToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

const EVENTS = {
  items: [
    {
      summary: "合庫口試模擬",
      location: "北科大",
      start: { dateTime: "2026-12-20T10:00:00+08:00" },
      end: { dateTime: "2026-12-20T11:30:00+08:00" },
    },
    {
      summary: "劇本殺場次",
      start: { date: "2026-12-20" },
      end: { date: "2026-12-21" },
    },
    {
      summary: "  ",
      start: { dateTime: "2026-12-20T19:00:00+08:00" },
      end: { dateTime: "2026-12-20T20:00:00+08:00" },
    },
  ],
};

let eventsMode = "ok"; // ok | fail500
let lastEventsQuery = null;
// route 層測試要真打本機 HTTP,先把真 fetch 存起來再裝 stub。
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u === "https://oauth2.googleapis.com/token") {
    assert.equal(init.method, "POST");
    return new Response(JSON.stringify({ access_token: "test-token", expires_in: 3600 }), {
      status: 200,
    });
  }
  if (u.startsWith("https://www.googleapis.com/calendar/v3/calendars/")) {
    lastEventsQuery = new URL(u).searchParams;
    if (eventsMode === "fail500") return new Response("", { status: 500 });
    return new Response(JSON.stringify(EVENTS), { status: 200 });
  }
  return new Response("", { status: 404 });
};

const svc = await import(pathToFileURL(bundlePath).href);

test("today:只查今天 00:00–24:00(+08:00),事件欄位映射正確", async () => {
  const today = taipeiToday();
  const data = await svc.getTodaySchedule();
  assert.equal(data.date, today);
  assert.equal(lastEventsQuery.get("timeMin"), `${today}T00:00:00+08:00`);
  const timeMax = lastEventsQuery.get("timeMax");
  assert.match(timeMax, /T00:00:00\+08:00$/);
  assert.notEqual(timeMax.slice(0, 10), today); // 次日 00:00

  assert.equal(data.events.length, 3);
  assert.deepEqual(data.events[0], {
    title: "合庫口試模擬",
    location: "北科大",
    allDay: false,
    start: "2026-12-20T10:00:00+08:00",
    end: "2026-12-20T11:30:00+08:00",
  });
  assert.deepEqual(data.events[1], {
    title: "劇本殺場次",
    location: null,
    allDay: true,
    start: "2026-12-20",
    end: "2026-12-21",
  });
  // 空白標題退回 (無標題),沒地點 → null
  assert.equal(data.events[2].title, "(無標題)");
  assert.equal(data.events[2].location, null);
});

test("today:上游 events 失敗 → 空清單不丟例外", async () => {
  eventsMode = "fail500";
  const data = await svc.getTodaySchedule();
  assert.deepEqual(data.events, []);
  assert.equal(data.date, taipeiToday());
  eventsMode = "ok";
});

// ── route 層 BOARDS_SECRET 檢查(真 HTTP 行為) ──────────────
// bundle 路由本體掛上 express 真打,驗三態:env 未設定 → 開放 200;
// 有設定、沒帶 header → 401;帶錯 → 401;帶對 → 200。
// express/cors 有 dynamic require,不能包進純 ESM bundle(會炸 tty),
// 所以 packages 設 external、bundle 寫進套件目錄讓 bare import 解析
// 得到 node_modules;import 完立刻刪檔。
const routeBundlePath = path.join(artifactDir, `.boards-route-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export { default } from "./src/routes/boards.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
  outfile: routeBundlePath,
  logLevel: "silent",
});
const routeMod = await import(pathToFileURL(routeBundlePath).href);
await import("node:fs").then((fs) => fs.promises.unlink(routeBundlePath).catch(() => {}));
const routeApp = express();
routeApp.use("/api", routeMod.default);
const routeServer = routeApp.listen(0);
await new Promise((resolve) => routeServer.once("listening", resolve));
routeServer.unref();
const routeBase = `http://127.0.0.1:${routeServer.address().port}`;
after(() => routeServer.close());

test("route:BOARDS_SECRET 未設定 → 200 開放", async () => {
  delete process.env.BOARDS_SECRET;
  const res = await realFetch(`${routeBase}/api/boards/today`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.events.length, 3);
});

test("route:BOARDS_SECRET 有設定、沒帶 header → 401", async () => {
  process.env.BOARDS_SECRET = "test-boards-secret";
  try {
    const res = await realFetch(`${routeBase}/api/boards/today`);
    assert.equal(res.status, 401);
    const data = await res.json();
    assert.equal(data.error, "unauthorized");
  } finally {
    delete process.env.BOARDS_SECRET;
  }
});

test("route:BOARDS_SECRET 有設定、帶錯密鑰 → 401", async () => {
  process.env.BOARDS_SECRET = "test-boards-secret";
  try {
    const res = await realFetch(`${routeBase}/api/boards/today`, {
      headers: { "X-Boards-Secret": "wrong-secret-value" },
    });
    assert.equal(res.status, 401);
  } finally {
    delete process.env.BOARDS_SECRET;
  }
});

test("route:BOARDS_SECRET 有設定、帶正確密鑰 → 200", async () => {
  process.env.BOARDS_SECRET = "test-boards-secret";
  try {
    const res = await realFetch(`${routeBase}/api/boards/today`, {
      headers: { "X-Boards-Secret": "test-boards-secret" },
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.events.length, 3);
    assert.equal(data.events[0].title, "合庫口試模擬");
  } finally {
    delete process.env.BOARDS_SECRET;
  }
});

test("today:行事曆未設定 env → 空清單且不打上游", async () => {
  const savedJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  const savedId = process.env.GOOGLE_CALENDAR_ID;
  delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  delete process.env.GOOGLE_CALENDAR_ID;
  let fetchCalled = false;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return new Response("", { status: 500 });
  };
  try {
    const data = await svc.getTodaySchedule();
    assert.deepEqual(data.events, []);
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = origFetch;
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = savedJson;
    process.env.GOOGLE_CALENDAR_ID = savedId;
  }
});
