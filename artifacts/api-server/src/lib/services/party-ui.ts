/**
 * party-ui.ts — v16 揪團公開頁共用 UI（照範本 que1go.com 版面重做）。
 *
 * 設計 token、頂欄、白色紙面、pill 篩選、卡片、底部 tab bar、單團頁、
 * 劇本頁、店家頁的共用樣式與 render helper 都放這裡；routes/party.ts
 * 只組資料與頁面內容。站名/資料用自己的「不說揪團」，不抄範本品牌。
 *
 * 注意：這裡的函式只做呈現，不碰 DB；呼叫端負責先把資料備好。
 */

export function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export const WD = ["日", "一", "二", "三", "四", "五", "六"] as const;

/** 12/31 週三 */
export function fmtD(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} 週${WD[d.getDay()]}`;
}

/** 19:00 */
export function fmtT(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** v20：單團頁日期大字用——「1/16」與「週六」拆開（範本日期數字特大） */
export function fmtMD(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function fmtWD(ts: number): string {
  return `週${WD[new Date(ts).getDay()]}`;
}

/** 2026/12/31 週三 19:00（單團頁日期塊） */
export function fmtFull(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} 週${WD[d.getDay()]} ${fmtT(ts)}`;
}

export const UI_CSS = `
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--dark);color:var(--ink);font:16px/1.6 "Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif;-webkit-tap-highlight-color:transparent}
:root{--ink:#1a171d;--dark:#231d2b;--acc:#cc2860;--bg:#fff;--raise:#f4f3f6;--sub:#565059;--mute:#726b77;--line:rgba(35,29,43,.1);--ok:#1b7a55;--r:12px}
a{color:inherit;text-decoration:none}
button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
img{display:block}
.w{max-width:1200px;margin:0 auto;padding:0 20px}
:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
/* ---- 頂欄 ---- */
.tb{position:sticky;top:0;z-index:60;background:var(--dark);color:#fff}
.tb .w{display:flex;align-items:center;gap:14px;height:60px}
.logo{display:flex;align-items:center;gap:9px;font-weight:900;font-size:19px;letter-spacing:.02em;white-space:nowrap}
.logo .lg{width:34px;height:34px;border-radius:10px;background:#fff;position:relative;flex:none}
.logo .lg:before{content:"";position:absolute;inset:7px auto auto 7px;width:12px;height:12px;border-radius:4px;background:var(--dark)}
.logo .lg:after{content:"";position:absolute;right:6px;bottom:6px;width:11px;height:11px;border-radius:50%;background:var(--acc)}
.tb nav{display:flex;gap:4px;margin-left:8px}
.tb nav a{padding:8px 13px;border-radius:99px;font-weight:700;color:#cfc9d6;font-size:15px}
.tb nav a[aria-current]{background:rgba(255,255,255,.13);color:#fff}
.tb nav a:hover{color:#fff}
.srch{margin-left:auto;display:flex;align-items:center;background:rgba(255,255,255,.12);border-radius:99px;padding:0 14px;height:40px;min-width:0;flex:0 1 330px}
.srch svg{flex:none;opacity:.75}
.srch input{border:0;background:none;color:#fff;font:inherit;font-size:15px;flex:1;width:auto;padding:0 8px;outline:none;min-width:0}
.srch input::placeholder{color:#b7b0c2}
.tb .icns{display:flex;align-items:center;gap:4px;flex:none}
.tb .icb{width:36px;height:36px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:#fff}
.tb .icb svg{width:21px;height:21px}
.tb .icb:hover{background:rgba(255,255,255,.12)}
.tb .icb.av{background:rgba(255,255,255,.16)}
.tb .who{display:flex;align-items:center;gap:10px;margin-left:4px}
.tb .cta{background:var(--acc);color:#fff;font-weight:800;border-radius:99px;padding:9px 18px;font-size:15px;white-space:nowrap}
@media(max-width:900px){.tb nav{display:none}.srch{flex:1}}
@media(max-width:520px){.tb .cta{display:none}.logo{font-size:17px}.tb .w{gap:9px;padding:0 14px}}
/* ---- hero + 紙面 ---- */
.hero{color:#fff;padding:30px 0 12px;display:flex;align-items:flex-end;gap:16px;flex-wrap:wrap}
.hero h1{font-size:34px;line-height:1.25;margin:0;font-weight:900;letter-spacing:.01em}
.hero .cnt{margin-left:auto;font-weight:700;font-size:15.5px;color:#e9ccd9;padding-bottom:6px;white-space:nowrap}
.hero .cnt b{font-size:16px;color:#fff;font-weight:900}
.hero p.sub{width:100%;margin:2px 0 0;color:#cfc9d6;font-size:15px}
.pan{position:relative;background:#fff;border-radius:26px 26px 0 0;margin-top:14px;min-height:60vh}
.pan:before{content:"";position:absolute;inset:0 0 auto;height:340px;border-radius:26px 26px 0 0;background:radial-gradient(600px 300px at 15% 0,rgba(204,40,96,.07),transparent 60%),radial-gradient(700px 320px at 90% 0,rgba(35,29,43,.05),transparent 60%);pointer-events:none}
.pan .w{position:relative;padding-top:20px;padding-bottom:56px}
.pan.flat:before{display:none}
@media(max-width:760px){.hero h1{font-size:27px}.hero{padding-top:22px}}
/* ---- 篩選 pills ---- */
.flt{display:flex;gap:8px;flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;position:sticky;top:60px;z-index:40;background:linear-gradient(#fff 78%,rgba(255,255,255,0));padding:6px 0 12px;margin:0 -2px}
.flt::-webkit-scrollbar{display:none}
.fp{display:inline-flex;align-items:center;gap:6px;flex:none;border:1px solid var(--line);background:#fff;border-radius:99px;padding:9px 16px;font-size:15px;font-weight:700;color:var(--ink);min-height:42px;box-shadow:0 1px 2px rgba(35,29,43,.05)}
.fp svg{opacity:.55;flex:none}
.fp.on{color:var(--acc);border-color:rgba(204,40,96,.45);background:#fdf0f5}
.fp:active{transform:scale(.97)}
/* ---- 底部 sheet ---- */
.shx{position:fixed;inset:0;z-index:90;background:rgba(26,23,29,.45);display:flex;align-items:flex-end;justify-content:center}
.shx[hidden]{display:none}
.shb{background:#fff;width:min(680px,100%);max-height:82vh;overflow:auto;border-radius:22px 22px 0 0;padding:10px 20px calc(18px + env(safe-area-inset-bottom))}
@media(min-width:761px){.shx{align-items:center}.shb{border-radius:22px;max-height:80vh}}
.shb .grab{width:42px;height:5px;border-radius:99px;background:var(--line);margin:2px auto 10px}
.shh{display:flex;align-items:center;gap:10px;margin-bottom:8px}
.shh b{font-size:18px}
.shh .shc{margin-left:auto;width:38px;height:38px;border-radius:50%;background:var(--raise);font-size:16px}
.shf{display:flex;gap:10px;margin-top:16px}
.shf .bt{flex:1}
.bt{display:inline-flex;align-items:center;justify-content:center;gap:7px;border-radius:99px;padding:12px 22px;font-weight:800;font-size:16px;min-height:48px;border:1px solid transparent}
.bt.pink{background:var(--acc);color:#fff}
.bt.line{border-color:var(--line);background:#fff;color:var(--ink)}
.bt.dark{background:var(--dark);color:#fff}
.bt.sm{padding:8px 16px;min-height:42px;font-size:14.5px}
.bt:active{transform:scale(.98)}
.bt[disabled]{opacity:.45;pointer-events:none}
.opt{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:13px 12px;border-radius:12px;font-size:16px;font-weight:600}
.opt:hover{background:var(--raise)}
.opt[aria-checked="true"]{color:var(--acc)}
.opt .ck{margin-left:auto;color:var(--acc);font-weight:900}
.opt .cnt2{margin-left:auto;color:var(--mute);font-size:13.5px;font-weight:600}
.pl2{display:grid;grid-template-columns:104px 1fr;gap:0 6px}
.pl2 .col1{border-right:1px solid var(--line);padding-right:6px}
.pl2 .col1 .opt{font-size:15px;padding:11px 8px}
.pl2 .col1 .opt[aria-checked="true"]{background:#fdf0f5}
.dtq{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0 14px}
.chip{border:1px solid var(--line);border-radius:99px;padding:9px 16px;font-weight:700;font-size:14.5px;background:#fff;min-height:42px}
.chip.on{background:var(--dark);color:#fff;border-color:var(--dark)}
.chip.pk.on{background:var(--acc);border-color:var(--acc)}
.dtr{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.dtr input[type=date]{font:inherit;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:#fff}
.ssin{width:100%;font:inherit;padding:12px 14px;border:1px solid var(--line);border-radius:12px;margin:4px 0 10px}
.scrow{display:flex;align-items:center;gap:12px;width:100%;text-align:left;padding:9px 8px;border-radius:12px}
.scrow:hover{background:var(--raise)}
.scrow .cv{width:46px;height:58px;border-radius:7px}
.scrow b{font-size:15.5px}
.scrow .ck{margin-left:auto;color:var(--acc);font-weight:900;font-size:18px}
.scgh{font-weight:800;font-size:14px;color:var(--mute);padding:12px 8px 2px}
`;
export const UI_CSS2 = `
/* ---- 封面（無圖退字磚） ---- */
.cv{display:block;position:relative;overflow:hidden;background:var(--raise);flex:none}
.cv i{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-style:normal;font-weight:900;color:#b9b2c0;background:linear-gradient(150deg,#efeaf4,#e2dbe9)}
.cv img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
/* ---- 精選橫幅 ---- */
.bnr{display:flex;gap:12px;overflow-x:auto;scroll-snap-type:x mandatory;padding:4px 2px 10px;scrollbar-width:none}
.bnr::-webkit-scrollbar{display:none}
.bn{position:relative;flex:0 0 min(520px,86%);height:118px;border-radius:18px;overflow:hidden;scroll-snap-align:start;background:var(--dark);color:#fff;text-align:left;padding:0}
.bn .cv{position:absolute;inset:0}
.bn .cv img{transition:transform .4s}
.bn:hover .cv img{transform:scale(1.04)}
.bn:after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,rgba(26,20,34,.88) 30%,rgba(26,20,34,.45) 62%,rgba(26,20,34,.08))}
.bn .tx{position:absolute;z-index:2;left:18px;top:0;bottom:0;display:flex;flex-direction:column;justify-content:center;max-width:78%}
.bn .tg{display:inline-flex;align-items:center;gap:5px;align-self:flex-start;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.25);padding:2.5px 10px;border-radius:99px;font-size:12px;font-weight:800;margin-bottom:7px}
.bn .tg.pk{background:var(--acc);border-color:var(--acc)}
.bn b{font-size:21px;line-height:1.3;font-weight:900;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}
.bn b.sm{font-size:17px}
.bn small{color:#e8e2ef;font-size:13px;margin-top:3px;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}
.bnd{display:flex;gap:5px;justify-content:center;padding:0 0 4px}
.bnd i{width:6px;height:6px;border-radius:99px;background:rgba(35,29,43,.18)}
.bnd i.on{width:18px;background:var(--acc)}
/* ---- 團卡片牆 ---- */
.grid{display:grid;grid-template-columns:repeat(5,1fr);gap:16px 14px;list-style:none;margin:6px 0 0;padding:0}
@media(max-width:1020px){.grid{grid-template-columns:repeat(3,1fr)}}
@media(max-width:760px){.grid{grid-template-columns:repeat(2,1fr);gap:14px 10px}}
.tl{display:flex;flex-direction:column;background:#fff;border-radius:14px;box-shadow:0 0 0 1px rgba(35,29,43,.05),0 1px 3px rgba(35,29,43,.07);padding:9px 9px 11px;min-width:0}
.tl .tc{position:relative;display:block;border-radius:9px}
.tl .tc .cv{width:100%;aspect-ratio:4/4.6;border-radius:9px}
.tl .tc .cv i{font-size:44px}
.tl .tc .cv img{transition:transform .35s}
.tl:hover .tc .cv img{transform:scale(1.03)}
.tl .tc em{position:absolute;z-index:2;top:8px;left:10px;font-style:normal;font-size:13.5px;font-weight:900;padding:0;color:var(--ta,#bf2257);text-shadow:0 1px 4px rgba(255,255,255,.85),0 0 2px rgba(255,255,255,.9)}
.tl .tc .ct{position:absolute;z-index:2;right:7px;bottom:7px;background:#fff;border:2px solid #231d2b;color:#231d2b;font-size:11px;font-weight:800;line-height:1;padding:3.5px 7px;border-radius:8px}
.tl .ho .subt{flex:none;background:#ffe58a;color:#6b5200;font-size:11.5px;font-weight:800;padding:2px 8px;border-radius:6px}
.tl .ti{padding:9px 3px 0;display:flex;flex-direction:column;gap:2px;flex:1}
.tl .ho{display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--sub);margin:0;min-width:0}
.tl .ho .av{width:19px;height:19px;border-radius:50%;background:var(--raise);color:var(--mute);display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;flex:none}
.tl .ho .hn{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tl .ho .tag{margin-left:auto;flex:none;color:var(--ok);font-weight:700;font-size:11.5px}
.tl .tt{font-weight:800;font-size:16.5px;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.tl .tt.l8{font-size:15px}.tl .tt.ln{font-size:13.5px}
.tl .dh{margin:1px 0 0;font-size:13px;color:var(--sub);display:flex;gap:5px;align-items:baseline;flex-wrap:wrap}
.tl .dh time{font-weight:800;color:var(--ink);font-variant-numeric:tabular-nums}
.tl .dh .pl{color:var(--mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.tl .r{margin:auto 0 0;padding-top:5px;display:flex;align-items:baseline;gap:8px}
.tl .r strong{color:var(--acc);font-size:14.5px;font-weight:900;font-variant-numeric:tabular-nums}
.tl .r strong.full{color:var(--mute)}
.tl .r i{margin-left:auto;font-style:normal;font-weight:800;font-size:14.5px;font-variant-numeric:tabular-nums;white-space:nowrap}
.tl.off .tc .cv img{filter:grayscale(.7);opacity:.65}
.tl.off .r strong{color:var(--mute)}
[data-t="情感"]{--tb:#fdebf1;--ta:#bf2257}[data-t="推理"]{--tb:#e6f0ff;--ta:#1a5bbd}[data-t="還原"]{--tb:#f1ecff;--ta:#6a3dbe}[data-t="歡樂"]{--tb:#fff1d2;--ta:#955600}[data-t="機制"]{--tb:#e0f6ed;--ta:#087052}[data-t="陣營"]{--tb:#ffe9dd;--ta:#ab4100}[data-t="恐怖"]{--tb:#f7e6e2;--ta:#a3221a}[data-t="密室"]{--tb:#daf4f9;--ta:#006c7a}
/* ---- 區塊標題/劇本卡 ---- */
.sh{display:flex;align-items:baseline;gap:12px;margin:34px 0 4px}
.sh h2{font-size:21px;margin:0;font-weight:900}
.sh a{margin-left:auto;font-size:14px;font-weight:700;color:var(--acc);white-space:nowrap}
.sg{display:grid;grid-template-columns:repeat(6,1fr);gap:14px;list-style:none;margin:10px 0 0;padding:0}
@media(max-width:1020px){.sg{grid-template-columns:repeat(4,1fr)}}
@media(max-width:760px){.sg{grid-template-columns:repeat(3,1fr);gap:12px 10px}}
.sgi{min-width:0}
.sgi .cv{width:100%;aspect-ratio:3/3.8;border-radius:10px;box-shadow:0 0 0 1px rgba(35,29,43,.06)}
.sgi .cv i{font-size:30px}
.sgi b{display:block;font-size:14px;margin-top:7px;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.sgi small{color:var(--mute);font-size:12px;display:block}
.sgi .op{display:inline-block;margin-top:3px;background:#fdf0f5;color:var(--acc);font-size:11.5px;font-weight:800;border-radius:99px;padding:2px 8px}
.sgi .pld{display:inline-block;margin-top:3px;margin-left:4px;background:#e7f6ec;color:#1e7a3c;font-size:11.5px;font-weight:800;border-radius:99px;padding:2px 8px}
.sgi .pld.spot{background:#e6f2fb;color:#1668a0}
.sgi .op + .pld{margin-left:0}
.sgi .rt{display:inline-block;margin-top:3px;margin-left:4px;background:#fff6db;color:#8a6100;font-size:11.5px;font-weight:800;border-radius:99px;padding:2px 8px}
.sgi .op + .rt{margin-left:4px}
/* ---- 空狀態 ---- */
.emp{text-align:center;padding:52px 16px 40px;color:var(--sub)}
.emp .big{font-size:19px;font-weight:800;color:var(--ink);margin:0 0 4px}
.emp p{margin:0 0 16px;font-size:14.5px}
.emp .row{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
/* ---- 頁尾/連結段 ---- */
.ft{background:var(--dark);color:#b7b0c2}
.ft .w{display:flex;gap:8px 22px;flex-wrap:wrap;align-items:center;padding-top:20px;padding-bottom:calc(20px + env(safe-area-inset-bottom))}
.ft b{color:#fff;font-size:16px}
.ft a{font-size:14px;font-weight:600}
.ft a:hover{color:#fff}
.ft .cp{width:100%;font-size:12.5px;color:#8d8598}
@media(max-width:760px){.ft .w{padding-bottom:104px}}
.linkseg{margin-top:36px;border-top:1px solid var(--line);padding-top:18px}
.linkseg h3{font-size:14px;color:var(--mute);margin:16px 0 8px;font-weight:800}
.linkseg .ln{display:flex;flex-wrap:wrap;gap:6px 16px}
.linkseg a{font-size:14px;color:var(--sub);font-weight:600}
.linkseg a:hover{color:var(--acc)}
/* ---- 底部 tab bar（手機） ---- */
.tab{display:none}
@media(max-width:760px){
.tab{display:flex;position:fixed;left:10px;right:10px;bottom:calc(10px + env(safe-area-inset-bottom));z-index:70;background:rgba(255,255,255,.97);border:1px solid rgba(35,29,43,.07);box-shadow:0 10px 32px rgba(26,20,34,.22);border-radius:26px;padding:7px 8px calc(7px + env(safe-area-inset-bottom)/2)}
.tab a{flex:1;display:flex;flex-direction:column;align-items:center;gap:1px;font-size:11px;font-weight:700;color:var(--mute);padding:5px 0 3px;border-radius:18px;position:relative}
.tab a svg{width:23px;height:23px}
.tab a[aria-current]{color:var(--ink)}
.tab a.new{flex:0 0 64px}
.tab a.new .fab{position:absolute;top:-22px;left:50%;transform:translateX(-50%);width:50px;height:50px;border-radius:16px;background:var(--acc);color:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 8px 20px rgba(204,40,96,.4);border:3.5px solid #fff}
.tab a.new .fab svg{width:26px;height:26px}
.tab a.new span{margin-top:26px;color:var(--acc)}
.tab a .bdg{position:absolute;top:0;right:calc(50% - 20px);background:#e5484d;color:#fff;font-size:10px;font-weight:800;min-width:17px;height:17px;border-radius:99px;display:flex;align-items:center;justify-content:center;padding:0 4px}
body{padding-bottom:0}
}
`;
export const UI_CSS3 = `
/* ---- 單團頁 ---- */
.gp{background:#fff}
.gc1{position:relative;background:var(--dark)}
.gc1 .bg{position:absolute;inset:0;overflow:hidden}
.gc1 .bg img{width:100%;height:100%;object-fit:cover;filter:blur(26px) brightness(.55);transform:scale(1.25)}
.gc1 .im{position:relative;z-index:1;display:flex;justify-content:center;padding:26px 16px 0}
.gc1 .im .cv{width:min(330px,72vw);aspect-ratio:4/4.4;border-radius:14px;box-shadow:0 18px 44px rgba(0,0,0,.45)}
.gc1 .im .cv i{font-size:64px}
.gc1 .fb,.gc1 .sh1{position:absolute;z-index:3;top:calc(12px + env(safe-area-inset-top));width:42px;height:42px;border-radius:50%;background:rgba(26,20,34,.45);color:#fff;display:flex;align-items:center;justify-content:center;backdrop-filter:blur(4px)}
.gc1 .fb{left:14px}.gc1 .sh1{right:14px}
.gp1{max-width:860px;margin:0 auto;padding:18px 20px 0}
.gp .host{display:flex;align-items:center;gap:9px;font-size:14.5px}
.gp .host .av{width:34px;height:34px;border-radius:50%;background:var(--raise);color:var(--mute);display:flex;align-items:center;justify-content:center;font-weight:900;font-size:15px}
.gp .host b{font-size:15.5px}
.gp .host small{color:var(--mute)}
.gp h1{font-size:27px;line-height:1.35;margin:10px 0 2px;font-weight:900}
.gp h1 .l8{font-size:23px}
.gp .ty{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0 0}
.gp .ty a,.gp .ty span{background:var(--tb,var(--raise));color:var(--ta,var(--sub));font-size:12.5px;font-weight:800;padding:4px 11px;border-radius:12px}
.gp .ty .intro-link{background:none;color:var(--acc);padding:4px 2px}
.gp .dd{margin-top:14px;font-size:17px}
.gp .dd b{font-variant-numeric:tabular-nums}
.gp .dd .tm{color:var(--sub);font-size:14.5px;margin-left:8px}
.gp .pl1{display:flex;align-items:center;gap:7px;margin-top:5px;font-size:15.5px;font-weight:700;color:var(--ink)}
.gp .pl1 .chev{margin-left:auto;color:var(--mute)}
.gs1{max-width:860px;margin:16px auto 0;padding:0 20px}
.gs1 .card{border:1px solid var(--line);border-radius:16px;padding:16px 18px;box-shadow:0 1px 3px rgba(35,29,43,.05)}
.nd{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.nd strong{color:var(--acc);font-size:19px;font-weight:900}
.nd strong.full{color:var(--mute)}
.nd .role{color:var(--sub);font-size:14px}
.nd .pr{margin-left:auto;text-align:right}
.nd .pr .mo{display:inline-block;background:#fff0d6;color:#8a5a00;border:1px solid #f0d48a;font-size:12px;font-weight:800;padding:2.5px 9px;border-radius:99px;margin-bottom:2px}
.nd .pr b{font-size:21px;font-variant-numeric:tabular-nums}
.nd .pr small{color:var(--mute);font-size:12.5px;display:block}
.seats{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}
.seats i{width:27px;height:27px;border-radius:50%;background:#cfc6da;font-style:normal;display:flex;align-items:center;justify-content:center;font-size:12.5px;font-weight:800;color:#fff}
.seats i.need{background:#fff;border:2px dashed var(--acc);color:var(--acc)}
.seats i.me{background:var(--acc)}
.da{margin-top:14px}
.da .bt{width:100%}
.da .hintline{font-size:13px;color:var(--mute);text-align:center;margin:8px 0 0}
.gb1{max-width:1100px;margin:0 auto;padding:8px 20px 40px;display:grid;grid-template-columns:1.5fr 1fr;gap:8px 34px;align-items:start}
@media(max-width:860px){.gb1{grid-template-columns:1fr}}
.gb1 h2{font-size:18.5px;margin:26px 0 10px;font-weight:900}
.who{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
.who li{display:flex;align-items:center;gap:10px;padding:9px 2px;border-bottom:1px solid var(--line)}
.who li:last-child{border-bottom:0}
.who .av{width:36px;height:36px;border-radius:50%;background:var(--raise);color:var(--mute);display:flex;align-items:center;justify-content:center;font-weight:800;flex:none}
.who img.av{object-fit:cover;background:var(--raise)}
.who li.focus{box-shadow:inset 0 0 0 2px var(--acc);border-radius:10px;background:#fdf6e9}
.who b{font-size:15.5px}
.who small{color:var(--mute);display:block;font-size:12.5px;line-height:1.45}
.who .st{margin-left:auto;flex:none;font-size:12px;font-weight:800;padding:3.5px 10px;border-radius:99px;background:var(--raise);color:var(--sub)}
.who .st.ok{background:#e2f4ec;color:var(--ok)}
.who .st.wait{background:#fdf0f5;color:var(--acc)}
.who .acts{margin-left:auto;display:flex;gap:6px;flex:none}
.who .acts button{border:1px solid var(--line);border-radius:99px;padding:7px 13px;font-weight:700;font-size:13.5px;background:#fff;min-height:38px}
.who .acts button.ok{background:var(--acc);color:#fff;border-color:var(--acc)}
.who .acts button.danger{color:#b3261e}
.bx{border:1px solid var(--line);border-radius:14px;padding:14px 16px;margin:0 0 6px;background:#fff}
.bx.pk{border-color:rgba(204,40,96,.35);background:#fff7fa}
.bx b.t{display:block;margin-bottom:4px}
.bx p{margin:4px 0;font-size:14.5px;color:var(--sub);white-space:pre-wrap;word-break:break-word}
.bx .bt{margin-top:8px}
.dl1{display:grid;grid-template-columns:64px 1fr;gap:7px 14px;font-size:15px;margin:0}
.dl1 dt{color:var(--mute);font-weight:700}
.dl1 dd{margin:0}
.intro-t{white-space:pre-wrap;font-size:15.5px;color:#37313d;line-height:1.85}
.asks .q{border-bottom:1px solid var(--line);padding:10px 0}
.asks .q b{font-size:14.5px}
.asks .q p{margin:2px 0 0;font-size:14.5px;color:var(--sub)}
.ops{display:flex;flex-direction:column;gap:8px}
.ops .bt{justify-content:flex-start}
.bar{position:sticky;bottom:0;z-index:55;background:rgba(255,255,255,.96);backdrop-filter:blur(8px);border-top:1px solid var(--line);padding:10px 16px calc(10px + env(safe-area-inset-bottom))}
.bar .in{max-width:860px;margin:0 auto;display:flex;align-items:center;gap:14px}
.bar .lf{min-width:0}
.bar .lf b{color:var(--acc);font-size:16.5px;display:block;line-height:1.3}
.bar .lf b.full{color:var(--mute)}
.bar .lf small{color:var(--mute);font-size:12.5px}
.bar .bt{margin-left:auto;flex:none;padding-left:30px;padding-right:30px}
/* 申請表 */
.joinbox label{display:block;font-size:13.5px;font-weight:700;color:var(--sub);margin:12px 0 5px}
.joinbox input[type=text],.joinbox textarea{width:100%;font:inherit;padding:11px 13px;border:1px solid var(--line);border-radius:12px;background:#fff}
.seg{display:flex;gap:8px}
.seg button{flex:1;border:1px solid var(--line);border-radius:12px;padding:11px 0;font-weight:700;background:#fff;min-height:46px}
.seg button[aria-pressed="true"]{background:var(--dark);color:#fff;border-color:var(--dark)}
.joinmsg{font-size:14px;margin:10px 0 0;min-height:20px}
.joinmsg.err{color:#b3261e}.joinmsg.okm{color:var(--ok)}
/* ---- 劇本頁 ---- */
.sp-h{position:relative;background:var(--dark);color:#fff;overflow:hidden}
.sp-h .bg{position:absolute;inset:0}
.sp-h .bg img{width:100%;height:100%;object-fit:cover;filter:blur(30px) brightness(.5);transform:scale(1.3)}
.sp-h .in{position:relative;z-index:1;max-width:860px;margin:0 auto;padding:calc(14px + env(safe-area-inset-top)) 20px 26px}
.sp-h .fb,.sp-h .sh1{width:42px;height:42px;border-radius:50%;background:rgba(26,20,34,.45);color:#fff;display:inline-flex;align-items:center;justify-content:center}
.sp-h .sh1{float:right}
.sp-h .hd{display:flex;gap:16px;margin-top:14px;align-items:flex-start}
.sp-h .cv{width:104px;aspect-ratio:3/3.8;border-radius:10px;box-shadow:0 10px 26px rgba(0,0,0,.4)}
.sp-h .cv i{font-size:36px}
.sp-h h1{font-size:25px;margin:2px 0 6px;line-height:1.35;font-weight:900}
.sp-h .ty{display:flex;gap:6px;flex-wrap:wrap}
.sp-h .ty a,.sp-h .ty span{background:rgba(255,255,255,.16);color:#fff;font-size:12.5px;font-weight:800;padding:4px 11px;border-radius:12px}
.sp-h .spec{margin-top:9px;color:#e8e2ef;font-size:14.5px;font-variant-numeric:tabular-nums}
.sp-b{max-width:860px;margin:0 auto;padding:6px 20px 44px}
.sp-b h2{font-size:18.5px;margin:26px 0 10px;font-weight:900}
.venrow{display:flex;align-items:center;gap:10px;padding:11px 2px;border-bottom:1px solid var(--line);font-size:15px}
.venrow:last-child{border-bottom:0}
.venrow b{font-weight:700}
.venrow small{color:var(--mute);display:block;font-size:12.5px}
.venrow .chev{margin-left:auto;color:var(--mute)}
/* ---- v21：劇本頁照範本實測全結構（返回列/封面/規格/標記/三分頁/評論/回報） ---- */
.sp2top{display:flex;align-items:center;justify-content:space-between;padding:12px 0 10px}
.sp2top .bk{font-size:15.5px;font-weight:700;color:var(--ink)}
.sp2top .shb2{font-size:14.5px;font-weight:800;color:var(--acc);border:1px solid rgba(204,40,96,.45);border-radius:99px;padding:7px 16px;background:#fff;min-height:40px}
/* v62：詳情頁封面改全幅（照 que1go 詳情頁：圖貼齊頁面兩側、
 * 4:3 較不裁本站的直式海報），取代舊的 16/10 圓角盒。 */
.sp2cov{margin:2px -20px 0}
.sp2cov .cv{display:block;width:100%;aspect-ratio:4/3;border-radius:0;box-shadow:none}
.sp2cov .cv i{font-size:64px}
.sp2h1{font-size:25px;margin:16px 0 0;line-height:1.35;font-weight:900}
.ty2{display:flex;gap:6px;flex-wrap:wrap;margin-top:9px}
.ty2 a,.ty2 span{background:var(--raise);color:var(--ink);font-size:12.5px;font-weight:800;padding:4px 11px;border-radius:12px}
.sp-b .spec{margin-top:10px;color:var(--ink);font-size:16px;font-weight:700;font-variant-numeric:tabular-nums}
.marks{display:flex;gap:10px;margin-top:16px}
.mk{flex:1;border:1.5px solid var(--line);background:#fff;border-radius:99px;padding:11px 0;font-size:15.5px;font-weight:800;color:var(--ink);min-height:46px}
.mk .n{color:var(--acc);margin-left:5px;font-variant-numeric:tabular-nums}
.mk.on{background:#fdf0f5;border-color:var(--acc);color:var(--acc)}
.mkhint{color:var(--mute);font-size:13px;margin:8px 0 0}
.cguide{margin:12px 0 0;color:var(--mute);font-size:14.5px}
.cguide a{color:var(--acc);font-weight:800;margin-left:6px}
.roles{display:flex;gap:8px;flex-wrap:wrap}
.role{border:1px solid var(--line);border-radius:99px;padding:8px 16px;font-size:14.5px;font-weight:700;background:#fff}
.ptabs{display:flex;gap:4px;border-bottom:2px solid var(--line);margin:26px 0 6px}
.ptab{flex:1;background:none;border:0;border-bottom:3px solid transparent;margin-bottom:-2px;padding:11px 0;font-size:16px;font-weight:800;color:var(--mute);min-height:46px}
.ptab .n{color:var(--acc);margin-left:4px;font-size:13.5px;font-variant-numeric:tabular-nums}
.ptab.on{color:var(--ink);border-bottom-color:var(--acc)}
.ppanel{padding-top:8px}
.cmt{padding:12px 0;border-bottom:1px solid var(--line)}
.cmt:last-child{border-bottom:0}
.cm-h{display:flex;align-items:baseline;gap:9px;margin:0}
.cm-n{font-size:14.5px}
.cm-h time{color:var(--mute);font-size:12.5px}
.cm-t{margin:5px 0 0;font-size:15px;line-height:1.7;white-space:pre-wrap}
.pillbtn{border:1.5px solid var(--acc);color:var(--acc);background:#fff;border-radius:99px;padding:9px 20px;font-size:14.5px;font-weight:800;min-height:44px}
.sp-b textarea{width:100%;border:1px solid var(--line);border-radius:12px;padding:11px 13px;font-size:15px;font-family:inherit;box-sizing:border-box;background:#fff}
.ferr{color:#c62f4d;font-size:13.5px;margin:6px 0;min-height:1em}
.repbox{margin-top:36px;padding-top:18px;border-top:1px solid var(--line)}
.repbtn{background:none;border:0;color:var(--mute);font-size:14px;font-weight:700;padding:8px 0;min-height:40px}
.repbox form{margin-top:8px}
/* ---- 店家 ---- */
.stgrid{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;list-style:none;margin:12px 0 0;padding:0}
@media(max-width:760px){.stgrid{grid-template-columns:1fr}}
.stc{display:flex;gap:13px;align-items:center;border:1px solid var(--line);border-radius:14px;padding:13px 15px;background:#fff;box-shadow:0 1px 3px rgba(35,29,43,.05)}
.stc .cv{width:56px;height:56px;border-radius:12px}
.stc .cv i{font-size:22px}
.stc b{font-size:16px;display:block;line-height:1.4}
.stc small{color:var(--mute);font-size:12.5px}
.stc .chev{margin-left:auto;color:var(--mute);flex:none}
.citychips{display:flex;gap:8px;flex-wrap:wrap;margin:4px 0 6px}
.citychips a{border:1px solid var(--line);border-radius:99px;padding:8px 16px;font-weight:700;font-size:14.5px;background:#fff;min-height:42px;display:inline-flex;align-items:center}
.citychips a[aria-current]{background:var(--dark);color:#fff;border-color:var(--dark)}
.store-h .cv{width:100%;height:210px;border-radius:16px}
.store-h .cv i{font-size:52px}
.kv{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:16px 0 4px}
.kv .k{background:var(--raise);border-radius:12px;padding:10px 6px;text-align:center}
.kv .k b{display:block;font-size:19px}
.kv .k small{color:var(--mute);font-size:12px}
/* ---- v16.4：登入彈窗／頂欄登入鈕 ---- */
.tb .lgin{background:#fff;color:var(--dark);font-weight:800;font-size:14.5px;border-radius:99px;padding:8px 18px;white-space:nowrap}
.lgx{position:fixed;inset:0;z-index:120;background:rgba(26,23,29,.5);display:flex;align-items:center;justify-content:center;padding:20px}
.lgx[hidden]{display:none}
.lgb{background:#fff;border-radius:20px;width:min(340px,92vw);padding:26px 24px 22px;position:relative;text-align:center;box-shadow:0 18px 50px rgba(0,0,0,.35)}
.lgb h3{margin:0 0 8px;font-size:19px;font-weight:900}
.lgb p{margin:0 0 18px;color:var(--sub);font-size:14px}
.lgb .lgc{position:absolute;top:10px;right:12px;width:34px;height:34px;border-radius:50%;background:var(--raise);font-size:15px}
.bt.lgreen{background:#06c755;color:#fff;width:100%}
/* ---- v16.4：sheet 變體（置中彈窗）與格狀選單 ---- */
.shx.cen{align-items:center}
.shx.cen .shb{border-radius:22px;width:min(430px,94vw);max-height:84vh}
.plg{display:grid;grid-template-columns:repeat(4,1fr);gap:9px;padding:4px 0}
.plchip{border:1px solid var(--line);background:#fff;border-radius:12px;padding:12px 2px;font-weight:700;font-size:15px;min-height:48px}
.plchip.on{background:#fdf0f5;border-color:rgba(204,40,96,.5);color:var(--acc)}
.typg{display:grid;grid-template-columns:repeat(3,1fr);gap:9px;padding:4px 0}
.cal{margin-top:12px}
.cal .chd{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}
.cal .chd b{font-size:16px}
.cal .chd button{width:38px;height:38px;border-radius:50%;background:var(--raise);font-size:17px}
.cal table{width:100%;border-collapse:collapse;text-align:center}
.cal th{font-size:12px;color:var(--mute);font-weight:700;padding:4px 0}
.cal td{padding:2px}
.cal .dy{width:100%;aspect-ratio:1;border-radius:50%;font-size:14.5px;font-weight:600;position:relative}
.cal .dy small{position:absolute;left:50%;transform:translateX(-50%);bottom:1px;font-size:8.5px;color:var(--acc);font-weight:800}
.cal .dy:disabled{color:#c9c2d1}
.cal .dy.sel{background:var(--acc);color:#fff}
.cal .dy.sel small{color:#fff}
/* ---- v16.4：劇本 picker 封面格 ---- */
.scg{display:grid;grid-template-columns:repeat(4,1fr);gap:12px 10px;padding:4px 0}
.scc{position:relative;text-align:left;padding:0}
.scc .cv{width:100%;aspect-ratio:3/4;border-radius:8px}
.scc .cv i{font-size:26px}
.scc b{font-size:12.5px;display:block;margin-top:5px;line-height:1.35;font-weight:700}
.scc .bdg2{position:absolute;top:5px;left:5px;background:var(--acc);color:#fff;font-size:11px;font-weight:800;border-radius:99px;padding:1.5px 7px;z-index:2}
.scc[aria-checked="true"] .cv{outline:2.5px solid var(--acc);outline-offset:1.5px}
.ssmode{display:flex;gap:8px;align-items:center}
.ssmode .ssin{flex:1;margin:0}
.ssmt{flex:none;border:1px solid var(--line);border-radius:99px;padding:10px 15px;font-weight:800;font-size:14px;background:#fff}
.ssmt.on{background:var(--dark);color:#fff;border-color:var(--dark)}
/* ---- v16.4：店家圓形 logo／劇本磚／我的 ---- */
.stlogo{flex:none;width:62px;height:62px;border-radius:50%;padding:3px;background:linear-gradient(135deg,#ff8fb5,#cc2860)}
.stlogo .cv{width:100%;height:100%;border-radius:50%;border:2px solid #fff}
.stlogo .cv i{font-size:24px}
.stc .pk{color:var(--acc);font-weight:800}
.store-logo{display:flex;justify-content:center;margin:6px 0 2px}
.store-logo .stlogo{width:104px;height:104px}
.store-logo .stlogo .cv i{font-size:42px}
.fol{border:1.5px solid var(--ink);background:#fff;border-radius:99px;padding:7px 15px;font-weight:800;font-size:13.5px;flex:none}
.insrch{display:flex;gap:8px;margin:10px 0 4px}
.insrch select{font:inherit;font-size:15.5px;padding:12px 10px;border:1px solid var(--line);border-radius:99px;background:#fff;outline:none;flex:none}
.insrch input{flex:1;min-width:0;font:inherit;font-size:15.5px;padding:12px 16px;border:1px solid var(--line);border-radius:99px;background:#fff;outline:none}
.insrch input:focus{border-color:rgba(204,40,96,.5)}
.sgb{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;list-style:none;margin:12px 0 0;padding:0}
.brk a{position:relative;display:block;border-radius:14px;overflow:hidden}
.brk .cv{width:100%;height:118px;border-radius:14px}
.brk .cv i{font-size:40px}
.brk b{position:absolute;left:12px;bottom:9px;color:#fff;font-size:17px;font-weight:900;text-shadow:0 1px 6px rgba(0,0,0,.55)}
.brk .n{position:absolute;right:10px;bottom:9px;background:rgba(255,255,255,.92);color:var(--ink);font-size:12px;font-weight:800;border-radius:99px;padding:2.5px 9px}
.melogo{width:92px;height:92px;border-radius:26px;background:#fff;position:relative;margin:26px auto 8px;box-shadow:0 0 0 1px var(--line)}
.melogo:before{content:"";position:absolute;left:20px;top:20px;width:30px;height:30px;border-radius:9px;background:var(--dark)}
.melogo:after{content:"";position:absolute;right:17px;bottom:17px;width:27px;height:27px;border-radius:50%;background:var(--acc)}
.memini{text-align:center;color:var(--mute);font-size:12.5px;margin-top:22px}
.memini a{color:var(--acc);font-weight:700}
/* ---- v16.4：單團頁元件 ---- */
.gc1 .gt{position:absolute;z-index:3;top:calc(14px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);font-size:15px;font-weight:900;color:#ffb9d0;text-shadow:0 1px 6px rgba(0,0,0,.5)}
.bigneed{font-size:21px;font-weight:900;color:var(--acc);margin:8px 0 2px}
.bigneed.full{color:var(--mute)}
.shm{position:fixed;inset:0;z-index:120;background:rgba(26,23,29,.5);display:flex;align-items:flex-end;justify-content:center}
.shm[hidden]{display:none}
.shmb{background:#fff;width:min(560px,100%);border-radius:22px 22px 0 0;padding:12px 20px calc(20px + env(safe-area-inset-bottom))}
.shmb h3{margin:4px 0 12px;font-size:17px;font-weight:900;text-align:center}
.shmb .pv{display:flex;gap:12px;align-items:center;background:var(--dark);color:#fff;border-radius:14px;padding:12px 14px;margin-bottom:14px}
.shmb .pv .cv{width:46px;height:58px;border-radius:7px;flex:none}
.shmb .pv b{display:block;font-size:16px}
.shmb .pv small{color:#ffd7e6;font-weight:700}
.shmb .row4{display:grid;grid-template-columns:repeat(4,1fr);gap:9px}
.shmb .row4 a,.shmb .row4 button{border:1px solid var(--line);border-radius:12px;padding:11px 2px;font-weight:700;font-size:13.5px;text-align:center;background:#fff}
/* ---- v20：單團頁照範本全頁對齊 ---- */
.gc1 .fb,.gc1 .sh1{background:#fff;color:var(--dark);box-shadow:0 4px 16px rgba(0,0,0,.35);backdrop-filter:none}
.gc1 .im{padding-bottom:58px}
.gc1 .bg.gry img{filter:blur(26px) brightness(.55) grayscale(1)}
.gc1 .im .cvwrap.gry .cv img{filter:grayscale(1)}
.gcard{position:relative;z-index:2;max-width:860px;margin:-46px auto 0;background:#fff;border-radius:24px 24px 0 0;padding:0 20px 22px}
.gcard .hostrow{display:flex;align-items:flex-end;gap:12px}
.gcard .hav{width:78px;height:78px;border-radius:50%;background:var(--raise);color:var(--mute);display:flex;align-items:center;justify-content:center;font-weight:900;font-size:30px;margin-top:-39px;border:4px solid #fff;flex:none;overflow:hidden}
.gcard .hav img{width:100%;height:100%;object-fit:cover}
.gcard .hname{font-size:17px;font-weight:800;padding-bottom:8px}
.gcard .hcnt{margin-left:auto;color:var(--mute);font-size:14px;padding-bottom:10px;white-space:nowrap}
.gcard h1{font-size:30px;margin:12px 0 4px}
.gcard .spec{color:var(--sub);font-size:15px;margin:2px 0 0}
.gcard .spec .intro-link{color:var(--acc);font-weight:700;margin-left:10px;white-space:nowrap}
.gcard .dd2{display:flex;align-items:baseline;gap:10px;margin:16px 0 0}
.gcard .dd2 .md{font-size:42px;font-weight:900;letter-spacing:.01em;line-height:1}
.gcard .dd2 .wt{font-size:19px;font-weight:700}
.gcard .pl1{margin-top:8px;font-size:16.5px}
.gcard .seatrow{border-top:1.5px dashed var(--line);margin-top:18px;padding-top:16px;display:flex;gap:16px;justify-content:space-between;align-items:flex-start}
.gcard .needtxt{font-size:19px;font-weight:900;color:var(--acc);display:block;margin-bottom:10px}
.gcard .needtxt.full{color:#4a4450;font-size:26px}
.seatsq{display:flex;gap:6px;flex-wrap:wrap}
.seatsq i{width:30px;height:34px;border-radius:9px;background:#e8e4ef;font-style:normal}
.seatsq-t{color:var(--sub);font-size:14.5px;margin:0}
.gcard .pr2{text-align:right;flex:none}
.gcard .pr2 b{font-size:23px;font-weight:900}
.gcard .pr2 small{display:block;color:var(--mute);font-size:12.5px}
.gcard .cancelnote{background:#fdecec;color:#8f1d2c;border:1px solid #f3b8c0;border-radius:10px;padding:10px 14px;font-weight:700;font-size:14.5px;margin:0 0 12px}
.gcard .subnote{margin-top:10px}
.gcard .subnote .mo{display:inline-block;background:#fff0d6;color:#8a5a00;border:1px solid #f0d48a;font-size:12.5px;font-weight:800;padding:3px 10px;border-radius:99px}
.gcard .subnote .role{color:var(--sub);font-size:14px}
.gsec{max-width:860px;margin:0 auto;padding:6px 20px 10px}
.gsec h2{font-size:18.5px;margin:24px 0 10px;font-weight:900}
.gsec .intro-t{white-space:pre-wrap}
.ogrid{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:14px}
@media(max-width:560px){.ogrid{gap:10px}}
.askbox textarea{width:100%;border:1.5px solid var(--line);border-radius:14px;padding:12px 14px;font:inherit;font-size:15.5px;resize:vertical;min-height:84px;background:#fff}
.askbox .bt{width:100%;margin-top:10px}
/* v26 團頁留言串 */
.cmt{padding:10px 2px;border-top:1px solid var(--line)}
.cmt:first-child{border-top:0}
.cmt .cn{font-weight:800;font-size:14.5px}
.cmt .cd{color:var(--sub);font-size:12.5px;margin-left:8px}
.cmt .ct{margin:3px 0 0;font-size:15px;white-space:pre-wrap;word-break:break-word}
.cmt.rep{margin-left:26px;background:var(--raise);border-radius:12px;padding:10px 12px;border-top:0;margin-top:6px}
.cmt .rp{margin-top:4px;background:none;border:0;color:var(--acc);font-weight:800;font-size:13.5px;padding:6px 4px;min-height:36px;cursor:pointer}
.cmt .rbox{margin:6px 0 2px 26px}
.cmt .rbox textarea{width:100%;border:1.5px solid var(--line);border-radius:12px;padding:10px 12px;font:inherit;font-size:15px;resize:vertical;background:#fff}
.cmt .rbox .bt{margin-top:8px}
.bar .bt.only{flex:1;margin-left:0}
/* v20 分享 sheet：票券卡改本站設計語言（深紫黑底＋粉紅強調） */
.shmb .shhd{display:flex;align-items:center;justify-content:center;position:relative}
.shmb .shhd h3{margin:4px 0 12px}
.shmb .shx{position:absolute;right:0;top:0;width:38px;height:38px;border-radius:50%;background:var(--raise);font-size:15px}
.tkt{display:flex;background:var(--dark);color:#fff;border-radius:16px;overflow:hidden;margin-bottom:14px;text-align:left;width:100%}
.tkt .tk-cv{flex:none;width:104px;min-height:128px;position:relative;background:#372e45}
.tkt .tk-cv img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.tkt .tk-cv.gry img{filter:grayscale(1)}
.tkt .tk-cv .tk-i{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:40px;font-weight:900;color:#8f86a3;font-style:normal}
.tkt .tk-in{flex:1;min-width:0;padding:13px 14px}
.tkt .tk-top{display:flex;align-items:baseline;gap:8px}
.tkt .tk-top b{font-size:19px;font-weight:900;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tkt .tk-pr{margin-left:auto;color:#ff8fb8;font-weight:900;font-size:16.5px;white-space:nowrap}
.tkt .tk-spec{color:#cfc9d6;font-size:13px;margin:3px 0 0}
.tkt .tk-when{font-size:16.5px;font-weight:800;margin:8px 0 0}
.tkt .tk-pl{color:#cfc9d6;font-size:13.5px;margin:2px 0 0}
.tkt .tk-sub{display:inline-block;background:#f5b942;color:#231d2b;font-size:12.5px;font-weight:900;padding:2px 9px;border-radius:99px;margin-top:6px}
.tkt .tk-st{flex:none;width:42px;background:var(--acc);color:#fff;display:flex;align-items:center;justify-content:center}
.tkt .tk-st span{writing-mode:vertical-rl;font-weight:900;font-size:15.5px;letter-spacing:.28em}
.shmb .row5{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.shmb .row5 button{border:1px solid var(--line);border-radius:12px;padding:10px 1px;font-weight:700;font-size:13px;text-align:center;background:#fff}
.shmb .row5 button:disabled{opacity:.55}
.shmb .row5 #shLine{background:#06C755;border-color:#06C755;color:#fff}
.shmb .row5 #shComm{background:#06C755;border-color:#06C755;color:#fff}
.who .st.wl{background:#ece7f5;color:#5b4a8a}
`;
export const UI_CSS_ALL = UI_CSS + UI_CSS2 + UI_CSS3;

const ICON = {
  search:
    '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.8-3.8"/></svg>',
  cal: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  pin: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 21s-7-5.6-7-11a7 7 0 1114 0c0 5.4-7 11-7 11z"/><circle cx="12" cy="10" r="2.6"/></svg>',
  book: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2z"/><path d="M4 19a2 2 0 012-2h13"/></svg>',
  tag: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M3 12V4a1 1 0 011-1h8l9 9-9 9z"/><circle cx="8" cy="8" r="1.6"/></svg>',
  users:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="9" cy="8" r="3.4"/><path d="M3.5 20c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="17" cy="9" r="2.6"/><path d="M16 15.2c2.3.3 3.9 1.9 4.4 4.8"/></svg>',
  coin: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7v10M15 9.2c-.6-1-1.7-1.4-3-1.4-1.7 0-3 .9-3 2.2 0 3 6 1.6 6 4.2 0 1.3-1.3 2.2-3 2.2-1.3 0-2.4-.5-3-1.4"/></svg>',
  chevD:
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M5 9l7 7 7-7"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V4"/><path d="M5 5c4-2 7 2 14 0v9c-7 2-10-2-14 0"/></svg>',
  store:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7l1.2-3h13.6L20 7M4 7h16M4 7v13h16V7M9.5 20v-6h5v6"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><circle cx="12" cy="8" r="3.8"/><path d="M5 20c.8-3.6 3.6-5.4 7-5.4s6.2 1.8 7 5.4"/></svg>',
  plus: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M18 9a6 6 0 10-12 0c0 6-2.5 7-2.5 7h17S18 15 18 9"/><path d="M10 20a2.2 2.2 0 003.9 0"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="3.5" y="4.5" width="17" height="15" rx="3.5"/><path d="M8 10h8M8 14.5h5"/></svg>',
  back: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M15 5l-7 7 7 7"/></svg>',
  share:
    '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="6" cy="12" r="2.6"/><circle cx="17.5" cy="5.5" r="2.6"/><circle cx="17.5" cy="18.5" r="2.6"/><path d="M8.3 10.8l6.9-4M8.3 13.2l6.9 4"/></svg>',
};

export type UiActive = "home" | "scripts" | "stores" | "me" | "";

export interface UiShellOpts {
  title: string;
  desc?: string;
  ogImage?: string;
  active: UiActive;
  body: string;
  extraHead?: string;
  /** true 時不顯示底部 tab bar（例：單團頁有自己的 sticky bar） */
  hideTab?: boolean;
  /** true 時頂欄顯示鈴鐺＋頭像（已登入）；否則顯示「登入」鈕＋登入彈窗（照範本實測） */
  loggedIn?: boolean;
  /** true 時 pan 不加漸層裝飾（內容頁） */
  flatPan?: boolean;
}

export function uiShell(o: UiShellOpts): string {
  const navA = (href: string, label: string, key: UiActive) =>
    `<a href="${href}"${o.active === key ? ' aria-current="page"' : ""}>${label}</a>`;
  const tabA = (href: string, label: string, key: UiActive, icon: string) =>
    `<a href="${href}"${o.active === key ? ' aria-current="page"' : ""}>${icon}<span>${label}</span></a>`;
  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(o.title)}</title>
${o.desc ? `<meta name="description" content="${esc(o.desc)}">` : ""}
<meta property="og:title" content="${esc(o.title)}">
${o.desc ? `<meta property="og:description" content="${esc(o.desc)}">` : ""}
<meta property="og:type" content="website">
${o.ogImage ? `<meta property="og:image" content="${esc(o.ogImage)}">` : ""}
<meta name="theme-color" content="#231d2b">
<style>${UI_CSS_ALL}</style>
${o.extraHead ?? ""}
</head>
<body>
<header class="tb"><div class="w">
  <a class="logo" href="/party"><span class="lg" aria-hidden="true"></span>不說揪團</a>
  <nav>${navA("/party", "找團", "home")}${navA("/scripts", "劇本", "scripts")}${navA("/stores", "店家", "stores")}</nav>
  <form class="srch" action="/scripts" method="get" role="search">${ICON.search}<input name="q" type="search" placeholder="搜尋劇本" aria-label="搜尋劇本或密室"></form>
  ${o.loggedIn
    ? `<div class="icns"><a class="icb" href="/notifications" aria-label="通知">${ICON.bell}</a><a class="icb av" href="/me" aria-label="我的">${ICON.user}</a></div>`
    : `<div class="icns"><button class="lgin" id="loginBtn" type="button">登入</button></div>`}
  <div class="who"><a class="cta" href="/party/host">我要開團</a></div>
</div></header>
${o.body}
<footer class="ft"><div class="w">
  <b>不說揪團</b>
  <a href="/party">找團</a><a href="/scripts">劇本・密室</a><a href="/stores">店家</a><a href="/party-admin">開團管理</a><a href="/me">我的</a>
  <span class="cp">劇本與密室目錄資料來源：Larpedia、劇點、逃脫吧（僅事實欄位）；封面版權屬各原作者。</span>
</div></footer>
${
  o.hideTab
    ? ""
    : `<nav class="tab" aria-label="主導覽">
  ${tabA("/party", "找團", "home", ICON.home)}
  ${tabA("/scripts", "劇本", "scripts", ICON.book)}
  <a class="new" href="/party/host"><span class="fab">${ICON.list}</span><span>主揪</span></a>
  ${tabA("/stores", "店家", "stores", ICON.store)}
  ${tabA("/me", "我的", "me", ICON.user)}
</nav>`
}
${o.loggedIn ? "" : `<div class="lgx" id="lgx" hidden><div class="lgb" role="dialog" aria-modal="true" aria-label="用 LINE 登入"><button class="lgc" id="lgClose" type="button" aria-label="關閉">✕</button><h3>用 LINE 登入</h3><p>登入後可以申請加入、開團與接收通知。</p><a class="bt lgreen" href="${process.env["PARTY_LIFF_ID"] ? `https://liff.line.me/${process.env["PARTY_LIFF_ID"]}/me` : "/me"}">用 LINE 登入</a></div></div><script>(function(){var b=document.getElementById("loginBtn"),x=document.getElementById("lgx"),c=document.getElementById("lgClose");if(!b||!x)return;b.addEventListener("click",function(){x.hidden=false});c.addEventListener("click",function(){x.hidden=true});x.addEventListener("click",function(e){if(e.target===x)x.hidden=true});})();</script>`}
</body>
</html>`;
}

/** 深色 hero 段（首頁/列表頁共用） */
export function heroHtml(h1: string, cntHtml: string, sub?: string): string {
  return `<div class="w"><section class="hero"><h1>${esc(h1)}</h1><span class="cnt">${cntHtml}</span>${sub ? `<p class="sub">${esc(sub)}</p>` : ""}</section></div>`;
}

/** 封面圖（有圖出 img、無圖出字磚） */
export function coverHtml(url: string, name: string): string {
  const ch = esc((name || "？").slice(0, 1));
  return `<span class="cv"><i aria-hidden="true">${ch}</i>${url ? `<img src="${esc(url)}" alt="${esc(name)}封面" loading="lazy" onerror="this.remove()">` : ""}</span>`;
}

/**
 * v20：座位方格（照範本 que1go 單團頁）——一排淺灰圓角方格，已佔與
 * 空位同外觀（範本座位圖本身就不標人名/狀態），數量資訊走 aria-label。
 * 總數 >12 時方格會太擠，改出文字摘要。
 */
export function seatsSqHtml(total: number, filled: number, need: number): string {
  if (total <= 0) return "";
  if (total > 12) {
    return `<p class="seatsq-t">共 ${total} 個位置，已佔 ${filled} 個${need > 0 ? `，還缺 ${need} 個` : ""}</p>`;
  }
  let s = `<div class="seatsq" role="img" aria-label="共 ${total} 個位置，還缺 ${need} 個">`;
  for (let i = 0; i < total; i++) s += "<i></i>";
  return s + "</div>";
}

/** 座位圓格（總數 ≤12 才出）：filled 已佔、need 缺額（粉紅虛線＋性別字，needLabels 對應缺額序）、me 我的 */
export function seatsHtml(total: number, filled: number, need: number, mine = 0, needLabels: string[] = []): string {
  if (total <= 0 || total > 12) return "";
  let s = `<div class="seats" role="img" aria-label="共 ${total} 個位置，還缺 ${need} 個">`;
  for (let i = 0; i < total; i++) {
    if (i < mine) s += '<i class="me"></i>';
    else if (i < filled) s += "<i></i>";
    else s += `<i class="need">${esc(needLabels[i - filled] ?? "")}</i>`;
  }
  return s + "</div>";
}

export interface CardData {
  code: string;
  title: string;
  cover: string;
  main: string;
  city: string;
  venue: string;
  priv: boolean;
  host: string;
  hostTag: string;
  ts: number;
  date: string;
  time: string;
  m: number;
  f: number;
  a: number;
  spots: number;
  total: number;
  fee: number;
  subsidy: string;
  type: string;
  full: boolean;
}

/** 缺額組字（卡片版）：缺 3 男 3 女 1 不限／缺 5 位／已額滿 */
export function needText(d: { m: number; f: number; a: number; spots: number; full: boolean }): string {
  if (d.full) return "已額滿";
  const parts: string[] = [];
  if (d.m > 0) parts.push(`${d.m} 男`);
  if (d.f > 0) parts.push(`${d.f} 女`);
  if (d.a > 0) parts.push(`${d.a} 不限`);
  if (!parts.length) return `缺 ${d.spots} 人`;
  return "缺 " + parts.join(" ");
}

/** 團卡片（server 端首屏版；client 端 HOME_JS 有同一份組字邏輯） */
export function eventCardHtml(d: CardData): string {
  const place = d.priv ? `私團・${d.venue}` : d.city ? `${d.city}-${d.venue}` : d.venue;
  const ttCls = d.title.length > 14 ? "tt ln" : d.title.length > 7 ? "tt l8" : "tt";
  return `<li class="tl${d.full ? " off" : ""}" data-t="${esc(d.main)}">
<a class="tc" href="/g/${esc(d.code)}" aria-label="${esc(d.title)}">${coverHtml(d.cover, d.title)}<em>${esc(d.main)}</em>${d.city ? `<span class="ct">${esc(d.city)}</span>` : ""}</a>
<div class="ti">
<p class="ho"><span class="av" aria-hidden="true">${esc(d.host.slice(0, 1) || "揪")}</span><span class="hn">${esc(d.host)}</span>${d.subsidy ? `<span class="subt">${/^\d+$/.test(d.subsidy.trim()) ? `↓補貼 ${Number(d.subsidy.trim()).toLocaleString("zh-Hant")} 元` : `補貼 ${esc(d.subsidy)}`}</span>` : ""}${d.hostTag ? `<span class="tag">${esc(d.hostTag)}</span>` : ""}</p>
<a class="${ttCls}" href="/g/${esc(d.code)}">${esc(d.title)}</a>
<p class="dh"><time datetime="${new Date(d.ts).toISOString()}">${esc(d.date)}</time><span>${esc(d.time)}</span><span class="pl">${esc(place)}</span></p>
<p class="r"><strong${d.full ? ' class="full"' : ""}>${esc(needText(d))}</strong><i>${d.fee > 0 ? `${d.fee.toLocaleString("zh-Hant")} 元` : "免費"}</i></p>
</div></li>`;
}

export interface ScriptCardData {
  id: string;
  name: string;
  cover: string;
  meta: string;
  open: number;
  kind: "larp" | "escape";
  /** v19：站主玩過（逃脫吧清單對名），true 才出綠色「玩過」標 */
  played?: boolean;
  /** v25：站主玩過（劇點清單對名），true 才出藍色「玩過（劇點）」標，與逃脫吧標分開 */
  spotPlayed?: boolean;
  /** v61：逃脫吧評分（0–5），有值才出 ⭐ 標（只有密室主題有） */
  rating?: number;
}

/** 劇本/密室小卡（翻翻劇本、目錄格共用）；meta 首段一律是類別（劇本/密室），混列時也分得清 */
export function scriptCardHtml(s: ScriptCardData): string {
  const kindWord = s.kind === "escape" ? "密室" : "劇本";
  const meta = [kindWord, ...s.meta.split("・").filter((g) => g !== kindWord)].join("・");
  return `<li class="sgi"><a href="/s/${esc(s.id)}">${coverHtml(s.cover, s.name)}<b>${esc(s.name)}</b><small>${esc(meta)}</small>${s.open > 0 ? `<span class="op">${s.open} 團缺人</span>` : ""}${s.rating ? `<span class="rt">⭐ ${s.rating.toFixed(1)}</span>` : ""}${s.played ? `<span class="pld">✓ 玩過</span>` : ""}${s.spotPlayed ? `<span class="pld spot">✓ 玩過（劇點）</span>` : ""}</a></li>`;
}

/** 店家卡：圓形 logo＋粉紅漸層環、店名、粉紅「N 團缺人」（照範本） */
export function storeCardHtml(v: { id: string; name: string; city: string; count: number; open: number; cover: string; addr?: string }): string {
  return `<li><a class="stc" href="/store/${esc(v.id)}"><span class="stlogo">${coverHtml(v.cover, v.name)}</span><span><b>${esc(v.name)}</b><small>${esc(v.city)}</small>${v.open > 0 ? `<small class="pk">${v.open} 團缺人</small>` : `<small>${v.count} 款作品</small>`}${v.addr ? `<small>${esc(v.addr)}</small>` : ""}</span><span class="chev">›</span></a></li>`;
}

export const FILTER_ICONS = {
  pin: ICON.pin,
  cal: ICON.cal,
  book: ICON.book,
  tag: ICON.tag,
  users: ICON.users,
  coin: ICON.coin,
  chevD: ICON.chevD,
  back: ICON.back,
  share: ICON.share,
};

/**
 * 首頁篩選互動（client JS 字串）。資料由頁面注入：
 * window.__EV = CardData[]、window.__SC = [{n,c,k}]（劇本 picker，k 分組用）、
 * window.__VN = {城市: [店名]}、window.__PRIV = 私團場地名陣列、
 * window.__DC = 預設城市（地點 pill 預設選定，照範本）。
 * 組字邏輯與 eventCardHtml 對齊（改一邊要同步另一邊）。
 */
export const HOME_JS = `
(function(){
"use strict";
var EV = window.__EV || [], SC = window.__SC || [], VN = window.__VN || {}, PRIV = window.__PRIV || [];
var DC = window.__DC || "";
var F = { place: DC? "c:"+DC : "", date:"", d1:"", d2:"", scripts:[], type:"", sex:"", sub:false };
var $ = function(id){ return document.getElementById(id); };
function esc(s){ return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
function needText(d){ if(d.full) return "已額滿"; var p=[]; if(d.m>0)p.push(d.m+" 男"); if(d.f>0)p.push(d.f+" 女"); if(d.a>0)p.push(d.a+" 不限"); return p.length? "缺 "+p.join(" ") : "缺 "+d.spots+" 人"; }
function coverHtml(url,name){ var ch = esc((name||"？").slice(0,1)); return '<span class="cv"><i aria-hidden="true">'+ch+'</i>'+(url? '<img src="'+esc(url)+'" alt="" loading="lazy" onerror="this.remove()">':'')+'</span>'; }
function cardHtml(d){
  var place = d.priv? "私團・"+d.venue : (d.city? d.city+"-"+d.venue : d.venue);
  var tt = d.title.length>14? "tt ln" : d.title.length>7? "tt l8" : "tt";
  return '<li class="tl'+(d.full?" off":"")+'" data-t="'+esc(d.main)+'">'
  + '<a class="tc" href="/g/'+esc(d.code)+'">'+coverHtml(d.cover,d.title)+'<em>'+esc(d.main)+'</em>'
  + (d.city? '<span class="ct">'+esc(d.city)+'</span>':'') + '</a>'
  + '<div class="ti"><p class="ho"><span class="av" aria-hidden="true">'+esc((d.host||"揪").slice(0,1))+'</span><span class="hn">'+esc(d.host)+'</span>'
  + (d.subsidy? '<span class="subt">'+(/^\d+$/.test(String(d.subsidy).trim())? "↓補貼 "+Number(String(d.subsidy).trim()).toLocaleString("zh-Hant")+" 元" : "補貼 "+esc(d.subsidy))+'</span>':'')
  + (d.hostTag? '<span class="tag">'+esc(d.hostTag)+'</span>':'') + '</p>'
  + '<a class="'+tt+'" href="/g/'+esc(d.code)+'">'+esc(d.title)+'</a>'
  + '<p class="dh"><time>'+esc(d.date)+'</time><span>'+esc(d.time)+'</span><span class="pl">'+esc(place)+'</span></p>'
  + '<p class="r"><strong'+(d.full?' class="full"':'')+'>'+esc(needText(d))+'</strong><i>'+(d.fee>0? Number(d.fee).toLocaleString("zh-Hant")+" 元":"免費")+'</i></p>'
  + '</div></li>';
}
function dayStart(ts){ var d=new Date(ts); d.setHours(0,0,0,0); return d.getTime(); }
function dateRange(){
  if(F.date==="d"){ if(F.d1) return [new Date(F.d1+"T00:00").getTime(), new Date(F.d1+"T23:59:59").getTime()]; return null; }
  if(F.date==="c"){ if(F.d1&&F.d2) return [new Date(F.d1+"T00:00").getTime(), new Date(F.d2+"T23:59:59").getTime()]; return null; }
  if(!F.date) return null;
  var now=new Date(); now.setHours(0,0,0,0); var t=now.getTime(), dow=now.getDay();
  if(F.date==="mo") return [t, t+30*864e5+86399999];
  var toSat = (6-dow+7)%7; if(F.date==="wk2") toSat+=7;
  var s=t+toSat*864e5; return [s, s+864e5+86399999];
}
function match(d){
  if(F.place){ if(F.place==="priv"){ if(!d.priv) return false; } else if(F.place.indexOf("c:")===0){ if(d.city!==F.place.slice(2)) return false; } else if(F.place.indexOf("v:")===0){ if(d.venue!==F.place.slice(2)) return false; } }
  var r=dateRange(); if(r && (d.ts<r[0]||d.ts>r[1])) return false;
  if(F.scripts.length && F.scripts.indexOf(d.title)<0) return false;
  if(F.type && d.main!==F.type) return false;
  if(F.sex==="m" && !(d.m>0||d.a>0)) return false;
  if(F.sex==="f" && !(d.f>0||d.a>0)) return false;
  if(F.sub && !d.subsidy) return false;
  return true;
}
function hasFilter(){ return !!(F.place||F.date||F.scripts.length||F.type||F.sex||F.sub); }
function pill(id,label,on){ var b=$(id); if(!b) return; b.querySelector(".lb").textContent=label; b.classList.toggle("on",!!on); b.setAttribute("aria-pressed", on?"true":"false"); }
function apply(){
  var list = EV.filter(match);
  $("gl").innerHTML = list.map(cardHtml).join("");
  $("cnt").innerHTML = "<b>"+list.length+"</b> 團缺人";
  var emp=$("emp");
  if(list.length){ emp.hidden=true; }
  else{
    emp.hidden=false;
    emp.innerHTML = (EV.length && hasFilter())
      ? '<p class="big">這個條件現在沒有團</p><p>換個條件看看，或自己開一團。</p><div class="row"><button class="bt line" id="empClear">清除條件</button><a class="bt pink" href="/party/host">我要開團</a></div>'
        + '<div style="margin-top:26px;border-top:1px dashed var(--line,#e5e0ea);padding-top:20px"><p class="big">想玩的沒開？許個願</p><p>留下想玩的主題，主揪看到就會考慮開團。</p><div class="row"><input id="wishName" type="text" maxlength="60" placeholder="想玩的主題名" style="flex:1;min-width:180px;min-height:44px;padding:8px 12px;border:1px solid var(--line,#ddd);border-radius:10px;font-size:15px"><button class="bt pink" id="wishBtn" type="button">許願</button></div><p id="wishMsg" style="margin-top:8px"></p></div>'
      : '<p class="big">目前沒有招募中的團</p><p>還沒有人開團，成為第一個主揪吧！</p><div class="row"><a class="bt pink" href="/party/host">主揪開團</a></div>';
    var c=$("empClear"); if(c) c.addEventListener("click", function(){ F={place:DC? "c:"+DC : "",date:"",d1:"",d2:"",scripts:[],type:"",sex:"",sub:false}; syncPills(); apply(); });
    var wb=$("wishBtn"); if(wb) wb.addEventListener("click", function(){
      var name=($("wishName").value||"").trim(); var msg=$("wishMsg");
      if(!name){ msg.textContent="先填想玩的主題名。"; return; }
      wb.disabled=true; msg.textContent="送出中…";
      fetch("/party/wishes", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ themeName: name }) })
        .then(function(r){ return r.json(); })
        .then(function(d){ if(d && d.ok){ msg.textContent="許願成功！主揪會看到你的願望。"; $("wishName").value=""; } else { msg.textContent=(d && d.error) || "送出失敗，請再試一次。"; } })
        .catch(function(){ msg.textContent="送出失敗：網路不穩。"; })
        .then(function(){ wb.disabled=false; });
    });
  }
  syncPills();
}
function placeLabel(){ if(!F.place) return "地點"; if(F.place==="priv") return "私團"; return F.place.slice(2); }
function dateLabel(){ if(!F.date) return "日期"; if(F.date==="wk") return "這個週末"; if(F.date==="wk2") return "下個週末"; if(F.date==="mo") return "一個月內"; if(F.date==="d") return F.d1.slice(5).replace("-","/"); return F.d1.slice(5)+" – "+F.d2.slice(5); }
function scriptLabel(){ if(!F.scripts.length) return "劇本"; if(F.scripts.length===1) return F.scripts[0]; return F.scripts.length+" 本"; }
function syncPills(){
  pill("fp-place", placeLabel(), !!F.place);
  pill("fp-date", dateLabel(), !!F.date);
  pill("fp-script", scriptLabel(), !!F.scripts.length);
  pill("fp-type", F.type||"類型", !!F.type);
  pill("fp-sex", F.sex==="m"?"缺男生":F.sex==="f"?"缺女生":"男女", !!F.sex);
  pill("fp-sub", "主揪補貼", F.sub);
}
/* ---- sheet ---- */
var shx=$("shx"), shbd=$("shbd"), sht=$("sht"), shf=$("shf");
function closeSheet(){ shx.hidden=true; shx.classList.remove("cen"); shbd.innerHTML=""; shf.innerHTML=""; }
function openSheet(title, bodyHtml, footHtml){ shx.classList.remove("cen"); sht.textContent=title; shbd.innerHTML=bodyHtml; shf.innerHTML=footHtml||""; shx.hidden=false; }
function openCentered(title, bodyHtml){ sht.textContent=title; shbd.innerHTML=bodyHtml; shf.innerHTML=""; shx.classList.add("cen"); shx.hidden=false; }
shx.addEventListener("click", function(e){ if(e.target===shx) closeSheet(); });
$("shc").addEventListener("click", closeSheet);
document.addEventListener("keydown", function(e){ if(e.key==="Escape") closeSheet(); });
function foot(clearFn, doneLabel){ shf.innerHTML=""; var c=document.createElement("button"); c.className="bt line"; c.textContent="清除"; c.addEventListener("click", function(){ clearFn(); }); var d=document.createElement("button"); d.className="bt pink"; d.textContent=doneLabel||"完成"; d.addEventListener("click", function(){ closeSheet(); apply(); }); shf.appendChild(c); shf.appendChild(d); }
function opt(label, checked, fn, extra){ var b=document.createElement("button"); b.className="opt"; b.setAttribute("aria-checked", checked?"true":"false"); b.innerHTML=esc(label)+(extra||"")+(checked? '<span class="ck">✓</span>':''); b.addEventListener("click", fn); return b; }
function openPlace(){
  var cities=["台北","台中","高雄","新北","桃園","新竹","雲林","嘉義","台南","花蓮"];
  Object.keys(VN).forEach(function(c){ if(cities.indexOf(c)<0) cities.push(c); });
  var h='<div class="plg">'
    + '<button class="plchip'+(!F.place?" on":"")+'" data-p="">全台</button>'
    + cities.map(function(c){ return '<button class="plchip'+(F.place==="c:"+c?" on":"")+'" data-p="c:'+esc(c)+'">'+esc(c)+'</button>'; }).join("")
    + '<button class="plchip'+(F.place==="priv"?" on":"")+'" data-p="priv">私團</button></div>';
  openSheet("選擇縣市", h);
  shf.innerHTML="";
  shbd.querySelectorAll("[data-p]").forEach(function(b){ b.addEventListener("click", function(){ F.place=b.getAttribute("data-p"); closeSheet(); apply(); }); });
}
var calY=0, calM=0;
function isoOf(y,m,d){ return y+"-"+String(m+1).padStart(2,"0")+"-"+String(d).padStart(2,"0"); }
function openDate(){
  var base = F.date==="d" && F.d1? new Date(F.d1+"T00:00") : new Date();
  calY=base.getFullYear(); calM=base.getMonth();
  var q=[["wk","這個週末"],["wk2","下個週末"],["mo","一個月內"]];
  var h='<div class="dtq">'+q.map(function(x){ return '<button class="chip'+(F.date===x[0]?" on":"")+'" data-d="'+x[0]+'">'+x[1]+'</button>'; }).join("")+'</div><div class="cal" id="calB"></div>';
  openSheet("選日期", h);
  shbd.querySelectorAll("[data-d]").forEach(function(b){ b.addEventListener("click", function(){ F.date=b.getAttribute("data-d"); F.d1=""; F.d2=""; closeSheet(); apply(); }); });
  drawCal();
  if(F.date==="d") dateFoot(); else shf.innerHTML="";
}
function dateFoot(){ foot(function(){ F.date=""; F.d1=""; }, "完成"); }
function drawCal(){
  var el=$("calB"); if(!el) return;
  var now=new Date(); now.setHours(0,0,0,0);
  var first=new Date(calY,calM,1), startDow=first.getDay(), days=new Date(calY,calM+1,0).getDate();
  var cells="";
  for(var i=0;i<startDow;i++) cells+="<td></td>";
  for(var d=1;d<=days;d++){
    var dt=new Date(calY,calM,d), iso=isoOf(calY,calM,d), past=dt.getTime()<now.getTime(), isToday=dt.getTime()===now.getTime(), sel=F.date==="d"&&F.d1===iso;
    cells+='<td><button class="dy'+(sel?" sel":"")+'" data-iso="'+iso+'"'+(past?" disabled":"")+'>'+d+(isToday?'<small>今天</small>':"")+"</button></td>";
    if((startDow+d)%7===0) cells+="</tr><tr>";
  }
  el.innerHTML="<div class='chd'><button id='calPrev' aria-label='上個月'>‹</button><b>"+calY+" 年 "+(calM+1)+" 月</b><button id='calNext' aria-label='下個月'>›</button></div>"
    +'<table><tr><th>日</th><th>一</th><th>二</th><th>三</th><th>四</th><th>五</th><th>六</th></tr><tr>'+cells+"</tr></table>";
  $("calPrev").addEventListener("click", function(){ calM--; if(calM<0){calM=11;calY--;} drawCal(); });
  $("calNext").addEventListener("click", function(){ calM++; if(calM>11){calM=0;calY++;} drawCal(); });
  el.querySelectorAll(".dy[data-iso]").forEach(function(b){ b.addEventListener("click", function(){ F.date="d"; F.d1=b.getAttribute("data-iso"); F.d2=""; drawCal(); dateFoot(); }); });
}
var ssMulti=false;
function openScript(){
  ssMulti=false;
  openSheet("劇本", '<div class="ssmode"><input class="ssin" id="ssQ" type="search" placeholder="搜尋劇本／密室名稱" autocomplete="off"><button class="ssmt" id="ssMt" type="button">多選</button></div><div id="ssL" style="margin-top:12px"></div>');
  shf.innerHTML="";
  drawScripts("");
  $("ssQ").addEventListener("input", function(){ drawScripts(this.value.trim()); });
  $("ssMt").addEventListener("click", function(){ ssMulti=!ssMulti; this.classList.toggle("on", ssMulti); this.textContent=ssMulti? "單選":"多選"; scriptFoot(); });
}
function scriptFoot(){
  if(!ssMulti){ shf.innerHTML=""; return; }
  shf.innerHTML="";
  var c=document.createElement("button"); c.className="bt line"; c.textContent="清除";
  c.addEventListener("click", function(){ F.scripts=[]; drawScripts($("ssQ").value.trim()); scriptFoot(); });
  var d=document.createElement("button"); d.className="bt pink"; d.textContent="看這 "+F.scripts.length+" 本";
  d.addEventListener("click", function(){ closeSheet(); apply(); });
  shf.appendChild(c); shf.appendChild(d);
}
function drawScripts(q){
  var el=$("ssL"); if(!el) return; el.innerHTML="";
  var list=SC.filter(function(s){ return !q || s.n.indexOf(q)>=0; }).slice(0,96);
  if(!list.length){ el.innerHTML='<p style="color:var(--mute);padding:8px">找不到這本。</p>'; return; }
  var groups=[["劇本殺","larp"],["密室","escape"]];
  groups.forEach(function(g){
    var items=list.filter(function(s){ return (s.k||"larp")===g[1]; });
    if(!items.length) return;
    var h=document.createElement("div"); h.className="scgh"; h.textContent=g[0]; el.appendChild(h);
    var grid=document.createElement("div"); grid.className="scg"; el.appendChild(grid);
    items.forEach(function(s){
      var on=F.scripts.indexOf(s.n)>=0;
      var b=document.createElement("button"); b.className="scc"; b.setAttribute("aria-checked", on?"true":"false");
      b.innerHTML=coverHtml(s.c,s.n)+(s.o>0? '<span class="bdg2">'+s.o+' 團</span>':'')+"<b>"+esc(s.n)+"</b>";
      b.addEventListener("click", function(){
        if(!ssMulti){ F.scripts=[s.n]; closeSheet(); apply(); return; }
        var i=F.scripts.indexOf(s.n); if(i>=0)F.scripts.splice(i,1); else F.scripts.push(s.n);
        drawScripts($("ssQ").value.trim()); scriptFoot();
      });
      grid.appendChild(b);
    });
  });
}
function openType(){
  var all=["","情感","推理","還原","恐怖","歡樂","機制","陣營","密室"];
  var h='<div class="typg">'+all.map(function(m){ return '<button class="plchip'+(F.type===m?" on":"")+'" data-t="'+esc(m)+'">'+(m||"全部")+"</button>"; }).join("")+"</div>";
  openCentered("類型", h);
  shbd.querySelectorAll("[data-t]").forEach(function(b){ b.addEventListener("click", function(){ F.type=b.getAttribute("data-t"); closeSheet(); apply(); }); });
}
function openSex(){
  var all=[["","全部"],["m","缺男生"],["f","缺女生"]];
  var h='<div class="typg">'+all.map(function(x){ return '<button class="plchip'+(F.sex===x[0]?" on":"")+'" data-s="'+x[0]+'">'+x[1]+"</button>"; }).join("")+"</div>";
  openCentered("男女", h);
  shbd.querySelectorAll("[data-s]").forEach(function(b){ b.addEventListener("click", function(){ F.sex=b.getAttribute("data-s"); closeSheet(); apply(); }); });
}
$("fp-place").addEventListener("click", openPlace);
$("fp-date").addEventListener("click", openDate);
$("fp-script").addEventListener("click", openScript);
$("fp-type").addEventListener("click", openType);
$("fp-sex").addEventListener("click", openSex);
$("fp-sub").addEventListener("click", function(){ F.sub=!F.sub; apply(); });
syncPills();
apply();
/* 橫幅 dots＋自動輪播 */
var bnr=$("bnr"), bnd=$("bnd");
if(bnr&&bnd){ bnr.addEventListener("scroll", function(){ var i=Math.round(bnr.scrollLeft/Math.max(1,bnr.clientWidth*0.86)); var ds=bnd.children; for(var k=0;k<ds.length;k++) ds[k].className = k===i? "on":""; }, {passive:true});
  if(bnr.children.length>1){ var bi=0; setInterval(function(){ if(document.hidden) return; bi=(bi+1)%bnr.children.length; bnr.scrollTo({left: bi*bnr.clientWidth*0.86, behavior:"smooth"}); }, 9000); } }
})();
`;
