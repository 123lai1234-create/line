import express, { type Express, type ErrorRequestHandler, type Request } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import router from "./routes";
import partyRouter from "./routes/party";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
// CORS:管理員 API 走 cookie 驗證,來源必須收緊。
// ADMIN_ORIGINS 用逗號分隔,例如 "https://admin.example.com,https://donttalk.vercel.app"。
// 沒設定時保持舊行為(全開)但啟動時寫警告,避免部署到一半把管理面板擋在外面;
// 上線前務必在部署環境設定 ADMIN_ORIGINS。
const adminOrigins = process.env.ADMIN_ORIGINS?.split(",")
  .map((o) => o.trim())
  .filter(Boolean);
if (!adminOrigins || adminOrigins.length === 0) {
  logger.warn("ADMIN_ORIGINS is not set, CORS is unrestricted; set it to the admin panel origin");
}
app.use(
  cors({
    origin: adminOrigins && adminOrigins.length > 0 ? adminOrigins : true,
    credentials: true,
  }),
);
app.use(cookieParser());
app.use(
  express.json({
    // 上限放寬到 16mb:垃圾車種子資料 POST /api/garbage-seed/points
    // 整批清運點可達數 MB(上限 60000 筆),預設 100kb 會直接 413。
    limit: "16mb",
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
    },
  }),
);
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

// body-parser 解析失敗 → 若是 webhook 路徑,那是 LINE 的驗證 ping(空 body),回 200 而不是 400。
// 放在 router 之後,這樣真正的事件仍照常走簽章驗證。
app.use(((err: unknown, req, res, next) => {
  const type = (err as { type?: string } | null)?.type;
  // body-parser 解析失敗時,verify callback 已經把原始 body 存下來了。
  // 只有「body 真的是空的」才是 LINE 的驗證 ping → 回 200;
  // 非空的畸形 JSON 一律照原樣走 400,不要放行。
  const raw = (req as Request & { rawBody?: Buffer }).rawBody;
  const emptyBody = !raw || raw.length === 0;
  if (type === "entity.parse.failed" && emptyBody && req.path === "/api/line/webhook") {
    res.status(200).json({ ok: true });
    return;
  }
  next(err);
}) as ErrorRequestHandler);

// 管理面板（line-bot-admin 的 build 產物）與 API 同源托管：
// 面板呼叫 API 用相對路徑，同源不需要 CORS；ADMIN_ORIGINS 只擋其他跨站來源。
// 產物位置兩種 layout（同 rich-menu.jpg 的候選清單模式）：
//   • 打包後（Docker）：bundle 在 /app/dist → 產物在 /app/admin-public
//   • 本機 dev：__dirname 在 src/ → 產物在 artifacts/api-server/admin-public
// 找不到產物就跳過，本機只跑 API 時不受影響。
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ADMIN_DIR_CANDIDATES = [
  process.env.ADMIN_DIR,
  path.resolve(__dirname, "../admin-public"),
  path.resolve(__dirname, "../../admin-public"),
].filter((p): p is string => Boolean(p));
const adminDir = ADMIN_DIR_CANDIDATES.find((p) => fs.existsSync(path.join(p, "index.html")));
// loading 卡角色圖（data/loading51/，52 張）：給 LINE 伺服器匿名抓圖，
// 必須公開無閘門，所以由機器人自己托管，不放全站登入閘門後的主站。
// 位置同 rich-menu.jpg 模式：打包後 /app/data、本機 dev 在 src 的 ../data。
// 要在管理面板的 SPA fallback 之前掛，fallback 才不會把圖檔請求吃成
// index.html。
const LOADING51_DIR_CANDIDATES = [
  path.resolve(__dirname, "../data/loading51"),
  path.resolve(__dirname, "../../data/loading51"),
];
const loading51Dir = LOADING51_DIR_CANDIDATES.find((p) => fs.existsSync(p));
if (loading51Dir) {
  app.use(
    "/loading51",
    express.static(loading51Dir, { maxAge: "30d", immutable: true }),
  );
  logger.info({ loading51Dir }, "Loading-card character images mounted");
}
// loading 卡動畫版角色圖（data/loading51-anim/，52 張 APNG）：同 /loading51
// 理由自己托管；loading-card.ts 的 hero 指這裡並設 animated:true。
// 靜態版 /loading51 保留當退路。
const LOADING51_ANIM_DIR_CANDIDATES = [
  path.resolve(__dirname, "../data/loading51-anim"),
  path.resolve(__dirname, "../../data/loading51-anim"),
];
const loading51AnimDir = LOADING51_ANIM_DIR_CANDIDATES.find((p) => fs.existsSync(p));
if (loading51AnimDir) {
  app.use(
    "/loading51-anim",
    express.static(loading51AnimDir, { maxAge: "30d", immutable: true }),
  );
  logger.info({ loading51AnimDir }, "Loading-card animated character images mounted");
}
// loading 卡十種風格圖（data/loading51-styles/，52 隻×10 張 JPEG）：
// 2026-12-31 起等待卡不只像素版，風格圖也自己托管（同上理由）。
// manifest.json 也在這包裡，loading-card.ts 從檔案系統讀，不經 HTTP。
const LOADING51_STYLES_DIR_CANDIDATES = [
  path.resolve(__dirname, "../data/loading51-styles"),
  path.resolve(__dirname, "../../data/loading51-styles"),
];
const loading51StylesDir = LOADING51_STYLES_DIR_CANDIDATES.find((p) => fs.existsSync(p));
if (loading51StylesDir) {
  app.use(
    "/loading51-styles",
    express.static(loading51StylesDir, { maxAge: "30d", immutable: true }),
  );
  logger.info({ loading51StylesDir }, "Loading-card style character images mounted");
}
// 人偶卡六隻角色圖（data/characters/）：同 loading51 理由，給 LINE 伺服器
// 匿名抓圖，必須由機器人自己托管（主站圖片在登入閘門後面，LINE 抓不到）。
const CHARACTERS_DIR_CANDIDATES = [
  path.resolve(__dirname, "../data/characters"),
  path.resolve(__dirname, "../../data/characters"),
];
const charactersDir = CHARACTERS_DIR_CANDIDATES.find((p) => fs.existsSync(p));
if (charactersDir) {
  app.use(
    "/characters",
    express.static(charactersDir, { maxAge: "30d", immutable: true }),
  );
  logger.info({ charactersDir }, "Character card images mounted");
}
// 揪團公開頁（/g/:code、/og/:code.png、/party-admin）：必須掛在管理
// 面板 SPA fallback 之前，否則 /g/* 會被 fallback 吃成 index.html。
app.use(partyRouter);

if (adminDir) {
  app.use(express.static(adminDir));
  // SPA fallback：非 /api 的 GET 回 index.html，交給前端路由處理。
  app.get(/^\/(?!api(?:\/|$)).*/, (_req, res) => {
    res.sendFile(path.join(adminDir, "index.html"));
  });
  logger.info({ adminDir }, "Admin panel static files mounted");
}

export default app;
