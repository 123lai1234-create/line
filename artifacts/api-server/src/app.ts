import express, { type Express, type ErrorRequestHandler, type Request } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import router from "./routes";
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
if (adminDir) {
  app.use(express.static(adminDir));
  // SPA fallback：非 /api 的 GET 回 index.html，交給前端路由處理。
  app.get(/^\/(?!api(?:\/|$)).*/, (_req, res) => {
    res.sendFile(path.join(adminDir, "index.html"));
  });
  logger.info({ adminDir }, "Admin panel static files mounted");
}

export default app;
