// 發票+台彩開獎(lottery.ts)的 stub 測試:
//   node --test test/lottery.test.mjs
// 比照 fx.test.mjs:esbuild 打包 + fetch stub。
// 發票 fixture 照財政部 invoice.xml 的真實形狀(115年 09~10月那期);
// 台彩 fixture 照台彩官方 API 的真實形狀(開源專案 adsandcode/
// taiwan-lottery 於 2026-10 錄下的官方回應:大樂透第 115000098 期、
// 威力彩第 115000085 期),不打真 API。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `lottery-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export * from "./src/lib/services/lottery.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  logLevel: "silent",
});

const INVOICE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<item>
  <title><![CDATA[115年 09~10月]]></title>
  <description><![CDATA[<p>特別獎：97606522</p><p>特獎：76160702</p><p>頭獎：02096005、28745017、76740352</p>]]></description>
</item>
<item>
  <title><![CDATA[115年 07~08月]]></title>
  <description><![CDATA[<p>特別獎：89996565</p><p>特獎：91098182</p><p>頭獎：54348835、44991397、06595111</p>]]></description>
</item>
</channel></rss>`;

const LOTTO649 = {
  rtCode: 0,
  content: {
    totalSize: 1,
    lotto649Res: [
      {
        period: 115000098,
        lotteryDate: "2026-10-20T00:00:00",
        drawNumberSize: [2, 5, 19, 33, 40, 43, 6],
        jackpotAssign: { prize: 31066556, winnerCount: 0, perPrize: 0 },
      },
    ],
  },
};

const SUPERLOTTO = {
  rtCode: 0,
  content: {
    totalSize: 1,
    superLotto638Res: [
      {
        period: 115000085,
        lotteryDate: "2026-10-22T00:00:00",
        drawNumberSize: [1, 9, 10, 21, 22, 31, 6],
        super638JackpotAssign: { prize: 15899596, winnerCount: 0, perPrize: 0 },
      },
    ],
  },
};

const DAILY539 = {
  rtCode: 0,
  content: {
    totalSize: 1,
    daily539Res: [
      {
        period: 115000256,
        lotteryDate: "2026-10-22T00:00:00",
        drawNumberSize: [3, 8, 14, 23, 28],
        daily539JackpotAssign: { prize: 24000000, winnerCount: 4, perPrize: 6000000 },
      },
    ],
  },
};

globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("invoice.xml")) return new Response(INVOICE_XML, { status: 200 });
  if (u.includes("Lotto649Result")) return new Response(JSON.stringify(LOTTO649), { status: 200 });
  if (u.includes("SuperLotto638Result")) return new Response(JSON.stringify(SUPERLOTTO), { status: 200 });
  if (u.includes("Daily539Result")) return new Response(JSON.stringify(DAILY539), { status: 200 });
  return new Response("", { status: 404 });
};

const svc = await import(pathToFileURL(bundlePath).href);

test("意圖:發票/對獎/台彩", () => {
  assert.deepEqual(svc.parseLotteryIntent("發票開獎"), { kind: "invoice" });
  assert.deepEqual(svc.parseLotteryIntent("發票 97606522"), { kind: "invoice-check", digits: "97606522" });
  assert.deepEqual(svc.parseLotteryIntent("發票 末三碼 522"), { kind: "invoice-check", digits: "522" });
  assert.equal(svc.parseLotteryIntent("威力彩開獎")?.game?.id, "superlotto");
  assert.equal(svc.parseLotteryIntent("大樂透")?.game?.id, "lotto649");
  assert.equal(svc.parseLotteryIntent("今彩539")?.game?.id, "daily539");
  assert.deepEqual(svc.parseLotteryIntent("台彩開獎"), { kind: "lotto-all" });
  assert.equal(svc.parseLotteryIntent("台北到花蓮"), null);
  assert.equal(svc.parseLotteryIntent("樂透多少錢"), null);
});

test("回覆:發票最新一期號碼", async () => {
  const msgs = await svc.lotteryReply({ kind: "invoice" });
  assert.match(msgs[0].text, /115年 09~10月/);
  assert.match(msgs[0].text, /97606522/);
  assert.match(msgs[0].text, /02096005/);
});

test("回覆:發票對獎(特別獎/末三碼/沒中)", async () => {
  const win = await svc.lotteryReply({ kind: "invoice-check", digits: "97606522" });
  assert.match(win[0].text, /特別獎/);
  const tail = await svc.lotteryReply({ kind: "invoice-check", digits: "005" });
  assert.match(tail[0].text, /六獎 200/);
  const lose = await svc.lotteryReply({ kind: "invoice-check", digits: "11111111" });
  assert.match(lose[0].text, /沒中/);
});

test("回覆:大樂透含特別號、威力彩含第二區、539 五碼", async () => {
  const g = (id) => svc.parseLotteryIntent(id === "lotto649" ? "大樂透" : id === "superlotto" ? "威力彩" : "今彩539");
  const l649 = await svc.lotteryReply(g("lotto649"));
  assert.match(l649[0].text, /115000098/);
  assert.match(l649[0].text, /02 05 19 33 40 43/);
  assert.match(l649[0].text, /特別號 06/);
  assert.match(l649[0].text, /槓龜/);
  const sup = await svc.lotteryReply(g("superlotto"));
  assert.match(sup[0].text, /01 09 10 21 22 31/);
  assert.match(sup[0].text, /第二區 06/);
  const d539 = await svc.lotteryReply(g("daily539"));
  assert.match(d539[0].text, /03 08 14 23 28/);
  assert.match(d539[0].text, /4 注中獎/);
});

test("回覆:台彩全覽三種都有", async () => {
  const msgs = await svc.lotteryReply({ kind: "lotto-all" });
  assert.match(msgs[0].text, /威力彩/);
  assert.match(msgs[0].text, /大樂透/);
  assert.match(msgs[0].text, /今彩539/);
});
