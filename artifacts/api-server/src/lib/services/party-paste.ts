// party-paste.ts — v26「貼上揪團文一次開好幾團」解析器
// 把常見揪團文（《劇名》、日期/時間、地點、缺額、費用）解析成多團
// 草稿。原則：解析不到的欄位留空給主揪補，絕不硬猜——
// ・日期只有月/日沒有時間 → startsAt 留 null、dateText 帶原文片段
// ・缺額只認「缺 N 女／缺 N 男／缺 N 位」明寫格式，男女比不當缺額
// ・費用只認「N 元／費用 N」明寫格式

export interface PartyPasteDraft {
  title: string;
  startsAt: number | null;
  dateText: string;
  timeText: string;
  venue: string;
  city: string;
  needFemale: number;
  needMale: number;
  needAny: number;
  fee: number | null;
  seatsTotal: number | null;
}

const CITIES = [
  "台北", "新北", "桃園", "台中", "台南", "高雄", "基隆", "新竹",
  "嘉義", "宜蘭", "花蓮", "台東", "屏東", "彰化", "南投", "雲林", "苗栗",
];

function emptyDraft(): PartyPasteDraft {
  return {
    title: "",
    startsAt: null,
    dateText: "",
    timeText: "",
    venue: "",
    city: "",
    needFemale: 0,
    needMale: 0,
    needAny: 0,
    fee: null,
    seatsTotal: null,
  };
}

/** 台北時間組時間戳（月/日/年＋時:分） */
function taipeiTs(year: number, month: number, day: number, hh: number, mm: number): number {
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+08:00`;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

function parseBlock(block: string, now: number): PartyPasteDraft {
  const d = emptyDraft();
  const text = block.trim();
  if (!text) return d;

  // 劇名：《...》優先，否則第一行（短於 40 字才當標題）
  const titleM = text.match(/《([^》]{1,40})》/);
  if (titleM) d.title = titleM[1].trim();
  else {
    const firstLine = text.split(/\r?\n/)[0].replace(/^[#\s\-・*]+/, "").trim();
    if (firstLine && firstLine.length <= 40) d.title = firstLine.replace(/揪團[:：]?/, "").trim();
  }

  // 日期：M/D 或 M月D日（可帶年份）
  const dateM = text.match(/(20\d{2})?[\s年]*(\d{1,2})\s*[\/月]\s*(\d{1,2})\s*日?/);
  // 時間：HH:MM 或 H點半/H點MM分
  let hh: number | null = null;
  let mm = 0;
  const timeM = text.match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
  if (timeM) {
    hh = Number(timeM[1]);
    mm = Number(timeM[2]);
  } else {
    const dotM = text.match(/(\d{1,2})\s*點\s*(半|(\d{1,2})\s*分?)?/);
    if (dotM) {
      hh = Number(dotM[1]);
      mm = dotM[2] === "半" ? 30 : dotM[3] ? Number(dotM[3]) : 0;
    }
  }
  if (/下午|晚上|晚場/.test(text) && hh !== null && hh < 12) hh += 12;

  if (dateM) {
    const month = Number(dateM[2]);
    const day = Number(dateM[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      if (hh !== null && hh <= 23 && mm <= 59) {
        let year = dateM[1] ? Number(dateM[1]) : new Date(now).getFullYear();
        let ts = taipeiTs(year, month, day, hh, mm);
        // 沒寫年份且日期已過 → 視為明年（揪團文都是未來團）
        if (!dateM[1] && ts < now - 86400000) {
          year += 1;
          ts = taipeiTs(year, month, day, hh, mm);
        }
        if (ts > 0) d.startsAt = ts;
      } else {
        d.dateText = `${month}/${day}`;
        if (hh !== null) d.timeText = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
      }
    }
  } else if (hh !== null) {
    d.timeText = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  }
  if (/日期待定|時間未定/.test(text) && !d.startsAt && !d.dateText) d.dateText = "日期待定";

  // 地點：地點/店家/場地 後的文字（到行尾或標點為止）
  const venueM = text.match(/(?:地點|店家|場地|店名)[:：]?\s*([^\n，,。；;\s]{2,30})/);
  if (venueM) d.venue = venueM[1].trim();
  for (const c of CITIES) {
    if (text.includes(c)) {
      d.city = c;
      break;
    }
  }
  // 地點含「城市-店名」格式時拆出店名
  if (d.venue && d.city && d.venue.startsWith(d.city)) {
    const rest = d.venue.replace(d.city, "").replace(/^[\s\-－—:：]+/, "").trim();
    if (rest) d.venue = rest;
  }

  // 缺額：只認「缺」字後一小段內的明寫數字（含「缺2女1男」連寫格式）
  const lackSeg = text.match(/缺([^。\n；;]{0,14})/);
  if (lackSeg) {
    const seg = lackSeg[1];
    const fM = seg.match(/(\d+)\s*女/);
    if (fM) d.needFemale = Number(fM[1]);
    const mM = seg.match(/(\d+)\s*男/);
    if (mM) d.needMale = Number(mM[1]);
    if (!fM && !mM) {
      const aM = seg.match(/(\d+)\s*(位|人|名)/);
      if (aM) d.needAny = Number(aM[1]);
    }
  }

  // 費用：費用 N 或 N 元/人
  const feeM = text.match(/費用[:：]?\s*(\d{2,6})/) || text.match(/(\d{3,6})\s*元/);
  if (feeM) d.fee = Number(feeM[1]);

  // 人數：N 人本
  const capM = text.match(/(\d{1,2})\s*人本/);
  if (capM) d.seatsTotal = Number(capM[1]);

  return d;
}

/**
 * 整段揪團文 → 多團草稿。以《劇名》為分團錨點；沒有書名號時整段
 * 視為一團。上限 20 團。
 */
export function parsePartyPaste(text: string, now: number = Date.now()): PartyPasteDraft[] {
  const src = (text || "").trim();
  if (!src) return [];
  const marks = [...src.matchAll(/《[^》]{1,40}》/g)];
  if (marks.length >= 2) {
    const drafts: PartyPasteDraft[] = [];
    for (let i = 0; i < marks.length && drafts.length < 20; i++) {
      const start = marks[i].index ?? 0;
      const end = i + 1 < marks.length ? (marks[i + 1].index ?? src.length) : src.length;
      drafts.push(parseBlock(src.slice(start, end), now));
    }
    return drafts;
  }
  return [parseBlock(src, now)];
}
