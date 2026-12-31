import app from "./app";
import { logger } from "./lib/logger";
import { startBroadcastScheduler } from "./lib/scheduler";
import { startCwaWatcher } from "./lib/services/cwa";
import { startMt5YahooPoller } from "./lib/services/mt5-yahoo";
import { startMt5AlertChecker } from "./lib/services/mt5-alerts";
import { startStockPredictScheduler } from "./lib/services/stock-predict";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  // 預設開啟 in-process 排程。改走外部 cron(見 .github/workflows/broadcast-tick.yml)
  // 時把 SCHEDULER_ENABLED 設為 "false",避免兩邊同時跑(雖然 claim 機制已防重複發送)。
  if (process.env.SCHEDULER_ENABLED !== "false") {
    startBroadcastScheduler();
  } else {

    logger.info("In-process broadcast scheduler disabled (SCHEDULER_ENABLED=false)");
  }
  // 氣象署 watcher:地震報告/警特報主動推播給版主(缺金鑰或缺版主 ID 時自動停用)
  startCwaWatcher();
  // MT5 行情:使用者無交易帳戶,XM 橋接路線不通,改由後端每 60 秒
  // 自抓 Yahoo Finance 免費公開報價寫入 mt5_quotes(services/mt5-yahoo.ts;
  // env MT5_YAHOO_ENABLED=false 可停用)。seed 端點保留供日後橋接覆蓋。
  startMt5YahooPoller();
  // MT5 第 3 件價格提醒:每 60 秒讀最新報價比對版主的到價提醒,
  // 觸發 push 一次並停用(services/mt5-alerts.ts;env
  // MT5_ALERTS_ENABLED=false 可停用)。
  startMt5AlertChecker();
  // 台股盯盤預測覆盤:交易日 08:30 產生預測鎖定、14:00 收盤對帳
  // (services/stock-predict.ts;env STOCK_PREDICT_ENABLED=false 可停用)。
  startStockPredictScheduler();
});
