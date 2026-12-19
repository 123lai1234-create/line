// 加密貨幣價格(crypto.ts)的 stub 測試:
//   node --test test/crypto.test.mjs
// 比照 fx.test.mjs:esbuild 打包 + fetch stub 餵 CoinGecko
// simple/price 形狀的 fixture,不打真 API。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `crypto-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export * from "./src/lib/services/crypto.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  logLevel: "silent",
});

const FIXTURE = {
  bitcoin: { twd: 3200000, usd: 100000, twd_24h_change: 2.5 },
  ethereum: { twd: 128000, usd: 4000, twd_24h_change: -1.25 },
  solana: { twd: 6400, usd: 200, twd_24h_change: 0 },
  dogecoin: { twd: 12.5, usd: 0.39, twd_24h_change: 5 },
};
globalThis.fetch = async (url) => {
  const ids = new URL(url).searchParams.get("ids").split(",");
  const out = {};
  for (const id of ids) if (FIXTURE[id]) out[id] = FIXTURE[id];
  return new Response(JSON.stringify(out), { status: 200, headers: { "content-type": "application/json" } });
};

const svc = await import(pathToFileURL(bundlePath).href);

test("意圖:總覽與單幣", () => {
  assert.deepEqual(svc.parseCryptoIntent("加密貨幣"), { kind: "overview" });
  assert.equal(svc.parseCryptoIntent("比特幣多少")?.coin?.id, "bitcoin");
  assert.equal(svc.parseCryptoIntent("狗狗幣")?.coin?.id, "dogecoin");
  assert.equal(svc.parseCryptoIntent("ETH 多少錢")?.coin?.id, "ethereum");
});

test("意圖:不搶法幣與其他句型", () => {
  assert.equal(svc.parseCryptoIntent("美金匯率"), null);
  assert.equal(svc.parseCryptoIntent("台北到花蓮"), null);
  assert.equal(svc.hasCryptoKeyword("今天天氣好"), false);
});

test("回覆:總覽含三大幣與漲跌", async () => {
  const msgs = await svc.cryptoReply({ kind: "overview" });
  assert.match(msgs[0].text, /比特幣/);
  assert.match(msgs[0].text, /3,200,000/);
  assert.match(msgs[0].text, /\+2\.5%/);
});

test("回覆:單幣含台幣與美金價", async () => {
  const coin = svc.parseCryptoIntent("以太幣")?.coin;
  const msgs = await svc.cryptoReply({ kind: "single", coin });
  assert.match(msgs[0].text, /128,000/);
  assert.match(msgs[0].text, /4,000/);
  assert.match(msgs[0].text, /-1.3%/);
});
