# api-server 運維筆記

## 健康檢查與監控

- `GET /api/healthz` 永遠回 `{ status: "ok" }`,是 keepalive 和外部 uptime 檢查的目標。
- webhook 耗時已寫 log:`routing text` → `routed, sending reply` 的 `ms` 欄位、
  以及 `reply sent`。回覆延遲突然變長時先看這段,再看上游(股價/天氣/超商官網)。
- 建議的外部監控:uptime 檢查打 `/api/healthz`,另設一個告警條件是
  log 裡 `event handler failed` 短時間內大量出現(代表某支服務掛了,
  使用者現在只會收到「請再試一次」的備援訊息)。

## 廣播與配額

- 立即廣播(`POST /api/broadcasts`)發送前會查 LINE 廣播配額,配額用完直接回 429,
  不會留下一筆 failed 紀錄。
- 排程廣播在 tick 時也會查配額,配額用完時該筆保持 `scheduled` 不動,
  等配額恢復或管理員手動處理再發,不會被標成 failed 丟掉。
- 排程預設由 in-process 每 30 秒輪詢(`SCHEDULER_ENABLED` 預設開啟)。
  改走外部 cron 時:部署環境設 `SCHEDULER_ENABLED=false`,並啟用
  外部 tick workflow(檔案尚未進 repo,因 push 需要 GitHub 授權的 workflow
  權限,補授權後再補推 `.github/workflows/broadcast-tick.yml`;
  該 workflow 平時只打 `POST /api/broadcasts/tick`,排程預設註解)。

## 安全相關環境變數

- `ADMIN_ORIGINS`:管理面板來源,逗號分隔。沒設定時 CORS 保持全開並在啟動時寫警告,
  上線前務必設定。
- `BROADCAST_TICK_SECRET`:外部 cron 觸發廣播的 secret。沒設定時
  `POST /api/broadcasts/tick` 直接回 503。
- `/api/debug/logs` 已收回管理員驗證後面,未登入回 401。

## 查行事曆功能

版主本人在 LINE 問「今天有什麼行程」「明天行程」「這週行程」時,
bot 以 Google 服務帳號**唯讀**查詢他的日曆回覆。實作在
`src/lib/services/calendar.ts`,授權 scope 只有 `calendar.readonly`,
就算金鑰外洩也不能改行程。其他人問行程一律婉拒,不洩漏內容。

三個環境變數都設定了功能才啟用,缺任一自動停用(不影響其他功能):

- `OWNER_LINE_USER_ID`:版主本人的 LINE user ID。取得方式:管理後台
  「好友名單」頁(`/users`)裡找自己那一筆(第一筆記錄),複製 user_id。
- `GOOGLE_SERVICE_ACCOUNT_JSON`:服務帳號金鑰 JSON 整包貼上。
- `GOOGLE_CALENDAR_ID`:要讀的日曆 ID,通常是版主的 Gmail 地址。

一次性設定(在 Google 端,約 10 分鐘):

1. 到 Google Cloud Console 建立(或選一個)專案,啟用 **Google Calendar API**。
2. 「IAM 與管理」→「服務帳號」→ 建立服務帳號(不用給它任何專案角色)。
3. 對該服務帳號建立金鑰(JSON),下載 JSON 檔——整包內容就是
   `GOOGLE_SERVICE_ACCOUNT_JSON` 要貼的值。記下服務帳號的信箱
   (形如 `xxx@專案.iam.gserviceaccount.com`)。
4. 到 Google 日曆(網頁版)→ 設定 → 選要被查的那個日曆 →
   「與特定人員共用」→ 把服務帳號信箱加進去,權限選
   「查看所有活動詳細資料」。沒共用 API 會回 404,這是最常見的漏步驟。
5. 在 Render Dashboard → line-bot-api → Environment 新增上面三個變數,
   存檔後等它重新部署完成。
6. 用自己的 LINE 傳「今天有什麼行程」實測;別人傳同樣訊息應該只會
   收到婉拒,這樣就是對的。

## 查火車時刻表功能

使用者在 LINE 問「台北到花蓮」「查火車 台中 台北」時,bot 查台鐵
當天接下來的班次(最多 5 班:車次、車種、發車→抵達、即時誤點)回覆。
實作在 `src/lib/services/train.ts`,資料來源是交通部 TDX 平台的
v2 API(每日站間時刻表 + TrainLiveBoard),所有人都可以用
(不像行事曆限版主)。

時刻表走 `rail-timetable.ts` 的整天班次來源鏈(台鐵:TDX
DailyTimetable/Today → 台鐵 ODS 官方檔案 → TDX GeneralTimetable;
高鐵:TDX Today → GeneralTimetable),抓好整天班次後本地過濾起訖,
程序內快取 30 分。不再直打 DailyTimetable/OD 端點:2026-12-25
該端點在正式環境回空資料,bot 曾把空資料誤報成「今天剩下的車
都開完了」;改版後上游全滅只會回「查詢暫時失敗」,有資料且
真的全發車才會說「都開完了」。高鐵(train 同批)實作在 thsr.ts。

兩個環境變數都設定了功能才啟用,缺任一自動停用(不影響其他功能):

- `TDX_CLIENT_ID` / `TDX_CLIENT_SECRET`:TDX 會員中心的 API 金鑰。

一次性設定(在 TDX 端):

1. 到 https://tdx.transportdata.tw/register 註冊「一般會員」
   (信箱需為 edu/org/gov 以外域名)。流程含 **Email 驗證、台灣手機
   簡訊驗證**,送出後還要等 **管理員審核**(約 3 個工作日,Email 通知)。
   手機驗證必須用真人的台灣門號,這一步沒辦法用信箱代替。
2. 審核通過後登入會員中心 →「資料服務」→「API 金鑰」→ 建立金鑰,
   取得 Client Id 與 Client Secret(每個帳號至多 3 組)。
3. 在 Render Dashboard → line-bot-api → Environment 新增上面兩個
   變數,存檔後等它重新部署完成。
4. 用 LINE 傳「台北到花蓮」實測,應該回今天接下來的台鐵班次;
   傳「查火車」會回問法範例。

## 導航問路功能

使用者傳一次「位置訊息」後,問「去花蓮怎麼搭」「怎麼去故宮」,
bot 用他傳的那次位置當起點,回最近的台鐵/高鐵站 + 接下來的班次
(實作 `src/lib/services/nav.ts`)。同一組 TDX 金鑰,沒多餘設定。

- 位置保存:DB 的 `user_locations` 表(`user-locations.ts`,懶建表、
  best-effort;DB 不可用時退回 in-memory,重啟遺失)。
- 終點 geocode:OpenStreetMap Nominatim(免費免金鑰,結果快取 24h)。
- 車站清單:一律走 `stations-repo.ts`(目前是程序內快取包 TDX 同步;
  之後改成讀 DB 只動該檔案)。
- 誠實限制:LINE 不能背景定位,bot 只用使用者主動傳的那一次位置,
  不即時追蹤;v1 是最近站配對的啟發式建議,不是完整轉乘引擎。
- 位置訊息同時會觸發原有的「附近全家友善食光庫存」,有庫存才附卡,
  沒庫存不再另外回一則訊息。

## 查客運功能

使用者在 LINE 問「客運 1815」(路線編號)或「客運 台北到桃園」(起訖),
bot 查公路/國道客運的業者、起訖站、今天接下來的班次回覆;路線查詢
若有即時資料,另附起站的預估到站。實作在
`src/lib/services/intercity.ts`,資料來源是 TDX v2 Bus InterCity
端點(官方路徑大小寫是 InterCity)。同一組 TDX 金鑰,沒多餘設定。

- 靜態資料(路線/班表/行經站牌)一律走 `intercity-repo.ts`
  (目前是程序內快取包 TDX 同步;之後改成讀 DB 只動該檔案),
  service 不直接打 TDX 靜態端點。ETA 即時資料例外,service 自帶
  30 秒短快取。
- TDX 免費額度 rate limit 很緊:靜態資料快取 30 分鐘~6 小時,
  起訖查詢是抓全量路線清單在本地過濾,不逐路線打 API。
- TDX 回錯誤或空資料時一律回友善訊息(附範例問法),不會丟錯誤
  給使用者;部分資料失敗(例如只有班表端點掛了)仍回路線基本資料。

## 查捷運功能

使用者在 LINE 問「捷運 台北車站到西門」(起訖)或「捷運 台北車站」
(車站班次),bot 查六個捷運/輕軌系統(北捷 TRTC、高捷 KRTC、桃捷
TYMC、中捷 TMRT、淡海輕軌 NTDLRT、高雄輕軌 KLRT)的票價、車程與
接下來的班次回覆。實作在 `src/lib/services/metro.ts`,靜態資料
(車站/站序/站間時間/首末班)集中走 `metro-repo.ts`(目前是程序內
快取 24 小時包 TDX 同步;之後改讀 DB 只動該檔案)。同一組 TDX
金鑰,沒多餘設定;意圖一定要以「捷運/輕軌」開頭才成立,避免搶走
「公車 捷運劍潭站」這類公車站牌名。

- 票價端點是 `ODFare/{系統}`(沒有 S2SFare),每筆自帶 TravelTime
  (分鐘);全票取 TicketType 1 + FareClass 1。ODFare 全量很大,
  一律帶起訖站碼用 $filter 查,結果快取 24 小時。ODFare 缺車程時
  才用 S2STravelTime 逐站區間秒數沿站序加總備援。
- LiveBoard 的 EstimateTime 單位是「分鐘」(公車是秒)。只有
  TRTC/KRTC/TYMC/KLRT 有這支 API(TMRT/NTDLRT 回 400),且北捷
  看板只列即將進站的車——查無筆數是常態,一律退回
  FirstLastTimetable 首末班車,不讓使用者撲空。LiveBoard 是即時
  資料,比照公車 ETA 在 service 自帶 30 秒短快取,不進 repo。
- 同名站跨系統(例:紅樹林北捷/淡海輕軌都有)以北捷優先;起訖
  查詢若兩站有共同系統則優先用共同系統,真的不同系統才回
  「分段查」訊息。

## 查 YouBike 功能

使用者在 LINE 問「YouBike」(找附近的站,需先傳過一次位置)或
「YouBike 西門站」(站名關鍵字),bot 查全台 YouBike 的即時可借/
可還車數回覆。實作在 `src/lib/services/bike.ts`,靜態站點清單
集中走 `bike-repo.ts`(目前是程序內快取 24 小時包 TDX 同步;
之後改讀 DB 只動該檔案)。同一組 TDX 金鑰,沒多餘設定。

- 端點是 `/v2/Bike/Station/City/{City}` 與
  `/v2/Bike/Availability/City/{City}`(中間有 City 段)。Bike 有
  資料的城市共 15 個(金門只有自行車道、沒有租借站)。Availability
  沒有站名,只有 StationUID,要跟站點清單 join;站名帶
  「YouBike2.0_」前綴,顯示前剝掉。
- Availability 是即時資料,不進 repo,service 自帶 30 秒短快取。
  ServiceStatus:0=停止營運、1=正常、2=暫停(暫停的站車數可能是
  null,回覆只標「暫停營運」不顯示車數);電輔車台數在
  AvailableRentBikesDetail.ElectricBikes,有才附註。
- 附近查詢:用 user-locations 存過的位置,取中心座標最近的 2 個
  城市合併排序(台北/新北交界才不會只查一邊撲空),回最近 5 站
  含距離;沒存過位置 → 回引導訊息請他先傳位置(比照問路)。
- 路由順序:YouBike 區塊刻意排在捷運之前——站名常含「捷運」
  二字,只看關鍵字的捷運攔截會把站名查詢吞掉。

## 查停車場功能

使用者在 LINE 問「停車」(找附近,需先傳過一次位置)或「西門町停車」
(地名關鍵字),bot 查全台路外停車場的即時剩餘車位與收費回覆。
實作在 `src/lib/services/parking.ts`,靜態停車場清單集中走
`parking-repo.ts`(目前是程序內快取 24 小時包 TDX 同步;之後改讀
DB 只動該檔案)。同一組 TDX 金鑰,沒多餘設定。

- 端點:基本資料 `/v2/Parking/OffStreet/CarPark/City/{City}`,
  即時餘位 `/v2/Parking/OffStreet/ParkingAvailability/City/{City}`
  (不是 CarParkAvailability,那支不存在)。欄位形狀照交通部
  「停車資料標準」V1.1 查證(2026-12-19;本機無 TDX 憑證,
  比照 YouBike 是規格查證、非實打)。
- CarPark 本身沒有 TotalSpaces:總車位在即時端點的 TotalSpaces,
  兩邊用 CarParkID join(CarParkID 只在同縣市內唯一,不可跨城市
  join)。OData $top 預設只有 30 筆,loader 一律 $top/$skip 分頁
  抓全量。Availability 是即時資料,不進 repo,service 自帶
  45 秒短快取。
- AvailableSpaces 為 -1 或缺值 = 該場無即時資料,一律顯示
  「車位資料未提供」,不顯示負數;總欄位缺值時退回細分
  Availabilities 的小客車位(SpaceType=1)湊。收費只顯示
  FareDescription 的第一段摘要(原文常是多時段長文)。
- 地名查詢順序:先比對場名/地址,都沒對到才用 nav 的 geocode
  (Nominatim)轉座標找附近——「西門町停車」靠這條才找得到
  峨嵋立體停車場。附近查詢比照 YouBike:用存過的位置取最近
  2 個城市合併排序,回最近 5 場含距離。
- 路由順序:停車區塊排在捷運之後、台鐵之前;帶「去」的
  「去○○停車」會先被問路(nav)攔走,不進這裡,兩邊不打架。

## 查國道路況功能

使用者在 LINE 問「國道一號塞嗎」「國道 台北到桃園」「雪隧路況」
「去花蓮路況」,bot 查高速公路局的即時路況回覆(壅塞路段總覽、
起訖路段速度與預估車程)。實作在 `src/lib/services/freeway.ts`,
靜態資料(路段清單、壅塞級別定義)集中走 `freeway-repo.ts`
(目前是程序內快取 24 小時包 TDX 同步;之後改讀 DB 只動該檔案)。
同一組 TDX 金鑰,沒多餘設定。

- 端點(都在 `/v2/Road/Traffic/` 下):路段基本資料
  `Section/Freeway`、即時路況 `Live/Freeway`、壅塞級別定義
  `CongestionLevel/Freeway`、最新消息 `Live/News/Freeway`。
  欄位形狀照交通部「即時路況資料標準」v2 查證(2026-12-19;
  本機無 TDX 憑證,無金鑰實打四支皆回 401 確認路徑存在,欄位
  另以規格轉錄的 SDK 型別交叉比對,比照 YouBike/停車場是規格
  查證、非真金鑰實打)。
- Live 欄位:TravelTime(秒)/TravelSpeed(km/h),任一為 -1 =
  封閉;CongestionLevel 是字串("1"順暢…"5"極度壅塞、"0"未知、
  "-1"封閉、"-99"異常),級別文字配 CongestionLevelID 去
  CongestionLevel 定義查 LevelName,查不到退回內建對照表。
  壅塞判定:級別 >= 3,沒級別時用時速 < 40 兜底。即時路況與
  消息不進 repo,service 自帶 60 秒短快取;OData 一律分頁抓全量。
- 總覽:列封閉+壅塞路段(方向+路段名+時速+級別),全線順暢就
  明說「目前大致順暢」並附最慢 3 段;標題提到該國道的最新消息
  附最多 2 則(News 的 Description 在國道 feed 是缺的,只用標題)。
- 起訖:交流道名正規化(去「系統/交流道/端」尾綴)後,在路段
  里程座標上推路徑——方向群組的行車方向由路段鏈結關係推導
  (路段命名有里程順序與行車順序兩種,placeKm 用 orientation
  換算),預估車程 = 行經路段 TravelTime 加總;行經封閉路段
  改警告改道、不給車程。沒給國道編號時跨國道推斷(先試能接
  起起訖的那條)。
- 路由順序:國道區塊刻意排在問路(nav)之前、客運之後——
  「去花蓮路況」會被 nav 當成目的地攔走,而 freeway 意圖要求
  含路況/國道指稱、句中有「怎麼」一律不接,不會搶「去○○
  怎麼搭」;「國道客運」先被客運攔截。國道別名:中山高(1)、
  機場系統(2)、福高/福爾摩沙/二高(3)、台北聯絡道(3甲)、
  台中環線(4)、北宜高/雪山隧道/雪隧(5)、水沙連(6)、
  台南支線(8)、高雄支線(10);清單外的編號(如國道七號)
  回友善訊息。

## 查國內線航班功能

使用者在 LINE 問「航班 松山到金門」(起訖)、「航班 松山」(機場出發
看板)、「飛澎湖」(飛往該機場),bot 查今天接下來的國內線航班回覆
(航空公司、班號、表定起降時間、延誤/取消狀態)。實作在
`src/lib/services/flight.ts`,靜態資料(機場對照/航空公司名/定期
時刻表)集中走 `flight-repo.ts`(目前是程序內快取包 TDX 同步;
之後改讀 DB 只動該檔案)。同一組 TDX 金鑰,沒多餘設定;只做國內線,
起訖兩端都要在國內機場表內,桃園等國際線會回友善提示。意圖一定
要有「航班/飛機/班機/飛」才成立,純「台北到花蓮」是台鐵的句型
不會被搶;路由排在問路/台鐵之前(「航班 松山到金門」若先被台鐵
解析會誤搶)。

- 端點:出發看板 `/v2/Air/FIDS/Airport/Departure/{IATA}`、抵達
  看板 `/v2/Air/FIDS/Airport/Arrival/{IATA}`、航空公司
  `/v2/Air/Airline`、定期時刻表 `/v2/Air/GeneralSchedule/Domestic`。
  欄位形狀照 TDX 公共運輸-航空 v2 規格轉錄查證(2026-12-19;
  本機無 TDX 憑證——TDX 對不存在的路徑也回 401,不能用來確認
  路徑存在,故本項以規格轉錄 + 串接案例型別交叉比對為準,
  非真金鑰實打)。
- FIDS 班號是**純數字**(航空公司另見 AirlineID);時間是台灣
  當地時間且**不帶時區**("yyyy-MM-ddTHH:mm"),解析要補 +08:00
  (共用 tourism-repo 的 parseTdxTimeMs)。Remark 是各機場自由
  文字(準時/報到/登機/出發/已飛/延誤/取消),狀態優先照它顯示;
  松山會把 ActualDepartureTime 預填表定時間,判斷飛走了沒不看
  Actual。出發看板**沒有抵達時間**:起訖查詢的抵達時間用定期
  時刻表同班號 join 補(時刻表班號含代碼如 "B78725",join 前
  剝代碼比數字),補不到就只顯示出發時間。
- FIDS 是即時資料,不進 repo,service 自帶 60 秒短快取;貨機
  (IsCargo)一律濾掉,看板只列抵達端也在國內表的航班。看板查
  不到該航線(整條沒有資料)才退回定期時刻表:依適用期間
  (ScheduleStartDate/EndDate)+ 星期飛航(Monday…Sunday)過濾,
  回覆標明「定期時刻表」;看板有該航線但今天全飛完則明說
  飛完了,不退時刻表。
- 機場代碼以規格清單為準:台灣 17 座機場,**CYI 才是嘉義、
  CMJ 是七美,沒有 QHU**;桃園 TPE 只有國際線,列在
  OUT_OF_SCOPE_AIRPORTS 給正確提示。恆春 HCN 在規格清單內
  但目前無定期航班,查了會回沒有航班。

## 查觀光活動功能

使用者在 LINE 問「最近有什麼活動」「這週末活動」「台北有什麼活動」,
bot 查今天起 14 天內正在進行/即將開始的活動、展覽、節慶回覆
(名稱、日期區間、縣市/場地、一行說明摘要)。實作在
`src/lib/services/tourism.ts`,活動資料集中走 `tourism-repo.ts`
(目前是程序內快取包 TDX 同步;之後改讀 DB 只動該檔案)。同一組
TDX 金鑰,沒多餘設定。範圍只做活動:景點/餐廳/旅館使用者已裁決
資料太弱不做,不要順手擴張。

- 端點:全台 `/v2/Tourism/Activity`、縣市
  `/v2/Tourism/Activity/{City}`。欄位:ActivityName / StartTime /
  EndTime / Location / Address / Description / Organizer / Cycle /
  City(中文縣市名)。規格查證(2026-12-19;本機無 TDX 憑證,
  無金鑰實打兩支端點皆回 401 確認路徑存在,欄位以 TDX 觀光規格
  與實際串接案例的型別轉錄交叉比對,比照 YouBike/停車場是規格
  查證、非真金鑰實打)。
- 快取 1 小時(不是靜態 repo 的 24 小時):活動清單是半動態資料
  (會新增/下架、日期會過期),24 小時太舊;也不是即時資料,
  不必秒級快取。OData $top 預設只有 30 筆,loader 一律分頁抓全量。
- 日期窗以台北時間為準:EndTime >= 今天 00:00 且 StartTime <
  今天+15 天 00:00;TDX 時間字串沒帶時區尾綴時一律當台北時間
  解讀(伺服器是 UTC,直接 Date.parse 會差 8 小時)。排序:進行中
  優先(先結束在前)、即將開始的先開始在前,取 8 個。Description
  常是長文,顯示前截斷成一行摘要(30 字)。
- 縣市辨識:先比完整縣市名,再比去市/縣字根;新竹、嘉義這種
  市縣同名的裸稱呼預設指「市」。選單:主選單第 10 項「🎪 觀光
  活動」(非交通,不進交通子選單),回覆附主選單(withMenu)。

## 語音訊息功能

使用者傳語音訊息,bot 下載音檔送去 STT(語音轉文字)服務,轉出的
文字當成打字訊息走既有 router,回覆與打字查詢完全一致。實作在
`src/lib/services/voice.ts`,webhook 在 `src/routes/line-webhook.ts`
的 audio 分支(時間預算 100 秒,逾時或 reply 失敗照既有 push 補送)。

- STT 服務跑在使用者桌機(本地 whisper),bot 端只需兩個環境變數:
  `VOICE_STT_URL`(完整網址,含 /transcribe 路徑)、
  `VOICE_STT_SECRET`(與桌機服務約定的共用密鑰,放在
  `X-Voice-Secret` 標頭)。缺任一 → 語音停用,回「語音功能還沒
  設定好，請先用打字查詢」;其他功能不受影響。
- 呼叫規格:POST 音檔(m4a)原始 bytes,逾時 50 秒;回應 JSON
  `{"text": "..."}`。
- 錯誤文案分兩種:服務連不上(桌機關機等)回「語音服務休息中
  （桌機沒開），請先用打字查詢」;連上了但轉失敗/逾時/回空字串、
  或音檔下載失敗,回「我聽不清楚，請再說一次，或用打字給我」。

## 畫圖與做影片功能

使用者傳「畫 …」→ 桌機 ComfyUI(Animagine XL)生圖;傳「做影片 …」
→ 桌機先畫一張圖、再用 Wan2.2 圖生影片讓它動起來。兩者都是慢工
(圖約 1~2 分鐘;影片全尺寸在 GPU 與本地腦 Strata 共用時實測
非常慢,可能 30 分鐘以上,GPU 空著時約 3 分鐘),所以先 reply
「生成中/接單了」,完成後由背景工作 push 成品(圖片/影片訊息,
originalContentUrl 指向桌機服務的公開檔案網址)。實作在
`src/lib/services/draw.ts`、`video.ts`,共用底層 `gen.ts`,
router 順序在一般功能區、音樂欣賞之前(「做影片」不能被音樂的
「影片」關鍵字搶走;純「影片」仍歸音樂 MV)。

- 生成服務跑在使用者桌機(`C:\Tools\line-gen\server.py`,schtasks
  `LineGen` 常駐 + `LineGenWatchdog` 每 5 分鐘健檢),經 Tailscale
  Funnel 443 的 `/gen` 路徑對外(Funnel 只剩路徑可用,三個埠都佔滿)。
  bot 端只需兩個環境變數:`GEN_API_URL`(基底網址,含 /gen 路徑)、
  `GEN_SECRET`(與桌機服務約定的共用密鑰,放在 `X-Gen-Secret`
  標頭;值只存桌機 `C:\Tools\line-gen\secret.txt` 與 Render 環境
  變數)。缺任一 → 兩功能停用並明說還沒設定好;其他功能不受影響。
- 呼叫規格:POST `{GEN_API_URL}/jobs` JSON
  `{"kind": "image"|"video", "text": "中文題材"}` → `{"job_id"}`;
  GET `{GEN_API_URL}/jobs/{id}` 查狀態;成品在
  `{GEN_API_URL}/files/{檔名}`(檔名為 uuid,免密鑰,LINE 伺服器
  直接抓)。中文題材由桌機服務用本地腦 Strata 翻成英文 prompt。
- 前置條件:桌機 ComfyUI 要開著(8188);沒開時 job 會以
  `comfy_down` 失敗,bot 回「服務休息中」。
- 錯誤文案:服務連不上(桌機關機/Funnel 502)→「…服務休息中
  （桌機沒開…）」;生成失敗/逾時 →「…失敗了,換個題材再試」。

## 本地腦功能

固定功能都比對不到的訊息,bot 送去「腦代理」服務自由回答,不再只會
回選單提示。實作在 `src/lib/services/brain.ts`,接在 router 的
fallback:固定功能的優先順序完全不變,腦只接比對不到的訊息。

- 腦代理跑在使用者桌機(本地 LLM),bot 端只需兩個環境變數:
  `BRAIN_URL`(完整網址,含 /chat)、`BRAIN_SECRET`(與桌機服務
  約定的共用密鑰,放在 `X-Brain-Secret` 標頭)。缺任一 → 腦停用,
  fallback 維持原本的選單提示;其他功能不受影響。
- 呼叫規格:POST JSON `{"text": "...", "history": [...]}`,
  逾時 50 秒;回應 JSON `{"text": "..."}`。
- 對話上下文:per-user in-memory 保留最近 6 輪(只有走腦的訊息
  才進上下文,固定功能訊息不混入),閒置 30 分鐘自動忘記;
  程序重啟就遺失,之後要跨重啟保留再搬 DB。
- 錯誤文案:服務連不上(桌機關機等)回「我的腦袋休息中（桌機
  沒開），固定功能還是能用：查火車、查股票、查行程都可以」;
  逾時/失敗/回空字串 → 回原本的 fallback 選單提示,不讓使用者卡住。

## 生活工具（匯率／加密貨幣／發票台彩／天氣／地震／空氣品質）

主選單「🧰 生活工具」子選單收納,實作在 `src/lib/services/` 的
`fx.ts`／`crypto.ts`／`lottery.ts`／`cwa.ts`／`aqi.ts`,router 里排在
一般功能區、腦 fallback 之前。

- 匯率:exchangerate-api 免費端點 `open.er-api.com/v6/latest/TWD`
  (免金鑰,每日更新,市場中間價非銀行牌告;台銀牌告 CSV 有 bot
  驗證牆,伺服器打不進去)。快取 1 小時。
- 加密貨幣:CoinGecko 免費端點(免金鑰,有速率限制),快取 60 秒。
- 發票:財政部官方 RSS `invoice.etax.nat.gov.tw/invoice.xml`
  (免金鑰),快取 6 小時;支援完整號碼與末三碼對獎。
- 台彩:官方 API `api.taiwanlottery.com/TLCAPIWeB/Lottery/{Game}Result`
  (威力彩 SuperLotto638Result／大樂透 Lotto649Result／今彩539
  Daily539Result,參數 `?period=&month=YYYY-MM&pageNum=1&pageSize=10`)。
  端點與欄位形狀查證自開源專案 adsandcode/taiwan-lottery 的
  fixtures(2026-10 錄下的官方回應)。**注意:該 API 對部分國外/
  機房 IP 回 403**,若 Render 出口被擋,回覆會明說「官網暫時擋住」;
  屆時改走桌機(台灣 IP)代理抓取。快取 30 分鐘。
- 天氣/地震:中央氣象署開放資料,需 `CWA_API_KEY`
  (opendata.cwa.gov.tw 免費註冊)。資料集 F-C0032-001 預報、
  W-C0033-001 警特報、E-A0015-001 顯著有感地震。缺金鑰時「天氣」
  泛問放行給潛水海況(舊行為),「地震」回未設定提示。
- 地震/警特報主動推播:`index.ts` 啟動 `startCwaWatcher()`,每 5
  分鐘巡邏,有新的顯著有感地震報告或臺北市新警特報 → push 給
  `OWNER_LINE_USER_ID`。首次啟動只記住現況不推播。需同時有
  `CWA_API_KEY` 與 `OWNER_LINE_USER_ID` 才啟用。
- 空氣品質:環境部 `data.moenv.gov.tw/api/v2/aqx_p_432`,需
  `MOENV_API_KEY`(免費註冊)。快取 30 分鐘。

## AI 小鎮功能（網站 little-town 頁「AI 居民」模式代理）

小鎮引擎跑在使用者桌機（`C:\Tools\ai-town`，schtasks AiTown 常駐），
經 Tailscale Funnel 對外，端點需共用密鑰（header `X-Town-Secret`）。
本服務只做代理（`src/lib/services/town.ts`＋`src/routes/town.ts`），
密鑰只留在 Render env，網站前端打 `/api/town/*`、永遠拿不到密鑰。

- `GET /api/town/state`：轉打桌機 `GET {TOWN_API_URL}/state`，
  回 `{ enabled, state }`；未設定回 `enabled:false`，上游失敗回
  `state:null`（前端顯示「暫時無法取得」），不影響其他功能。
- `POST /api/town/announce`：轉打桌機 `POST {TOWN_API_URL}/announce`
  （body `{"text": "..."}`，上限 200 字），公告進桌機 durable queue，
  居民下一個 tick（4 分鐘）會看到並反應。
- 環境變數：`TOWN_API_URL`（基底網址，含 `/town` 路徑）、
  `TOWN_SECRET`（與桌機 `C:\Tools\ai-town\secret.txt` 約定的共用密鑰）。
  兩個都填了才啟用，缺任一自動停用。Render Dashboard → Environment
  手動新增（render.yaml 已宣告 `sync: false`）。

## 垃圾車種子資料中繼（網站 /api/garbage 新城市資料來源）

台南/台中/高雄/宜蘭的政府 API 擋 Cloudflare 國外 IP，網站後端
抓不到，改由使用者桌機（台灣 IP）抓取正規化後寫進本服務，網站
再公開讀取（`src/routes/garbage-seed.ts`＋
`src/lib/services/garbage-seed.ts`，存 Neon 表 garbage_seed_points /
garbage_seed_live，各一列 JSON 整批覆蓋）。

- `POST /api/garbage-seed/points`：body `{points:[...]}`（元素
  `{c,d,v,n,la,lo,r,t,t2,g,rc,fs}`，上限 60000 筆），整批覆蓋。
- `POST /api/garbage-seed/live`：body `{trucks:[...]}`（元素
  `{line,city,la,lo,time}`），整批覆蓋。
- `GET /api/garbage-seed.json`：公開讀取，回
  `{points, pointsAt, trucks, liveAt}`（時間戳為 epoch ms）。
- 寫入驗證：header `x-seed-key` 須等於 env `GARBAGE_SEED_SECRET`，
  未設定時寫入回 503、密鑰不符回 401。密鑰值只存 GitHub repo
  secret 與桌機同步程式手邊（本機備份
  `~/workspace/garbage-all-20261224/seed-secret.txt`，不進 repo），
  經 `.github/workflows/sync-render-env.yml` 同步進 Render env。

## 部署注意事項

- Render 免費版 15 分鐘沒流量會睡著,冷啟動約 50 秒;目前靠
  `.github/workflows/render-keepalive.yml` 每 14 分鐘 ping 一次撐著。
  遷移到不會睡的部署(Railway 等)後,該 workflow 就可以退役,
  但遷移本身是部署設定變更,不包含在程式碼優化裡,需另外確認。
- LINE Developers Console 的 webhook endpoint 必須是正式網址且 active,
  發布後若還指著開發用網域,機器人會靜悄悄沒反應(程式碼本身看不出來,
  要到 Console 對一次)。
