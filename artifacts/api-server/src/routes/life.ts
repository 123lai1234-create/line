import { Router, type IRouter } from "express";
import cors from "cors";
import { getLifeData, LIFE_DEFAULT_COUNTY } from "../lib/services/life";
import { findCounty } from "../lib/services/cwa";

// 公開唯讀:網站 /life/ 生活看板跨域讀取(資料都是政府公開資料,
// 不含任何金鑰/env)。CORS 只開給本站與本機開發,不要用全開 origin。
const lifeCors = cors({
  origin: [/^https:\/\/donttalk\.pages\.dev$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/],
});

const router: IRouter = Router();

// 前端是無自訂標頭的簡單 GET(不觸發 preflight);這行是保險,
// 萬一有 preflight 走到 router 層,也用同一份白名單回應。
router.options("/life", lifeCors);

router.get("/life", lifeCors, async (req, res) => {
  const raw = typeof req.query.county === "string" ? req.query.county : "";
  const county = (raw && findCounty(raw)) || LIFE_DEFAULT_COUNTY;
  const data = await getLifeData(county);
  res.setHeader("Cache-Control", "public, max-age=120");
  res.json(data);
});

export default router;
