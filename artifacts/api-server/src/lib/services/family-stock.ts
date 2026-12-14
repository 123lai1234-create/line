import { fetchWithTimeout, pill, type LineMessage } from "./flex";

// ════════════════════════════════════════════════════════════════════════
// 全家友善食光 — 逐店即時庫存(地圖趣後端公開介面)
// ────────────────────────────────────────────────────────────────────────
// 端點:POST https://stamp.family.com.tw/api/maps/MapProductInfo
// 這是全家「地圖趣」網頁版前端在用的正式介面,訪客層級即可呼叫:
// 不用登入、不用 token,body 帶公開的前端專案代碼 + 經緯度,
// 回半徑約 1 公里內各分店的友善食光分類庫存(細到單品與數量)。
// 資料由全家每 30 分鐘批次更新(updateDate 即資料時間)。
//
// 7-11 i珍食沒有對應的可用介面(網頁版 API 的訪客憑證已失效/輪換,
// app 內需會員登入),所以逐店庫存目前只有全家做得到。
// ════════════════════════════════════════════════════════════════════════

const API_URL = "https://stamp.family.com.tw/api/maps/MapProductInfo";
/** 官方公開連結(地圖趣頁面開 app 連結)上的前端專案代碼,非秘密憑證 */
const PROJECT_CODE = "202106302";
const FETCH_TIMEOUT_MS = 10_000;
const MAX_STORES = 5;

export interface FamilyStoreStock {
  name: string;
  address: string;
  distanceM: number;
  total: number;
  /** 數量最多的前 3 個分類 */
  topCats: { name: string; qty: number }[];
  /** 資料時間 "HH:MM" */
  updatedAt: string;
}

interface RawCategory {
  name?: string;
  qty?: number;
}
interface RawStore {
  name?: string;
  address?: string;
  distance?: number;
  updateDate?: string;
  info?: RawCategory[];
}

async function callApi(lat: number, lng: number): Promise<RawStore[] | null> {
  const res = await fetchWithTimeout(
    API_URL,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ProjectCode: PROJECT_CODE,
        OldPKeys: [],
        PostInfo: "",
        Latitude: lat,
        Longitude: lng,
      }),
    },
    FETCH_TIMEOUT_MS,
  );
  if (!res.ok) return null;
  const json = (await res.json()) as { code?: number; data?: RawStore[] };
  if (json.code !== 1 || !Array.isArray(json.data)) return null;
  return json.data;
}

/**
 * 查附近全家友善食光庫存。端點偶爾慢,失敗自動重試一次。
 * 回 null = 查詢失敗;回 [] = 查到了但附近沒有有庫存的分店。
 */
export async function fetchFamilyStock(lat: number, lng: number): Promise<FamilyStoreStock[] | null> {
  let raw: RawStore[] | null = null;
  for (let attempt = 0; attempt < 2 && raw === null; attempt++) {
    try {
      raw = await callApi(lat, lng);
    } catch {
      raw = null;
    }
  }
  if (raw === null) return null;

  return raw
    .map((s) => {
      const cats = (s.info ?? [])
        .filter((c) => typeof c.qty === "number" && c.qty > 0)
        .map((c) => ({ name: c.name ?? "", qty: c.qty as number }))
        .sort((a, b) => b.qty - a.qty);
      return {
        name: s.name ?? "",
        address: s.address ?? "",
        distanceM: typeof s.distance === "number" ? s.distance : Number.POSITIVE_INFINITY,
        total: cats.reduce((sum, c) => sum + c.qty, 0),
        topCats: cats.slice(0, 3),
        updatedAt: (s.updateDate ?? "").slice(11, 16),
      };
    })
    .filter((s) => s.name && s.total > 0)
    .sort((a, b) => a.distanceM - b.distanceM)
    .slice(0, MAX_STORES);
}

const fmtDistance = (m: number): string =>
  m < 1000 ? `${Math.round(m)}m` : `${(m / 1000).toFixed(1)}km`;

function storeRow(store: FamilyStoreStock): LineMessage {
  const catsText = store.topCats.map((c) => `${c.name} ${c.qty}`).join("・");
  return {
    type: "box",
    layout: "vertical",
    spacing: "2px",
    paddingTop: "10px",
    paddingBottom: "10px",
    contents: [
      {
        type: "box",
        layout: "horizontal",
        alignItems: "center",
        spacing: "md",
        contents: [
          {
            type: "text",
            text: `🏪 ${store.name}`,
            size: "sm",
            weight: "bold",
            color: "#0F172A",
            flex: 1,
          },
          pill(fmtDistance(store.distanceM), "#F1F5F9", "#64748B"),
          pill(`共 ${store.total} 件`, "#DCFCE7", "#15803D"),
        ],
      },
      {
        type: "text",
        text: catsText,
        size: "xs",
        color: "#475569",
        wrap: true,
        margin: "4px",
      },
      {
        type: "text",
        text: store.address,
        size: "xxs",
        color: "#94A3B8",
        wrap: true,
        margin: "2px",
      },
    ],
  };
}

/** 附近全家友善食光庫存卡(由位置訊息觸發) */
export function familyStockCard(stores: FamilyStoreStock[]): LineMessage[] {
  const updatedAt = stores[0]?.updatedAt ?? "";
  const rows: LineMessage[] = [];
  stores.forEach((store, i) => {
    if (i > 0) rows.push({ type: "separator", color: "#E2E8F0" });
    rows.push(storeRow(store));
  });

  return [
    {
      type: "flex",
      altText: `全家友善食光 · 附近 ${stores.length} 家有庫存`,
      contents: {
        type: "bubble",
        body: {
          type: "box",
          layout: "vertical",
          spacing: "sm",
          paddingAll: "16px",
          contents: [
            { type: "text", text: "FAMILY STOCK", size: "xxs", weight: "bold", color: "#94A3B8" },
            { type: "text", text: "🏪 全家友善食光・附近庫存", size: "lg", weight: "bold", color: "#0F172A", margin: "2px" },
            {
              type: "text",
              text: `最近 ${stores.length} 家有折扣品・資料時間 ${updatedAt}（每 30 分鐘更新）`,
              size: "sm",
              color: "#64748B",
              wrap: true,
            },
            { type: "separator", margin: "sm", color: "#E2E8F0" },
            ...rows,
            {
              type: "text",
              text: "數量以門市現場為準,熱門品項可能先被買走",
              size: "xxs",
              color: "#94A3B8",
              wrap: true,
              margin: "sm",
            },
          ],
        },
      },
    },
  ];
}
