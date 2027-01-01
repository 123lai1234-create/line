// party-firms-data.ts — 逃脫吧「工作室」資料（v60）。
//
// 來源：escape.bar 工作室頁（escape.bar/firm/<id>），2027-01-01
// 抓取解析（~/workspace/party-system/escape-firms/firms2.json）：
// 59 家工作室的介紹、場館（地址／電話）、335 筆主題評分、
// 謝幕主題名單。評分對名用「主題名|工作室名」自然鍵；工作室
// 本體以工作室名對目錄的 studio 欄位。產生器：
// escape-firms/gen_firms_data.py，不要手改本檔。

export const PARTY_FIRM_META = {
  source: "逃脫吧",
  fetchedAt: "2027-01-01",
} as const;

export interface PartyFirmBranch {
  name: string;
  address: string;
  phone: string;
}

export interface PartyFirm {
  name: string;
  intro: string;
  branches: PartyFirmBranch[];
  retired: string[];
}

export interface PartyFirmRatingMark {
  name: string;
  studio: string;
  rating: number | null;
  reviews: number;
  retired: boolean;
}

export const PARTY_FIRMS: PartyFirm[] = [
 {
  "name": "玩有引力創意工作室",
  "intro": "",
  "branches": [
   {
    "name": "玩有引力創意工作室",
    "address": "台中市北區永興街370號B1-5",
    "phone": ""
   }
  ],
  "retired": []
 },
 {
  "name": "玩立方",
  "intro": "● 我們致力於扮演『問題製造者』的角色，讓大家成為『問題解決者』。● 透過設計與舉辦的活動，在大朋友小朋友心中播下追尋與探究的能力種子。\n實境解謎遊戲\n台北市\n新手入門\n親子同遊\n輕鬆歡樂\n木柵動物園\n2\n-\n5\n3.4 (56)\n想玩\n評價\n新手入門\n輕鬆歡樂\n團隊合作\n大稻埕\n2\n-\n5\n3.2 (43)\n想玩\n評價\n新北市\n新手入門\n偵探推理\n場景逼真\n淡水港灣風雲\n2\n-\n5\n3.3 (6)\n想玩\n評價\n台南市\n新手入門\n輕鬆歡樂\n玩法特別\n台南安平\n2\n-\n5\n3.3 (8)\n想玩\n評價",
  "branches": [],
  "retired": []
 },
 {
  "name": "勃根地桌遊休閒館",
  "intro": "",
  "branches": [
   {
    "name": "勃根地桌遊休閒館-大忠店",
    "address": "台中市西區大忠街21號",
    "phone": "04-2475-0125"
   }
  ],
  "retired": []
 },
 {
  "name": "玩出計劃創意工作室",
  "intro": "",
  "branches": [
   {
    "name": "玩出計劃忠貞本館",
    "address": "高雄市左營區忠貞街54號",
    "phone": "07-556-1140"
   },
   {
    "name": "玩出計劃自由二館",
    "address": "",
    "phone": ""
   }
  ],
  "retired": [
   "費茲的玩具工廠"
  ]
 },
 {
  "name": "BGLOCK推理解謎館",
  "intro": "",
  "branches": [
   {
    "name": "BGLOCK推理解謎館東光園創始店",
    "address": "台中市東區東光園路602號",
    "phone": "04-2213-3896"
   },
   {
    "name": "BGLOCK推理解謎館綠川店",
    "address": "台中市中區綠川西街59巷2號B1",
    "phone": ""
   },
   {
    "name": "BGLOCK推理解謎館民族店",
    "address": "台中市中區民族路92號B1",
    "phone": ""
   }
  ],
  "retired": []
 },
 {
  "name": "1798真人實境遊戲",
  "intro": "1798諧音可轉譯出一起走吧的字音，我們非常著迷和伙伴面對謎題，解謎後的成就感及過程， 誠摯的希望這樣的遊戲體驗能夠和您分享，期待您也能和夥伴好友們，成功一起走到密室的最後。",
  "branches": [
   {
    "name": "1798真人實境遊戲",
    "address": "高雄市鹽埕區河西路103號B1F",
    "phone": "07-532-1798"
   }
  ],
  "retired": []
 },
 {
  "name": "Popworld 蹦世界",
  "intro": "蹦世界致力於打造一個更有趣的世界，以人為核心，設計方便、簡單、改善人們生活的服務。\n期待的目標是全世界到處都有蹦世界在服務每一個人。\n想達到的願景是因為蹦世界而讓這世界更有趣。\n蹦世界的服務從人出發，為了改善或解決人們所遇到的問題，再開發出所需的服務。\n蹦世界的使命，不做軟體代工、不做硬體代工，不做單純依照規格達到要求的工作。更注重的是創意，為人所設想的服務。\n蹦世界名稱的由來。希望讓每個人可以用雙腳快樂的踏在世界的每一個角落，另一個含義則是不管在世界的哪一個角落，我的手機螢幕總能蹦出令人驚艷的內容，豐富人生的旅程。\n實境解謎遊戲\n台北市\n新手入門\n輕鬆歡樂\n親子同遊\n孫運璿紀念館——經濟歡樂送\n1\n-\n1\n4.2 (13)\n想玩\n評價\n中度玩家\n玩法特別\n互動操作\n圓山月夜-羊群的失控\n2\n-\n4\n4.6 (297)\n想玩\n評價\n新手入門\n輕鬆歡樂\n場景逼真\n巡行者\n2\n-\n6\n4.2 (14)\n想玩\n評價\n中度玩家\n劇情厲害\n團隊合作\n精靈樂園：看不見的世界\n2\n-\n6\n4.6 (20)\n想玩\n評價\n新北市\n新手入門\n謎題邏輯\n團隊合作\n再會滬尾-致那天之後的你\n2\n-\n8\n4.1 (37)\n想玩\n評價\n新手入門\n互動操作\n劇情厲害\n再會滬尾-重返古戰場\n2\n-\n8\n3.4 (5)\n想玩\n評價\n基隆市\n新手入門\n團隊合作\n玩法特別\n聖薩爾傳說\n10\n-\n16\n4.3 (4)\n想玩\n評價\n新竹市\n新手入門\n親子同遊\n輕鬆歡樂\n妖妝幽翼-新竹公園妖怪懸疑事件\n1\n-\n4\n4.1 (45)\n想玩\n評價\n新竹縣\n新手入門\n親子同遊\n輕鬆歡樂\n北埔老街-相片的回憶-\n1\n-\n1\n4.1 (12)\n想玩\n評價\n新手入門\n輕鬆歡樂\n團隊合作\n湖口老街-重返夢想街-\n1\n-\n1\n4.3 (12)\n想玩\n評價\n台中市\n新手入門\n輕鬆歡樂\n謎題邏輯\n時空之石\n2\n-\n6\n5.0 (2)\n想玩\n評價\n全台灣\n中度玩家\n謎題邏輯\n劇情厲害\n一個人的捉迷藏\n1\n-\n1\n4.3 (24)\n想玩\n評價\n中度玩家\n偵探推理\n謎題邏輯\n罪證紀念簿\n2\n-\n6\n4.0 (18)\n想玩\n評價",
  "branches": [],
  "retired": [
   "微光夜宴",
   "馬偕大戰牙仙子！",
   "馬偕大戰牙仙子 暗黑版",
   "再會滬尾-重返古戰場",
   "紅珊發表會",
   "秘術88號"
  ]
 },
 {
  "name": "你我他密室逃脫",
  "intro": "",
  "branches": [
   {
    "name": "你我他密室逃脫－麗寶OUTLET店",
    "address": "台中市后里區福容路200號2樓A區2108",
    "phone": ""
   },
   {
    "name": "你我他密室逃脫－高雄夢時代店",
    "address": "高雄市前鎮區中華五路789號2F",
    "phone": ""
   }
  ],
  "retired": [
   "審判",
   "噬心者-恐懼",
   "夜盜",
   "噬心者-折翼",
   "噬心者-禁錮",
   "潛逃"
  ]
 },
 {
  "name": "居加謎解",
  "intro": "哈囉，大家好！我們是「居加謎解」，希望可以透過舉辦各式各樣好玩的遊戲，讓這個社會更有趣，讓你的生活更美好！\n我們深深相信只要城市中充斥著各式各樣好玩的內容，這個城市就會越有活力、創造力、想像力，進而引發更多人願意思考，而思考和這些軟實力將會帶領城市往更好的方向前進，讓我們的生活可以越來越美好。\n實境解謎遊戲\n台北市\n新手入門\n輕鬆歡樂\n親子同遊\n蛋黃哥懶得去旅行\n1\n-\n4\n4.6 (165)\n想玩\n評價\n新手入門\n輕鬆歡樂\n親子同遊\n大耳狗布丁狗的神秘食譜\n1\n-\n3\n4.8 (83)\n想玩\n評價\n新手入門\n輕鬆歡樂\n謎題邏輯\n黃阿瑪的皮克雀兒大冒險\n1\n-\n3\n4.6 (52)\n想玩\n評價",
  "branches": [],
  "retired": [
   "咕咕呱呱大冒險",
   "HELLO KITTY 幾米解謎"
  ]
 },
 {
  "name": "和雲行動服務iRent",
  "intro": "",
  "branches": [],
  "retired": []
 },
 {
  "name": "塊陶阿工作室",
  "intro": "位於桃園中壢的密室逃脫，專做恐怖劇本主題。高度還原驚悚場景，搭配令人毛骨悚然的背景音效，把氣氛上升到恐怖最高點！再加上配合劇情出沒的&#8230;.，「快逃阿！」撕破喉嚨的尖叫是你最好的紓壓方式！\n【塊陶阿台北晴光店】\n台北市中山區新生北路三段82巷37號地下一樓\n0909-510-968\n新手入門\n恐怖驚悚\n緊張刺激\n見鬼十法\n4\n-\n8\n4.7 (606)\n想玩\n評價\n新手入門\n恐怖驚悚\n緊張刺激\n醫怨\n4\n-\n8\n4.9 (511)\n想玩\n評價\n新手入門\n恐怖驚悚\n緊張刺激\n詐屍\n3\n-\n8\n4.6 (220)\n想玩\n評價\n【塊陶阿桃園中壢店】\n桃園市中壢區環中東路二段516號6樓\n0968-867-368\n新手入門\n恐怖驚悚\n緊張刺激\n荒村小學\n4\n-\n9\n4.8 (1649)\n想玩\n評價",
  "branches": [
   {
    "name": "塊陶阿台北晴光店",
    "address": "台北市中山區新生北路三段82巷37號地下一樓",
    "phone": ""
   },
   {
    "name": "塊陶阿桃園中壢店",
    "address": "桃園市中壢區環中東路二段516號6樓",
    "phone": ""
   }
  ],
  "retired": []
 },
 {
  "name": "國立自然科學博物館",
  "intro": "",
  "branches": [],
  "retired": []
 },
 {
  "name": "不想工作室",
  "intro": "",
  "branches": [
   {
    "name": "不想工作室",
    "address": "台北市中正區延平南路21號4樓",
    "phone": "02-2312-0119"
   }
  ],
  "retired": []
 },
 {
  "name": "月蝕謎願密室逃脫",
  "intro": "",
  "branches": [
   {
    "name": "室在哈邏",
    "address": "100台北市中正區漢口街一段19號B1",
    "phone": ""
   }
  ],
  "retired": [
   "鬼降"
  ]
 },
 {
  "name": "克拉珊",
  "intro": "在還沒實體密室的時代就熱愛解謎的老玩家，同時也是一位自由謎題創作者。\n曾替工作室或非營利活動編寫圖文謎題及推理題，也主辦過同好的大型解謎。\n因為很愛喝咖啡，寫謎題的時候總會喝上好幾杯，所以常用咖啡杯作為形象。\n對謎題設計極為要求，期許自己每一個作品都能符合以下標準：\n一。一。　。一。。　。一　。。。　。。。　。一　一一\n謎題答案漂亮乾淨，與故事和題目融合，絕非無意義的亂碼\n所有主線解題關鍵都會讓玩家知道，破關無須依靠背景知識\n使用線索解題後，僅有一種合理解，除非有彩蛋或伏筆設計\n如有餘力，彩蛋題連題目都可隱藏，能出現在想不到的地方\n。一一。　。。一　一一。。　一一。。　。一。。　。\n實境解謎遊戲\n台北市\n中度玩家\n劇情厲害\n輕鬆歡樂\n童話之約\n1\n-\n3\n4.6 (26)\n想玩\n評價",
  "branches": [],
  "retired": []
 },
 {
  "name": "開溜製造所",
  "intro": "",
  "branches": [
   {
    "name": "開溜製造所士林館",
    "address": "台北市士林區中山北路五段685號B1",
    "phone": ""
   },
   {
    "name": "開溜製造所福林館",
    "address": "台北市士林區福林路203號B1左側",
    "phone": ""
   }
  ],
  "retired": [
   "寂屋遷出",
   "寂屋遷出：邪惡嬸嬸降臨"
  ]
 },
 {
  "name": "爆謎花密室逃脫工作室",
  "intro": "",
  "branches": [
   {
    "name": "爆謎花密室逃脫工作室",
    "address": "台中市北區梅亭東街20號B1",
    "phone": ""
   }
  ],
  "retired": []
 },
 {
  "name": "癮密In-me密室逃脫工作室",
  "intro": "沈浸式體驗，逼真場景還原，讓你玩得過癮、還會上癮的密室逃脫工作室。\n【癮密In-me密室逃脫工作室】\n高雄市鼓山區中華一路306號\n07-5532588\n新手入門\n偵探推理\n場景逼真\n遺怨\n4\n-\n6\n4.9 (963)\n想玩\n評價\n新手入門\n場景逼真\n劇情厲害\n葛葉傳\n2\n-\n5\n4.9 (1564)\n想玩\n評價\n新手入門\n場景逼真\n恐怖驚悚\n法刺\n2\n-\n4\n4.9 (820)\n想玩\n評價\n中度玩家\n緊張刺激\n謎題邏輯\n緬詐\n3\n-\n4\n4.9 (266)\n想玩\n評價",
  "branches": [
   {
    "name": "癮密In-me密室逃脫工作室",
    "address": "高雄市鼓山區中華一路306號",
    "phone": ""
   }
  ],
  "retired": []
 },
 {
  "name": "Team Unlock Plus",
  "intro": "",
  "branches": [],
  "retired": []
 },
 {
  "name": "覓徑娛樂工作室",
  "intro": "",
  "branches": [
   {
    "name": "覓徑娛樂工作室",
    "address": "台北市中正區重慶南路1段141號2樓",
    "phone": ""
   }
  ],
  "retired": []
 },
 {
  "name": "Mr.Myth謎先生密室逃脫",
  "intro": "",
  "branches": [
   {
    "name": "Mr.Myth謎先生密室逃脫",
    "address": "台中市西區市府路39號10樓",
    "phone": ""
   }
  ],
  "retired": []
 },
 {
  "name": "笨蛋工作室密室逃脫",
  "intro": "",
  "branches": [
   {
    "name": "聰明工作室－昨日病房",
    "address": "",
    "phone": ""
   },
   {
    "name": "笨蛋工作室－南京旗艦館",
    "address": "台北市松山區南京東路五段399號九樓",
    "phone": "02-8787-4387"
   },
   {
    "name": "笨蛋工作室－寶清新館",
    "address": "台北市松山區寶清街29號7樓",
    "phone": "02-8787-4387"
   },
   {
    "name": "笨蛋工作室－安和館",
    "address": "台北市大安區安和路一段112巷27號B1",
    "phone": "02-8787-4387"
   },
   {
    "name": "笨蛋工作室－美村旗艦館",
    "address": "台中市西區美村路一段36號B1",
    "phone": ""
   },
   {
    "name": "笨蛋工作室－台中館",
    "address": "台中市西區台灣大道二段186號12樓-3",
    "phone": "04-2321-1671"
   },
   {
    "name": "神不在場實境遊戲－台南創始館",
    "address": "台南市永康區中華路1-2號3樓",
    "phone": "06-312-0792"
   }
  ],
  "retired": [
   "諜戰1941",
   "鬼新娘",
   "醉後任務",
   "攝影屍",
   "奪命鎖鏈1",
   "笨蛋特務",
   "馬雅魔方",
   "瘋狂追殺",
   "偵訊現場",
   "謀殺之謎－郵輪血案",
   "制裁者",
   "荒宅探險",
   "浮世百願\b－賓客",
   "浮世百願\b－家丁",
   "屍洛德世界",
   "重返屍洛德",
   "Battle! 笨蛋俱樂部",
   "革樓",
   "新・荒宅探險"
  ]
 },
 {
  "name": "QhAt帽子烤密室工廠",
  "intro": "",
  "branches": [
   {
    "name": "QhAt帽子烤密室工廠和平館",
    "address": "台北市大安區和平東路一段238號7樓",
    "phone": "0988647760"
   },
   {
    "name": "神不在場實境遊戲－台南創始館",
    "address": "台南市永康區中華路1-2號3樓",
    "phone": "06-312-0792"
   }
  ],
  "retired": [
   "翻箱盜櫃 2.0",
   "巴慧的秘密工作室",
   "人魚之森",
   "逃出電影院",
   "駭客遊戲",
   "拉麵の奧義",
   "刑務所脫出",
   "翻箱盜櫃-上鎖的靈感",
   "翻箱盜櫃",
   "逃吧！沉睡的RG7b",
   "逃出教室"
  ]
 },
 {
  "name": "覔見實境遊戲",
  "intro": "",
  "branches": [
   {
    "name": "覔見實境遊戲",
    "address": "台北市萬華區長沙街二段50號，萊爾富超商店外 (集合地點)",
    "phone": ""
   },
   {
    "name": "覔見實境遊戲－總督館",
    "address": "台北市萬華區長沙街二段96號3樓之1",
    "phone": ""
   }
  ],
  "retired": [
   "秦關"
  ]
 },
 {
  "name": "LOST Taiwan 迷の密失",
  "intro": "LOST，將一系列真人密室逃脫遊戲呈現眼前，玩家會被鎖在密室房間裡，必須使用房間的元素尋找線索來解決謎題，在指定時間之內逃出密室。密室內多種機關給玩家帶來無限樂趣及體驗，激發玩家們的“智慧”，“溝通”，“合作”和“觀察”的能力。LOST 總部設於香港，有7個不同的歷史故事主題密室，並已在澳洲，加拿大，新加坡，台灣，越南和武漢開了加盟店。\n玩家可以在遊戲過程中發現不同的提示和工具，還有高科技技術所產生的特殊效果包括電子設備，傳感器，激光和紅外線燈等等。\n【LOST Taiwan 迷の密失－西門館】\n台北市萬華區成都路4號6樓\n02-2314-2383\n新手入門\n謎題邏輯\n機關重重\n伽斯底里奧內\n2\n-\n6\n3.6 (293)\n想玩\n評價\n新手入門\n機關重重\n團隊合作\n出埃及記\n2\n-\n6\n3.9 (257)\n想玩\n評價\n新手入門\n謎題邏輯\n機關重重\n唐七樓\n2\n-\n6\n3.7 (254)\n想玩\n評價\n新手入門\n團隊合作\n謎題邏輯\n阿爾卡特拉斯\n3\n-\n6\n3.7 (185)\n想玩\n評價\n新手入門\n輕鬆歡樂\n親子同遊\n咕嚕火山歷險\n2\n-\n6\n4.6 (26)\n想玩\n評價\n【LOST Taiwan 迷の密失－忠孝館】\n台北市大安區忠孝東路4段169號5樓\n02-2779-1138\n新手入門\n場景逼真\n謎題邏輯\n秦墓冥宮\n2\n-\n6\n3.6 (193)\n想玩\n評價\n新手入門\n場景逼真\n謎題邏輯\n九龍寨城\n2\n-\n6\n3.7 (175)\n想玩\n評價\n中度玩家\n謎題邏輯\n偵探推理\n掠奪\n2\n-\n6\n3.7 (221)\n想玩\n評價\n中度玩家\n謎題邏輯\n機關重重\n所羅門之鑰\n2\n-\n6\n3.5 (206)\n想玩\n評價\n中度玩家\n謎題邏輯\n團隊合作\n星靈\n2\n-\n6\n3.5 (232)\n想玩\n評價\n【LOST Taiwan 迷の密失－站前館】\n台北市中正區許昌街30號7樓\n02-2371-0826\n新手入門\n謎題邏輯\n機關重重\n軍情六處 MI6\n2\n-\n6\n3.7 (133)\n想玩\n評價\n新手入門\n輕鬆歡樂\n互動操作\n復活節島\n2\n-\n6\n3.9 (156)\n想玩\n評價\n新手入門\n偵探推理\n謎題邏輯\n福爾摩斯·皇室的寶物\n2\n-\n6\n3.8 (153)\n想玩\n評價\n新手入門\n謎題邏輯\n場景逼真\n巴貝時空工作室\n2\n-\n6\n3.8 (153)\n想玩\n評價\n新手入門\n輕鬆歡樂\n謎題邏輯\n羽蛇神的神諭\n2\n-\n6\n4.4 (46)\n想玩\n評價\n【LOST Taiwan 迷の密失－西門2店】\n台北市萬華區成都路4號12樓\n02-2314-2383\n新手入門\n場景逼真\n謎題邏輯\n不日上映\n2\n-\n6\n4.2 (114)\n想玩\n評價\n新手入門\n輕鬆歡樂\n場景逼真\n異世界列車\n2\n-\n6\n4.2 (102)\n想玩\n評價\n新手入門\n場景逼真\n機關重重\n高棉帝國\n2\n-\n6\n3.9 (110",
  "branches": [
   {
    "name": "LOST Taiwan 迷の密失－西門館",
    "address": "台北市萬華區成都路4號6樓",
    "phone": "02-2314-2383"
   },
   {
    "name": "LOST Taiwan 迷の密失－忠孝館",
    "address": "台北市大安區忠孝東路4段169號5樓",
    "phone": "02-2779-1138"
   },
   {
    "name": "LOST Taiwan 迷の密失－站前館",
    "address": "台北市中正區許昌街30號7樓",
    "phone": "02-2371-0826"
   },
   {
    "name": "LOST Taiwan 迷の密失－西門2店",
    "address": "台北市萬華區成都路4號12樓",
    "phone": "02-2314-2383"
   }
  ],
  "retired": [
   "追蹤者",
   "太陽神計畫",
   "Dead Island 2",
   "奪魂鋸Ｘ",
   "飢餓遊戲：鳴鳥與游蛇之歌",
   "逃離監獄島",
   "猛鬼大廈",
   "勇闖忍者寺院",
   "冰殿奪寶之戰",
   "咕嚕火山歷險"
  ]
 },
 {
  "name": "頭癮創意遊戲",
  "intro": "密室逃脫遊戲為近幾年新興的實境團體益智遊戲，將您曾經在電腦上玩過的遊戲場景搬至現實生活當中，由您與好隊友們一起參加遊玩。\n遊戲過程將帶給您許多藉由分工合作、有效溝通、邏輯聯想而得到的成就感和體驗樂趣，和朋友與家人一起在五花八 門的遊戲場景當中過關斬將，在時間內一一解開每道謎題。將大家的智囊集結於一， 加上與大家同心協力，就會是成功逃脫的關鍵哦！\n【頭癮創意遊戲】是密室逃脫界的新星，開立不到半年時間，卻在許多玩家的口中得 到頗高的好評。我們由幾位喜愛密室逃脫的友人集結，期望能帶給密室遊戲玩家更多 的選擇，也期望因此可以為密室逃脫/實境遊戲獻出一份心力，讓更多人體驗優質遊玩 經驗。希望您來參加我們的遊戲，一起體驗密室逃脫/實境遊戲的樂趣！",
  "branches": [
   {
    "name": "頭癮創意遊戲－西門店",
    "address": "台北市萬華區長沙街二段128號3F",
    "phone": ""
   },
   {
    "name": "A5 Studio－桃園站前店",
    "address": "桃園市桃園區中華路3號11樓",
    "phone": ""
   }
  ],
  "retired": [
   "暗花尋跡",
   "那未了的話"
  ]
 },
 {
  "name": "Througher 穿越者",
  "intro": "",
  "branches": [
   {
    "name": "Througher 穿越者－西門中華店",
    "address": "台北市中正區中華路一段59號B1",
    "phone": "02-2388-0403"
   },
   {
    "name": "Througher 穿越者－西門成都店",
    "address": "台北市萬華區成都路67號4樓之4",
    "phone": "02-2388-0608"
   }
  ],
  "retired": [
   "鎮龍脈",
   "不完美求婚",
   "陌生熟悉人",
   "你是誰是你",
   "連鎖效應"
  ]
 },
 {
  "name": "夢遊王國",
  "intro": "",
  "branches": [
   {
    "name": "夢遊王國｜沉浸式實境遊戲主題館",
    "address": "",
    "phone": ""
   },
   {
    "name": "夢遊王國旗艦館",
    "address": "台北市大同區民生西路300號4樓",
    "phone": "02-2550-2922"
   },
   {
    "name": "夢遊王國劇場館",
    "address": "台北市萬華區艋舺大道85號B1",
    "phone": ""
   }
  ],
  "retired": [
   "籠中鳥",
   "偶像出道",
   "抓狂首映會",
   "禁錮玫瑰",
   "屍蹤報導",
   "謎走時空－14世紀：古老魔法陣",
   "謎走時空－20世紀：沒有色彩的世界",
   "謎走時空－23世紀：瘋狂實驗室",
   "紅衣小女孩",
   "10惡人",
   "海格力斯",
   "美子",
   "下一秒生日快樂",
   "闇黑2童話",
   "夢遊香格里拉",
   "奪魂鋸X密室逃脫：GAME OVER"
  ]
 },
 {
  "name": "智慧獵人",
  "intro": "我們致力於將腦中的故事情境，無論是歡樂、溫馨或是驚悚、刺激，還是糾結、痛心的劇情，都能夠以電影般的特效呈現，在設計中不斷挑戰自己，期待能夠在每一款遊戲中創造出更多種不同的可能性。\n也期望每一位玩家不僅是因為遊戲體驗能夠笑著離開，更會因為智慧獵人每一位獨特的說書者「透明人」感到記憶深刻。",
  "branches": [
   {
    "name": "EnterSpace",
    "address": "台北市中山區明水路",
    "phone": ""
   },
   {
    "name": "神不在場實境遊戲－台南創始館",
    "address": "台南市永康區中華路1-2號3樓",
    "phone": "06-312-0792"
   }
  ],
  "retired": [
   "咖波肚子痛",
   "洛克飯店：殺手困境",
   "CONE 控制獄",
   "紅衣小女孩：噩夢再見",
   "ZONE 異界籠",
   "洛克飯店：維多莉亞的祕密",
   "艾比的時空膠囊",
   "怪獸調查局",
   "屍控邊緣",
   "接招吧！決戰除夕夜！",
   "大直南市場"
  ]
 },
 {
  "name": "FunLock 放樂工作室",
  "intro": "",
  "branches": [
   {
    "name": "FunLock －台北新館",
    "address": "台北市中山區中山北路二段112號7樓之4",
    "phone": ""
   },
   {
    "name": "FunLock －台中館",
    "address": "台中市西區公益路130號3樓",
    "phone": ""
   }
  ],
  "retired": [
   "貪婪之城",
   "巫毒：詛咒森林",
   "幻境奇航",
   "魔鏡謎城",
   "糖果屋脫出"
  ]
 },
 {
  "name": "Miss GAME",
  "intro": "Miss GAME(密室逃脫)自2013年暑假正式營運，係首度將密室逃脫依系列遊戲方式呈現之工作室，首創大型機關X故事情節X雙脫出！超越單純逃脫遊戲，更勝一場精采電影！\nMiss GAME期待透過每次的遊戲，不只讓玩家享受愉快的遊戲過程，更能帶走一個獨特的故事，並能傳遞正向並溫暖的訊息給每一位參與的人。\nMiss GAME預計推出之一系列以Miss GAME組織為背景的逃脫遊戲，每個密室中都藏著一個屬於組織某位成員的故事；組織以Miss Queen為首，成員則有\nMiss G、A、M、E 目前已推出【Miss GAME 前傳 鍊獄】、【Miss G 窒息的密室】、【Miss A 水獄逃脫】、【Miss M 絕境擴散】、【Mr. Game限時入侵】等你來挑戰！\n【Miss GAME－西門旗艦館】\n台北市萬華區漢中街24號\n0986-617-820\n新手入門\n團隊合作\n互動操作\n即刻越獄\n2\n-\n6\n3.9 (695)\n想玩\n評價\n新手入門\n團隊合作\n場景逼真\n逃出吸血古堡\n2\n-\n6\n4.0 (863)\n想玩\n評價\n新手入門\n恐怖驚悚\n場景逼真\n觀落陰\n2\n-\n6\n4.5 (1488)\n想玩\n評價\n新手入門\n輕鬆歡樂\n親子同遊\n喵境夢遊\n2\n-\n6\n4.4 (986)\n想玩\n評價\n新手入門\n機關重重\n場景逼真\n法老\n2\n-\n6\n4.4 (867)\n想玩\n評價\n【Miss GAME－宜蘭傳藝館】\n宜蘭縣五結鄉五濱路二段201號\n0903-398-298\n新手入門\n輕鬆歡樂\n團隊合作\n救救唐三藏\n2\n-\n6\n4.4 (279)\n想玩\n評價\n新手入門\n團隊合作\n場景逼真\n即刻越獄\n2\n-\n6\n4.2 (169)\n想玩\n評價\n新手入門\n輕鬆歡樂\n親子同遊\n新十二生肖\n2\n-\n4\n4.3 (101)\n想玩\n評價\n新手入門\n輕鬆歡樂\n劇情厲害\n噶瑪蘭公主\n2\n-\n6\n4.4 (251)\n想玩\n評價\n新手入門\n恐怖驚悚\n緊張刺激\n屍變\n2\n-\n4\n4.4 (68)\n想玩\n評價\n新手入門\n輕鬆歡樂\n互動操作\n青蛇\n2\n-\n4\n4.6 (39)\n想玩\n評價\n新手入門\n親子同遊\n劇情厲害\n月老\n2\n-\n4\n4.5 (20)\n想玩\n評價\n實境解謎遊戲\n台北市\n新手入門\n親子同遊\n輕鬆歡樂\n捉咪藏\n1\n-\n4\n4.6 (65)\n想玩\n評價\n宜蘭縣\n新手入門\n輕鬆歡樂\n親子同遊\n新十二生肖\n2\n-\n4\n4.3 (101)\n想玩\n評價\n新手入門\n輕鬆歡樂\n親子同遊\n毛筆頭的集墨旅行\n2\n-\n4\n4.1 (28)\n想玩\n評價\n沉浸式劇場與大型團體遊戲\n新手入門\n團隊合作\n輕鬆歡樂\n騎士出任務\n50\n-\n100\n4.0 (95)\n想玩\n評價\n新手入門\n團隊合作\n輕鬆歡樂\n海賊遊戲\n50\n-\n102\n4.3 (223)\n想玩\n評價\n新手入門\n團隊合作\n輕鬆歡樂\n魔幻午宴\n80\n-\n120\n4.",
  "branches": [
   {
    "name": "Miss GAME－西門旗艦館",
    "address": "台北市萬華區漢中街24號",
    "phone": ""
   },
   {
    "name": "Miss GAME－宜蘭傳藝館",
    "address": "宜蘭縣五結鄉五濱路二段201號",
    "phone": ""
   }
  ],
  "retired": [
   "Miss A 水獄逃脫2.0",
   "Mr.game 限時入侵",
   "Miss M 絕境擴散",
   "流亡黯道上篇：永生之謎",
   "流亡黯道下篇：永恆之殿",
   "新楓之谷-末日封印",
   "流亡黯道",
   "奇術師",
   "聊齋奇遇",
   "富仇",
   "搶救姆咪大作戰",
   "Miss GAME 前傳 鍊獄",
   "Miss G 窒息的密室",
   "屍洛德世界",
   "重返屍洛德",
   "和平島傳說",
   "九藏喵夢遊仙境",
   "獵殺哥布林",
   "星之芳庭",
   "穿越1973",
   "幻隱光靈：仙蹤",
   "幻隱光靈：禁地",
   "幻隱光靈：學院",
   "獵人實境解謎遊戲-貪婪之島篇",
   "幻隱光靈：屍禁",
   "加鴨",
   "幻隱光靈：三界"
  ]
 },
 {
  "name": "逃生門工作室",
  "intro": "",
  "branches": [
   {
    "name": "逃生門",
    "address": "台北市士林區承德路五段55號",
    "phone": "02-2518-0313"
   }
  ],
  "retired": [
   "千年古墓",
   "教室1968",
   "圓桌密令",
   "夢境特攻",
   "越獄風雲",
   "奪寶奇謀",
   "仙俠傳奇",
   "法老詛咒",
   "越獄風雲 2.0",
   "奇幻世界",
   "夢迴仙境",
   "海盜的祕寶",
   "越獄風雲 普拉斯",
   "重返基地720",
   "夢境特攻2.0",
   "金牌特訓營之騎士考驗",
   "金牌特訓營之迷走空間",
   "金牌特訓營之驚爆危機",
   "樂園島"
  ]
 },
 {
  "name": "Escapeholics 密室逃脫 EPIC",
  "intro": "Escapeholics // 讓你瘋狂上癮的密室逃脫 !\n密室逃脫Ｘ遊戲設計Ｘ活動策劃Ｘ跨界合作Ｘ遊戲行銷\n“小心、這是一個會讓人瘋狂上癮的遊戲！”\n2015年 10個熱愛密室逃脫的好友們，一起征戰了許多密室後，實在太想把他們對密室逃脫的癡迷傳教給世人，於是創立了 Escapeholics。",
  "branches": [
   {
    "name": "夢罟密室逃脫－建國二館",
    "address": "高雄市三民區建國三路213號",
    "phone": ""
   }
  ],
  "retired": [
   "翻箱盜櫃 2.0",
   "伊甸I：亞當覺醒",
   "惡一學園：丑時三刻",
   "陷阱舞台",
   "聖物結界：晴光錄",
   "消失的偵探",
   "超机大冒險",
   "惡一學園：丑時三刻",
   "惡一學園：陰樂教室",
   "妖怪星球",
   "困獸",
   "那年冬天我送你的聖誕禮物",
   "惡一學園：丑時三刻",
   "惡一學園：陰樂教室",
   "惡一學園：返校日",
   "惡一學園：丑時三刻",
   "惡一學園：陰樂教室",
   "惡一學園：消失的社員K",
   "靈魂伴侶"
  ]
 },
 {
  "name": "玩笑實驗室 Plab.",
  "intro": "",
  "branches": [
   {
    "name": "玩笑實驗室 Plab.",
    "address": "台中市西區臺灣大道二段406號B1",
    "phone": ""
   }
  ],
  "retired": [
   "掘",
   "醒",
   "迴異路",
   "炸鬥府",
   "紅花",
   "隱藏的耶誕願望",
   "即刻點名",
   "藏書之謎"
  ]
 },
 {
  "name": "頂級豬排遊戲工作室",
  "intro": "頂級豬排遊戲工作室由一群熱愛遊戲的小夥伴組成，我們致力於形形色色各式各樣的主題，力求帶給來訪的玩家們新奇有趣的體驗。\n有些時候我們為了簡單的細節吵的不可開交；其他時候我們在腦力激盪後癱軟成一團，然後然後，在客人玩得開心露出笑容時在旁喜孜孜的唱跳著。\n繼續努力前進，希望大家會喜歡我們呈現的創意饗宴。",
  "branches": [
   {
    "name": "頂級豬排工作室－康定館",
    "address": "台北市萬華區康定路64號2樓",
    "phone": ""
   }
  ],
  "retired": [
   "星空下的鋼琴手",
   "跌落畫中的女孩",
   "逃出補習班",
   "SHINOBI 忍",
   "時鐘之國",
   "逃出補習班 2.0",
   "紅心的考驗",
   "逃脫！100萬美元的機關屋-重啟",
   "逃脫！殘像的訊號"
  ]
 },
 {
  "name": "LOST真人密室逃脫",
  "intro": "Lost團隊於2014年成立，至今已設計出十餘款熱門主題，我們秉持者「Real Touch、Touch Real」的理念，堅持帶給大眾最真實與主題互動的活動，對於Lost來說，密室逃脫不只是一場解謎競賽，而是像經歷一場扣人心弦、驚心動魄的冒險旅程；2014至今，Lost在全台各地區逐漸的拓展，期許帶給全台大眾最新、最身歷其境的活動內容！\n【LOST真人密室逃脫－台中河南店】\n台中市西屯區河南路二段476號B1\n04-2452-5525\n中度玩家\n機關重重\n場景逼真\n死神的閣樓\n4\n-\n7\n4.1 (314)\n想玩\n評價\n新手入門\n場景逼真\n機關重重\n蝴蝶谷\n2\n-\n5\n3.6 (351)\n想玩\n評價\n中度玩家\n恐怖驚悚\n場景逼真\n被神遺棄的女孩\n4\n-\n10\n4.2 (648)\n想玩\n評價\n新手入門\n偵探推理\n謎題邏輯\n迪賽爾街19號\n2\n-\n5\n3.5 (262)\n想玩\n評價\n新手入門\n恐怖驚悚\n場景逼真\n暗巷：束縛\n2\n-\n5\n4.2 (587)\n想玩\n評價\n中度玩家\n場景逼真\n恐怖驚悚\n暗巷：執念\n4\n-\n10\n4.4 (508)\n想玩\n評價\n中度玩家\n場景逼真\n恐怖驚悚\n暗巷：驟變\n4\n-\n10\n4.3 (464)\n想玩\n評價\n中度玩家\n場景逼真\n恐怖驚悚\n暗巷：阻咒\n4\n-\n10\n4.3 (455)\n想玩\n評價\n新手入門\n機關重重\n場景逼真\n等我\n2\n-\n5\n4.7 (117)\n想玩\n評價",
  "branches": [
   {
    "name": "LOST真人密室逃脫－台中河南店",
    "address": "台中市西屯區河南路二段476號B1",
    "phone": "04-2452-5525"
   }
  ],
  "retired": [
   "末日．重生",
   "消聲噤區",
   "心靈偵探事件簿Case1-童魘",
   "凌雲鬼窟",
   "山中小屋前傳",
   "腦殘遊記",
   "血腥廚房",
   "吸血鬼教堂",
   "死神地下室",
   "貝克街亡靈",
   "謎礦",
   "最後的逆襲",
   "鬥陣行",
   "緋夢之星",
   "救援代號：Lost",
   "絕命實驗室",
   "奎蕾精神病院2",
   "詭嬰星艦",
   "美麗心靈"
  ]
 },
 {
  "name": "謎因創意工作室",
  "intro": "",
  "branches": [
   {
    "name": "謎因創意工作室",
    "address": "台中市西區民權路175-1號3樓",
    "phone": ""
   }
  ],
  "retired": []
 },
 {
  "name": "許多門實境解謎",
  "intro": "",
  "branches": [
   {
    "name": "許多門實境解謎－台中公益館",
    "address": "台中市西區公益路155巷9號2樓",
    "phone": "04-2302-0080"
   },
   {
    "name": "許多門實境解謎－嘉義館",
    "address": "",
    "phone": "05-227-7636"
   },
   {
    "name": "許多門實境解謎－台南館",
    "address": "台南市中西區北門路一段101號6樓",
    "phone": "06-222-0722"
   },
   {
    "name": "許多門實境解謎－高雄館",
    "address": "高雄市左營區站前北路1號3F",
    "phone": "07-581-2073"
   }
  ],
  "retired": [
   "歌劇名伶事件簿",
   "米其林尋兇",
   "石器時代",
   "軒猿忍者傳",
   "嗜血病院",
   "夢想甲子園",
   "石器時代",
   "夢想甲子園",
   "古堡迷蹤Lite",
   "穿越羅馬浴場",
   "古堡迷蹤",
   "時空殺機",
   "時空殺機II-邪教密令",
   "絕命地鐵",
   "銀行職員的百倍奉還"
  ]
 },
 {
  "name": "神話密室脫逃工坊",
  "intro": "",
  "branches": [
   {
    "name": "神話密室脫逃工坊",
    "address": "台中市南區復興路三段388號7樓",
    "phone": ""
   }
  ],
  "retired": [
   "碟仙",
   "天工閣",
   "天使聖物",
   "木屋",
   "惡魔骸骨",
   "逃出火箭隊R",
   "疑塚",
   "疑塚下：無字天書",
   "蟑螂屋",
   "百鬼夜行",
   "噤婆",
   "百鬼夜行",
   "梅杜莎",
   "浩天傳",
   "魃地傳",
   "不存在的電話亭"
  ]
 },
 {
  "name": "Loop迴圈工作室",
  "intro": "",
  "branches": [
   {
    "name": "Loop迴圈工作室－文心本館",
    "address": "台中市北屯區文心路四段81號17樓",
    "phone": "04-2293-7588"
   },
   {
    "name": "Loop迴圈工作室－旗艦館",
    "address": "",
    "phone": "04-2299-2007"
   },
   {
    "name": "Loop迴圈工作室－恐怖館",
    "address": "台中市北區文心路四段182號B1之1",
    "phone": ""
   },
   {
    "name": "Loop迴圈工作室－健行館",
    "address": "台中市北區健行路6號B1",
    "phone": ""
   }
  ],
  "retired": [
   "賞金試煉",
   "雙子的懺悔（歡樂版）",
   "天啓",
   "絕命行動"
  ]
 },
 {
  "name": "AngeLost真人實境密室",
  "intro": "",
  "branches": [
   {
    "name": "AngeLost真人實境密室",
    "address": "台中市北區中清路一段100號B棟14樓",
    "phone": ""
   }
  ],
  "retired": [
   "父仇",
   "夜魂驚上海"
  ]
 },
 {
  "name": "哇沙謎創意工作室",
  "intro": "",
  "branches": [
   {
    "name": "哇沙謎江戶時代館",
    "address": "台中市北區永興街370號B1-4",
    "phone": ""
   },
   {
    "name": "哇沙謎本館",
    "address": "台中市豐原區中山路83號5樓",
    "phone": ""
   },
   {
    "name": "哇沙謎二館",
    "address": "台中市豐原區自強街77號",
    "phone": ""
   }
  ],
  "retired": [
   "河伯"
  ]
 },
 {
  "name": "麗寶樂園密室逃脫",
  "intro": "",
  "branches": [
   {
    "name": "麗寶樂園密室逃脫",
    "address": "台中市后里區福容路8號",
    "phone": "04-2558-3108"
   }
  ],
  "retired": []
 },
 {
  "name": "神不在場實境遊戲",
  "intro": "",
  "branches": [
   {
    "name": "嘉義文化創意產業園區",
    "address": "嘉義市西區中山路616號",
    "phone": ""
   },
   {
    "name": "神不在場實境遊戲－台南創始館",
    "address": "台南市永康區中華路1-2號3樓",
    "phone": "06-312-0792"
   },
   {
    "name": "神不在場實境遊戲－台中旗艦館",
    "address": "台中市中區平等街32號",
    "phone": ""
   }
  ],
  "retired": [
   "莎士比亞的邀請",
   "X伯爵的委託",
   "浮士德家的後院",
   "夢月馬的戲團",
   "不存在的回憶",
   "翻箱盜櫃-上鎖的靈感",
   "小紅帽-遺失的狼嚎",
   "憶釀",
   "靈魂伴侶"
  ]
 },
 {
  "name": "逃出香港",
  "intro": "《逃出香港!》臺灣站是我們引進香港首家真人密室逃脱遊戲，致力為大家提供嶄新概念的娛樂方式。除了精心設計全新密室外，更破天荒為每間密室編上劇情，務求令玩家仿如身處電影故事之中：你要在限時之內，找出線索，解開謎題，逃出密室，否則後果不堪切想！\n【逃出香港－高雄站】\n高雄市新興區新田路155號3F\n07-211-9921\n新手入門\n團隊合作\n輕鬆歡樂\n魔法練習生\n12\n-\n16\n4.7 (91)\n想玩\n評價\n中度玩家\n團隊合作\n勾心鬥角\n生存之戰\n9\n-\n15\n4.6 (29)\n想玩\n評價\n實境解謎遊戲\n高雄市\n新手入門\n謎題邏輯\n輕鬆歡樂\n突然收到引路人事務所任務的我\n1\n-\n4\n3.8 (18)\n想玩\n評價\n沉浸式劇場與大型團體遊戲\n新手入門\n團隊合作\n輕鬆歡樂\n魔法練習生\n12\n-\n16\n4.7 (91)\n想玩\n評價\n中度玩家\n團隊合作\n勾心鬥角\n生存之戰\n9\n-\n15\n4.6 (29)\n想玩\n評價",
  "branches": [
   {
    "name": "逃出香港－高雄站",
    "address": "高雄市新興區新田路155號3F",
    "phone": "07-211-9921"
   }
  ],
  "retired": [
   "嗜血之墳",
   "驚天任務",
   "幽暗海盜",
   "遊戲世界",
   "逃龍記",
   "引路人",
   "說故事的人",
   "詭屋",
   "派狼搗蛋鬼",
   "你",
   "牲日啖糕",
   "父親的秘密"
  ]
 },
 {
  "name": "CANPASS密室逃脫",
  "intro": "我們是Canpass密室逃脫工作室，我們希望帶給玩家一個有趣、刺激、新鮮的密室逃脫體驗，因此除了普通的鑰匙或是密碼鎖外，更致力於獨立開發新型的電子機關鎖。\n【夢罟密室逃脫－長明本館】\n高雄市三民區長明街311號\n0909-019-780\n中度玩家\n團隊合作\n互動操作\n威廉泰爾2-毀滅與重生\n6\n-\n10\n4.7 (391)\n想玩\n評價",
  "branches": [
   {
    "name": "夢罟密室逃脫－長明本館",
    "address": "高雄市三民區長明街311號",
    "phone": ""
   }
  ],
  "retired": [
   "記憶裂痕",
   "但丁七日",
   "迷屍森林",
   "尋夢少女",
   "威廉泰爾"
  ]
 },
 {
  "name": "爆炸先生密室逃脫工作室",
  "intro": "團隊發想初期是以想要給人們一種歡樂的氣氛為出發點，在團隊日朝夜想的爆炸先生就誕生了！\n在電腦、電視、手機幾乎佔據生活全部的一個時代\n工作室致力於創造一種人與人間最單純的互動。\n藉著遊戲，讓人們相聚\n藉著遊戲，讓人們面對面溝通\n藉著遊戲，讓人們互相協助\n藉著遊戲，讓人們找回人與人之間專屬的一種溫暖\n【爆炸先生密室逃脫工作室】\n高雄市三民區建國三路46巷3號\n07-285-8226\n新手入門\n輕鬆歡樂\n謎題邏輯\n持碑天兵\n2\n-\n6\n4.1 (88)\n想玩\n評價\n新手入門\n謎題邏輯\n團隊合作\n噩夢首部曲-記憶牢籠\n2\n-\n6\n4.3 (226)\n想玩\n評價\n中度玩家\n輕鬆歡樂\n團隊合作\n玩具總動員\n2\n-\n6\n4.1 (185)\n想玩\n評價\n中度玩家\n謎題邏輯\n機關重重\n越南大戰\n2\n-\n6\n4.1 (158)\n想玩\n評價\n中度玩家\n機關重重\n團隊合作\n噬魂森靈 奪命樹海\n2\n-\n6\n4.2 (175)\n想玩\n評價\n中度玩家\n機關重重\n謎題邏輯\n噩夢二部曲 戰慄空間\n4\n-\n6\n4.3 (155)\n想玩\n評價",
  "branches": [
   {
    "name": "爆炸先生密室逃脫工作室",
    "address": "高雄市三民區建國三路46巷3號",
    "phone": "07-285-8226"
   }
  ],
  "retired": [
   "劊祭屍"
  ]
 },
 {
  "name": "獵時者遊戲工作室",
  "intro": "",
  "branches": [
   {
    "name": "獵時者遊戲工作室",
    "address": "高雄市新興區文橫二路147號2樓 ​​",
    "phone": "07-216-8169"
   }
  ],
  "retired": [
   "大魔術師之幻崛",
   "越時迷獄"
  ]
 },
 {
  "name": "夢罟密室逃脫",
  "intro": "",
  "branches": [
   {
    "name": "夢罟密室逃脫－長明本館",
    "address": "高雄市三民區長明街311號",
    "phone": ""
   },
   {
    "name": "夢罟密室逃脫－建國二館",
    "address": "高雄市三民區建國三路213號",
    "phone": ""
   },
   {
    "name": "夢罟密室逃脫－義大館",
    "address": "高雄市大樹區學城路一段12號(義大123廣場)",
    "phone": ""
   }
  ],
  "retired": [
   "羅莎",
   "㱠愛",
   "荒島求生",
   "古德帕帕",
   "冠軍球衣",
   "三木爺爺的秘密甜點",
   "告別式"
  ]
 },
 {
  "name": "梅林的鬍子遊戲工作室",
  "intro": "",
  "branches": [
   {
    "name": "梅林的鬍子遊戲工作室",
    "address": "宜蘭縣宜蘭市康樂路61號",
    "phone": "03-933-1765"
   },
   {
    "name": "梅林的鬍子2館",
    "address": "宜蘭縣宜蘭市昇平街24號2樓",
    "phone": ""
   },
   {
    "name": "神不在場實境遊戲－台中旗艦館",
    "address": "台中市中區平等街32號",
    "phone": ""
   }
  ],
  "retired": [
   "大宅門"
  ]
 },
 {
  "name": "山裏工作室",
  "intro": "",
  "branches": [
   {
    "name": "台中沉浸恐怖密室逃脫",
    "address": "臺中市太平區中山路四段135號2樓",
    "phone": ""
   },
   {
    "name": "山裏工作室",
    "address": "臺中市太平區中山路四段135號2樓",
    "phone": ""
   }
  ],
  "retired": []
 },
 {
  "name": "百室達密室脫逃工作室",
  "intro": "",
  "branches": [
   {
    "name": "百室達密室脫逃工作室",
    "address": "台中市大里區國光路二段500號11樓之2",
    "phone": ""
   }
  ],
  "retired": []
 },
 {
  "name": "X ROOM工作室",
  "intro": "",
  "branches": [
   {
    "name": "X ROOM工作室",
    "address": "臺中市西區臺灣大道二段16號11之 1",
    "phone": ""
   }
  ],
  "retired": []
 },
 {
  "name": "Escer異世客密室逃脫工作室",
  "intro": "那一年那一天，第一次玩密室逃脫，從此之後……深陷其中。\n我們是一群熱愛密室逃脫的玩家，曾想著：如果能夠有一間屬於自己的密室逃脫…該有多好啊! 就這樣想著想著，不知不覺就開始開店的計畫了。\n以異世為名，希望大家可以暫時脫離現實，沉浸在想像的世界裡無法自拔\n說到逃脫，英文就會想到Escape，而縮寫正是ESC。以店名來講好像少了什麼，於是靈機一動，就在字尾加了er，變成了Escer-逃脫者，就這樣產生了自創詞，也正式成為我們的店名。而當初成立的宗旨就是希望可以讓玩家們享受我們精心設計的幻想世界裡，有種到了異世界的感覺，恰好Escer音譯聽起來很像異世客，跟我們的中心思想不謀而合!有種命運注定的感覺呢!\n希望，玩家來我們店裡的時候，真的有種暫時脫離現實，來到異世界的感覺!這樣對我們來說，就值得了。",
  "branches": [
   {
    "name": "異世客 忠明南店",
    "address": "台中市南區忠明南路758號4樓",
    "phone": "04-2260-1755"
   },
   {
    "name": "異世客 民權店",
    "address": "台中市北區民權路559號2樓",
    "phone": ""
   },
   {
    "name": "異世客 華美店",
    "address": "台中市西屯區寧漢二街7號B1",
    "phone": ""
   }
  ],
  "retired": []
 },
 {
  "name": "城市尋寶｜城市謎案",
  "intro": "★ 城市尋寶 Riddle City《謎題道具包 × App × 景點尋寶》新玩法實境尋寶遊戲！不限遊戲時間，不需工作人員，謎題道具包直接寄給你，加上 App 做你的尋寶助手，帶著去景點就可以開始玩！\n★ 城市謎案 Case City《景點旅遊 × 角色扮演 × 偵探推理遊戲》在真實景點玩的偵探推理遊戲，玩家扮演案件關鍵角色，有各自的祕密和任務，帶著 App 實地到景點區四處搜證、一起討論，你們，能否成功隱瞞自己的祕密，又一起合作揪出真兇呢？\n實境解謎遊戲\n台北市\n新手入門\n團隊合作\n輕鬆歡樂\n木柵欄裡的祕密\n2\n-\n8\n4.4 (514)\n想玩\n評價\n中度玩家\n謎題邏輯\n團隊合作\n捷運踩地雷\n2\n-\n8\n4.4 (360)\n想玩\n評價\n中度玩家\n團隊合作\n玩法特別\n炙力測驗\n4\n-\n8\n4.4 (199)\n想玩\n評價\n中度玩家\n謎題邏輯\n團隊合作\n北城清涼記\n2\n-\n8\n4.3 (238)\n想玩\n評價\n中度玩家\n團隊合作\n謎題邏輯\n富饒之埕\n2\n-\n8\n4.6 (146)\n想玩\n評價\n中度玩家\n團隊合作\n謎題邏輯\n艋舺生存遊戲\n2\n-\n8\n4.7 (97)\n想玩\n評價\n中度玩家\n謎題邏輯\n輕鬆歡樂\n水火Battle\n2\n-\n8\n4.8 (18)\n想玩\n評價\n新北市\n中度玩家\n謎題邏輯\n團隊合作\n淡水 ‧ 1884\n2\n-\n8\n4.7 (370)\n想玩\n評價\n中度玩家\n謎題邏輯\n團隊合作\n尖山陶寶\n2\n-\n8\n4.5 (274)\n想玩\n評價\n中度玩家\n偵探推理\n角色扮演\n林園芳華\n4\n-\n7\n4.3 (149)\n想玩\n評價\n新竹市\n中度玩家\n謎題邏輯\n團隊合作\n城隍考卷\n2\n-\n8\n4.5 (200)\n想玩\n評價\n台中市\n中度玩家\n謎題邏輯\n團隊合作\n串城流浪記\n2\n-\n8\n4.5 (303)\n想玩\n評價\n高雄市\n中度玩家\n偵探推理\n角色扮演\n日落橋頭\n4\n-\n7\n4.3 (70)\n想玩\n評價",
  "branches": [],
  "retired": []
 },
 {
  "name": "玩轉城市",
  "intro": "",
  "branches": [],
  "retired": [
   "波克熊的臺北城不思議冒險",
   "波克熊的北投不思議冒險",
   "故意使壞",
   "仙靈傳奇：闇石再起"
  ]
 },
 {
  "name": "聚樂邦 Clubon",
  "intro": "",
  "branches": [],
  "retired": [
   "貧型世界",
   "幸福製造公司：再見童年",
   "聖地",
   "幸福製造公司 2 冥冥",
   "黑色地帶",
   "那一年，我們的戰役",
   "這不是死了一個人的問題",
   "下一個被害者",
   "畫都少年",
   "超味覺料理大賽",
   "海港狂搜26小時",
   "雙生果物語",
   "潮聖陣線",
   "進化城式",
   "莎瑪",
   "蛙Say音樂祭",
   "海市神樓",
   "彼時之光",
   "女巫的使者"
  ]
 },
 {
  "name": "說故事工作室",
  "intro": "",
  "branches": [
   {
    "name": "說故事工作室－山西館",
    "address": "台中市北區山西路一段51號B1",
    "phone": ""
   },
   {
    "name": "說故事工作室－何厝館",
    "address": "台中市西屯區何厝東二街103號B1",
    "phone": ""
   }
  ],
  "retired": []
 },
 {
  "name": "Mystoto Escape Games 密室逃脫",
  "intro": "【Mystoto Escape Games 密室逃脫】\n高雄市苓雅區中華四路2號B1\n07-536-9979\n新手入門\n場景逼真\n機關重重\n絕命旅舍\n4\n-\n8\n4.6 (674)\n想玩\n評價\n中度玩家\n機關重重\n場景逼真\n嬰魂嚇水道\n4\n-\n8\n4.6 (618)\n想玩\n評價\n新手入門\n團隊合作\n互動操作\n異形覆沒\n4\n-\n8\n4.7 (884)\n想玩\n評價\n中度玩家\n團隊合作\n機關重重\n法老謎城：是誰摸我屁股\n4\n-\n8\n4.8 (727)\n想玩\n評價\n中度玩家\n團隊合作\n機關重重\n奪魂獄：滑進焚化爐\n4\n-\n8\n4.8 (422)\n想玩\n評價\nMystoto Escape Games 密室逃脫 | 逃脫吧 - Escapebar",
  "branches": [
   {
    "name": "Mystoto Escape Games 密室逃脫",
    "address": "高雄市苓雅區中華四路2號B1",
    "phone": "07-536-9979"
   }
  ],
  "retired": []
 }
];

export const PARTY_FIRM_RATING_MARKS: PartyFirmRatingMark[] = [
 {
  "name": "重返地平線",
  "studio": "玩有引力創意工作室",
  "rating": 4.7,
  "reviews": 1490,
  "retired": false
 },
 {
  "name": "地心任務",
  "studio": "玩有引力創意工作室",
  "rating": 4.7,
  "reviews": 1599,
  "retired": false
 },
 {
  "name": "庫克王國",
  "studio": "玩有引力創意工作室",
  "rating": 4.7,
  "reviews": 1481,
  "retired": false
 },
 {
  "name": "庫克王國2-復仇的餓火",
  "studio": "玩有引力創意工作室",
  "rating": 4.7,
  "reviews": 1068,
  "retired": false
 },
 {
  "name": "九龍分局",
  "studio": "玩有引力創意工作室",
  "rating": 4.8,
  "reviews": 651,
  "retired": false
 },
 {
  "name": "木柵動物園",
  "studio": "玩立方",
  "rating": 3.4,
  "reviews": 56,
  "retired": false
 },
 {
  "name": "大稻埕",
  "studio": "玩立方",
  "rating": 3.2,
  "reviews": 43,
  "retired": false
 },
 {
  "name": "孤兒怨",
  "studio": "勃根地桌遊休閒館",
  "rating": 4.2,
  "reviews": 493,
  "retired": false
 },
 {
  "name": "屎力全開",
  "studio": "勃根地桌遊休閒館",
  "rating": 4.5,
  "reviews": 837,
  "retired": false
 },
 {
  "name": "詭廁",
  "studio": "勃根地桌遊休閒館",
  "rating": 4.7,
  "reviews": 997,
  "retired": false
 },
 {
  "name": "越獄者",
  "studio": "勃根地桌遊休閒館",
  "rating": 4.3,
  "reviews": 310,
  "retired": false
 },
 {
  "name": "靈居",
  "studio": "玩出計劃創意工作室",
  "rating": 4.8,
  "reviews": 2428,
  "retired": false
 },
 {
  "name": "格雷香水",
  "studio": "玩出計劃創意工作室",
  "rating": 4.8,
  "reviews": 2462,
  "retired": false
 },
 {
  "name": "歿世淨土",
  "studio": "玩出計劃創意工作室",
  "rating": 4.7,
  "reviews": 1067,
  "retired": false
 },
 {
  "name": "泰洛爾號",
  "studio": "玩出計劃創意工作室",
  "rating": 4.9,
  "reviews": 2824,
  "retired": false
 },
 {
  "name": "打勾勾",
  "studio": "玩出計劃創意工作室",
  "rating": 4.9,
  "reviews": 2344,
  "retired": false
 },
 {
  "name": "迷屍克蘿伊",
  "studio": "玩出計劃創意工作室",
  "rating": 4.9,
  "reviews": 2754,
  "retired": false
 },
 {
  "name": "參樓柒號",
  "studio": "玩出計劃創意工作室",
  "rating": 4.9,
  "reviews": 3500,
  "retired": false
 },
 {
  "name": "心魔",
  "studio": "玩出計劃創意工作室",
  "rating": 4.9,
  "reviews": 1201,
  "retired": false
 },
 {
  "name": "願忘",
  "studio": "玩出計劃創意工作室",
  "rating": 5.0,
  "reviews": 760,
  "retired": false
 },
 {
  "name": "壹零玖伍：禁錮之宅",
  "studio": "BGLOCK推理解謎館",
  "rating": 4.8,
  "reviews": 2347,
  "retired": false
 },
 {
  "name": "歸宿",
  "studio": "BGLOCK推理解謎館",
  "rating": 4.6,
  "reviews": 1259,
  "retired": false
 },
 {
  "name": "暴雨謀殺案",
  "studio": "BGLOCK推理解謎館",
  "rating": 4.6,
  "reviews": 1226,
  "retired": false
 },
 {
  "name": "錦衣御行",
  "studio": "BGLOCK推理解謎館",
  "rating": 4.9,
  "reviews": 2041,
  "retired": false
 },
 {
  "name": "魔法學徒",
  "studio": "BGLOCK推理解謎館",
  "rating": 4.4,
  "reviews": 822,
  "retired": false
 },
 {
  "name": "怪奇雜貨舖",
  "studio": "BGLOCK推理解謎館",
  "rating": 4.6,
  "reviews": 956,
  "retired": false
 },
 {
  "name": "守靈人",
  "studio": "BGLOCK推理解謎館",
  "rating": 3.9,
  "reviews": 347,
  "retired": false
 },
 {
  "name": "地醫禁區",
  "studio": "BGLOCK推理解謎館",
  "rating": 4.5,
  "reviews": 367,
  "retired": false
 },
 {
  "name": "喵大人的專賣店",
  "studio": "BGLOCK推理解謎館",
  "rating": 4.8,
  "reviews": 252,
  "retired": false
 },
 {
  "name": "指尖奇屋",
  "studio": "BGLOCK推理解謎館",
  "rating": 4.7,
  "reviews": 190,
  "retired": false
 },
 {
  "name": "同學會",
  "studio": "1798真人實境遊戲",
  "rating": 4.8,
  "reviews": 1358,
  "retired": false
 },
 {
  "name": "講義",
  "studio": "1798真人實境遊戲",
  "rating": 4.9,
  "reviews": 1355,
  "retired": false
 },
 {
  "name": "關漁",
  "studio": "1798真人實境遊戲",
  "rating": 4.8,
  "reviews": 1290,
  "retired": false
 },
 {
  "name": "玄武石醫院",
  "studio": "1798真人實境遊戲",
  "rating": 4.9,
  "reviews": 1496,
  "retired": false
 },
 {
  "name": "新生",
  "studio": "1798真人實境遊戲",
  "rating": 4.9,
  "reviews": 956,
  "retired": false
 },
 {
  "name": "孫運璿紀念館——經濟歡樂送",
  "studio": "Popworld 蹦世界",
  "rating": 4.2,
  "reviews": 13,
  "retired": false
 },
 {
  "name": "圓山月夜-羊群的失控",
  "studio": "Popworld 蹦世界",
  "rating": 4.6,
  "reviews": 297,
  "retired": false
 },
 {
  "name": "巡行者",
  "studio": "Popworld 蹦世界",
  "rating": 4.2,
  "reviews": 14,
  "retired": false
 },
 {
  "name": "精靈樂園：看不見的世界",
  "studio": "Popworld 蹦世界",
  "rating": 4.6,
  "reviews": 20,
  "retired": false
 },
 {
  "name": "時空之石",
  "studio": "Popworld 蹦世界",
  "rating": 5.0,
  "reviews": 2,
  "retired": false
 },
 {
  "name": "峇亞森林守衛隊",
  "studio": "你我他密室逃脫",
  "rating": 3.8,
  "reviews": 19,
  "retired": false
 },
 {
  "name": "MISS",
  "studio": "你我他密室逃脫",
  "rating": 3.8,
  "reviews": 64,
  "retired": false
 },
 {
  "name": "潛逃",
  "studio": "你我他密室逃脫",
  "rating": 3.8,
  "reviews": 22,
  "retired": true
 },
 {
  "name": "京都殺人事件",
  "studio": "你我他密室逃脫",
  "rating": 4.0,
  "reviews": 25,
  "retired": false
 },
 {
  "name": "1952懸案",
  "studio": "你我他密室逃脫",
  "rating": 3.6,
  "reviews": 15,
  "retired": false
 },
 {
  "name": "神偷查可拉",
  "studio": "你我他密室逃脫",
  "rating": 3.1,
  "reviews": 17,
  "retired": false
 },
 {
  "name": "審判",
  "studio": "你我他密室逃脫",
  "rating": 3.8,
  "reviews": 23,
  "retired": true
 },
 {
  "name": "噬心者-恐懼",
  "studio": "你我他密室逃脫",
  "rating": 3.8,
  "reviews": 45,
  "retired": true
 },
 {
  "name": "最後樂章",
  "studio": "你我他密室逃脫",
  "rating": 4.3,
  "reviews": 4,
  "retired": false
 },
 {
  "name": "審判II：翠玉傳承",
  "studio": "你我他密室逃脫",
  "rating": 3.0,
  "reviews": 1,
  "retired": false
 },
 {
  "name": "蛋黃哥懶得去旅行",
  "studio": "居加謎解",
  "rating": 4.6,
  "reviews": 165,
  "retired": false
 },
 {
  "name": "大耳狗布丁狗的神秘食譜",
  "studio": "居加謎解",
  "rating": 4.8,
  "reviews": 83,
  "retired": false
 },
 {
  "name": "黃阿瑪的皮克雀兒大冒險",
  "studio": "居加謎解",
  "rating": 4.6,
  "reviews": 52,
  "retired": false
 },
 {
  "name": "艾華警探的委託：倒數行動",
  "studio": "和雲行動服務iRent",
  "rating": 3.3,
  "reviews": 7,
  "retired": false
 },
 {
  "name": "見鬼十法",
  "studio": "塊陶阿工作室",
  "rating": 4.7,
  "reviews": 606,
  "retired": false
 },
 {
  "name": "醫怨",
  "studio": "塊陶阿工作室",
  "rating": 4.9,
  "reviews": 511,
  "retired": false
 },
 {
  "name": "詐屍",
  "studio": "塊陶阿工作室",
  "rating": 4.6,
  "reviews": 220,
  "retired": false
 },
 {
  "name": "16歲的生日禮物",
  "studio": "國立自然科學博物館",
  "rating": 3.8,
  "reviews": 23,
  "retired": false
 },
 {
  "name": "騎士詭途",
  "studio": "不想工作室",
  "rating": 4.8,
  "reviews": 1549,
  "retired": false
 },
 {
  "name": "浴",
  "studio": "月蝕謎願密室逃脫",
  "rating": 4.5,
  "reviews": 584,
  "retired": false
 },
 {
  "name": "洗屍人",
  "studio": "月蝕謎願密室逃脫",
  "rating": 4.5,
  "reviews": 208,
  "retired": false
 },
 {
  "name": "童話之約",
  "studio": "克拉珊",
  "rating": 4.6,
  "reviews": 26,
  "retired": false
 },
 {
  "name": "卦",
  "studio": "開溜製造所",
  "rating": 4.9,
  "reviews": 2252,
  "retired": false
 },
 {
  "name": "洋洋海產店",
  "studio": "開溜製造所",
  "rating": 4.9,
  "reviews": 5522,
  "retired": false
 },
 {
  "name": "黃衣小飛俠：惡念",
  "studio": "開溜製造所",
  "rating": 4.9,
  "reviews": 2064,
  "retired": false
 },
 {
  "name": "春日歯科診所",
  "studio": "開溜製造所",
  "rating": 5.0,
  "reviews": 1477,
  "retired": false
 },
 {
  "name": "蒙利亞修道院",
  "studio": "爆謎花密室逃脫工作室",
  "rating": 4.8,
  "reviews": 936,
  "retired": false
 },
 {
  "name": "484懸案",
  "studio": "爆謎花密室逃脫工作室",
  "rating": 4.7,
  "reviews": 675,
  "retired": false
 },
 {
  "name": "甦",
  "studio": "爆謎花密室逃脫工作室",
  "rating": 4.6,
  "reviews": 315,
  "retired": false
 },
 {
  "name": "遺怨",
  "studio": "癮密In-me密室逃脫工作室",
  "rating": 4.9,
  "reviews": 963,
  "retired": false
 },
 {
  "name": "葛葉傳",
  "studio": "癮密In-me密室逃脫工作室",
  "rating": 4.9,
  "reviews": 1564,
  "retired": false
 },
 {
  "name": "法刺",
  "studio": "癮密In-me密室逃脫工作室",
  "rating": 4.9,
  "reviews": 820,
  "retired": false
 },
 {
  "name": "緬詐",
  "studio": "癮密In-me密室逃脫工作室",
  "rating": 4.9,
  "reviews": 266,
  "retired": false
 },
 {
  "name": "星際探險隊",
  "studio": "Team Unlock Plus",
  "rating": 4.2,
  "reviews": 32,
  "retired": false
 },
 {
  "name": "沉船前的最後90分鐘",
  "studio": "Team Unlock Plus",
  "rating": 3.6,
  "reviews": 26,
  "retired": false
 },
 {
  "name": "瘟疫迷蹤",
  "studio": "Team Unlock Plus",
  "rating": 4.0,
  "reviews": 23,
  "retired": false
 },
 {
  "name": "雅婷",
  "studio": "覓徑娛樂工作室",
  "rating": 4.7,
  "reviews": 784,
  "retired": false
 },
 {
  "name": "詭獄",
  "studio": "Mr.Myth謎先生密室逃脫",
  "rating": 4.8,
  "reviews": 763,
  "retired": false
 },
 {
  "name": "詭店",
  "studio": "Mr.Myth謎先生密室逃脫",
  "rating": 4.8,
  "reviews": 434,
  "retired": false
 },
 {
  "name": "外婆",
  "studio": "Mr.Myth謎先生密室逃脫",
  "rating": 4.7,
  "reviews": 252,
  "retired": false
 },
 {
  "name": "昨日病房－貴賓",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.5,
  "reviews": 611,
  "retired": false
 },
 {
  "name": "昨日病房－見習生",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.7,
  "reviews": 304,
  "retired": false
 },
 {
  "name": "奪命鎖鏈2",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.5,
  "reviews": 1378,
  "retired": false
 },
 {
  "name": "奪命記憶",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.4,
  "reviews": 1062,
  "retired": false
 },
 {
  "name": "顛倒の室",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.5,
  "reviews": 771,
  "retired": false
 },
 {
  "name": "我們的秘密",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.5,
  "reviews": 1289,
  "retired": false
 },
 {
  "name": "竹本家",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.6,
  "reviews": 711,
  "retired": false
 },
 {
  "name": "奪命鎖鏈1",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.3,
  "reviews": 125,
  "retired": true
 },
 {
  "name": "深處",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.4,
  "reviews": 948,
  "retired": false
 },
 {
  "name": "武仁新村",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.8,
  "reviews": 2129,
  "retired": false
 },
 {
  "name": "入學式",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.8,
  "reviews": 1567,
  "retired": false
 },
 {
  "name": "平安戲院",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.8,
  "reviews": 1355,
  "retired": false
 },
 {
  "name": "羅伯班克",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.6,
  "reviews": 1517,
  "retired": false
 },
 {
  "name": "鬼新娘",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.4,
  "reviews": 982,
  "retired": true
 },
 {
  "name": "咖波與飢餓迷宮",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.7,
  "reviews": 998,
  "retired": false
 },
 {
  "name": "眷村小孩的試膽大會",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.0,
  "reviews": 78,
  "retired": false
 },
 {
  "name": "鬼武士",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.3,
  "reviews": 83,
  "retired": false
 },
 {
  "name": "時空旅者的詭局",
  "studio": "笨蛋工作室密室逃脫",
  "rating": 4.5,
  "reviews": 113,
  "retired": false
 },
 {
  "name": "深夜拉麵舖",
  "studio": "QhAt帽子烤密室工廠",
  "rating": 4.4,
  "reviews": 685,
  "retired": false
 },
 {
  "name": "獄罷不能",
  "studio": "QhAt帽子烤密室工廠",
  "rating": 4.4,
  "reviews": 614,
  "retired": false
 },
 {
  "name": "翻箱盜櫃-上鎖的靈感",
  "studio": "QhAt帽子烤密室工廠",
  "rating": 4.6,
  "reviews": 790,
  "retired": true
 },
 {
  "name": "繼承人之戰",
  "studio": "覔見實境遊戲",
  "rating": 4.5,
  "reviews": 209,
  "retired": false
 },
 {
  "name": "總督諜影",
  "studio": "覔見實境遊戲",
  "rating": 4.9,
  "reviews": 1206,
  "retired": false
 },
 {
  "name": "伽斯底里奧內",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 3.6,
  "reviews": 293,
  "retired": false
 },
 {
  "name": "出埃及記",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 3.9,
  "reviews": 257,
  "retired": false
 },
 {
  "name": "唐七樓",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 3.7,
  "reviews": 254,
  "retired": false
 },
 {
  "name": "阿爾卡特拉斯",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 3.7,
  "reviews": 185,
  "retired": false
 },
 {
  "name": "咕嚕火山歷險",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 4.1,
  "reviews": 58,
  "retired": true
 },
 {
  "name": "秦墓冥宮",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 3.6,
  "reviews": 193,
  "retired": false
 },
 {
  "name": "九龍寨城",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 3.7,
  "reviews": 175,
  "retired": false
 },
 {
  "name": "掠奪",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 3.7,
  "reviews": 221,
  "retired": false
 },
 {
  "name": "所羅門之鑰",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 3.5,
  "reviews": 206,
  "retired": false
 },
 {
  "name": "星靈",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 3.5,
  "reviews": 232,
  "retired": false
 },
 {
  "name": "軍情六處 MI6",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 3.7,
  "reviews": 133,
  "retired": false
 },
 {
  "name": "復活節島",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 3.9,
  "reviews": 156,
  "retired": false
 },
 {
  "name": "福爾摩斯·皇室的寶物",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 3.8,
  "reviews": 153,
  "retired": false
 },
 {
  "name": "巴貝時空工作室",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 3.8,
  "reviews": 153,
  "retired": false
 },
 {
  "name": "羽蛇神的神諭",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 4.4,
  "reviews": 46,
  "retired": false
 },
 {
  "name": "不日上映",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 4.2,
  "reviews": 114,
  "retired": false
 },
 {
  "name": "異世界列車",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 4.2,
  "reviews": 102,
  "retired": false
 },
 {
  "name": "高棉帝國",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 3.9,
  "reviews": 110,
  "retired": false
 },
 {
  "name": "賞金獵人",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 4.2,
  "reviews": 98,
  "retired": false
 },
 {
  "name": "神鈔2",
  "studio": "LOST Taiwan 迷の密失",
  "rating": 4.2,
  "reviews": 97,
  "retired": false
 },
 {
  "name": "黃道追弒",
  "studio": "頭癮創意遊戲",
  "rating": 4.6,
  "reviews": 849,
  "retired": false
 },
 {
  "name": "冥婚",
  "studio": "頭癮創意遊戲",
  "rating": 4.4,
  "reviews": 569,
  "retired": false
 },
 {
  "name": "賭婪尛",
  "studio": "頭癮創意遊戲",
  "rating": 4.5,
  "reviews": 470,
  "retired": false
 },
 {
  "name": "師密處",
  "studio": "頭癮創意遊戲",
  "rating": 4.4,
  "reviews": 462,
  "retired": false
 },
 {
  "name": "富得誰負",
  "studio": "Througher 穿越者",
  "rating": 4.4,
  "reviews": 439,
  "retired": false
 },
 {
  "name": "罪夢真相",
  "studio": "Througher 穿越者",
  "rating": 4.2,
  "reviews": 245,
  "retired": false
 },
 {
  "name": "櫻之雪",
  "studio": "Througher 穿越者",
  "rating": 4.2,
  "reviews": 285,
  "retired": false
 },
 {
  "name": "櫻花暖居",
  "studio": "Througher 穿越者",
  "rating": 4.3,
  "reviews": 617,
  "retired": false
 },
 {
  "name": "夜蒐樓靜",
  "studio": "Througher 穿越者",
  "rating": 4.2,
  "reviews": 438,
  "retired": false
 },
 {
  "name": "醉後一杯",
  "studio": "Througher 穿越者",
  "rating": 4.2,
  "reviews": 479,
  "retired": false
 },
 {
  "name": "黑暗倒影",
  "studio": "Througher 穿越者",
  "rating": 4.3,
  "reviews": 333,
  "retired": false
 },
 {
  "name": "嬰聲",
  "studio": "Througher 穿越者",
  "rating": 4.4,
  "reviews": 86,
  "retired": false
 },
 {
  "name": "約好再見",
  "studio": "Througher 穿越者",
  "rating": 4.4,
  "reviews": 40,
  "retired": false
 },
 {
  "name": "安雅",
  "studio": "夢遊王國",
  "rating": 4.8,
  "reviews": 5784,
  "retired": false
 },
 {
  "name": "咒雨",
  "studio": "夢遊王國",
  "rating": 4.9,
  "reviews": 7189,
  "retired": false
 },
 {
  "name": "INSANE",
  "studio": "夢遊王國",
  "rating": 4.9,
  "reviews": 5547,
  "retired": false
 },
 {
  "name": "玩偶之家 – Dolls’  House",
  "studio": "夢遊王國",
  "rating": 4.9,
  "reviews": 1085,
  "retired": false
 },
 {
  "name": "REVIVER 貝斯傷病中心",
  "studio": "夢遊王國",
  "rating": 4.9,
  "reviews": 1242,
  "retired": false
 },
 {
  "name": "Vicky 宇宙逃脫",
  "studio": "智慧獵人",
  "rating": 4.6,
  "reviews": 1870,
  "retired": false
 },
 {
  "name": "以王之名",
  "studio": "智慧獵人",
  "rating": 4.5,
  "reviews": 1441,
  "retired": false
 },
 {
  "name": "微笑謎藏",
  "studio": "智慧獵人",
  "rating": 4.8,
  "reviews": 2674,
  "retired": false
 },
 {
  "name": "被客人罵爆的我決定要逆天改命",
  "studio": "智慧獵人",
  "rating": 4.8,
  "reviews": 2004,
  "retired": false
 },
 {
  "name": "酬鬼戲",
  "studio": "智慧獵人",
  "rating": 4.7,
  "reviews": 1614,
  "retired": false
 },
 {
  "name": "皮克蒙之書",
  "studio": "智慧獵人",
  "rating": 4.5,
  "reviews": 168,
  "retired": false
 },
 {
  "name": "天方夜譚",
  "studio": "FunLock 放樂工作室",
  "rating": 4.5,
  "reviews": 527,
  "retired": false
 },
 {
  "name": "蜀山",
  "studio": "FunLock 放樂工作室",
  "rating": 4.6,
  "reviews": 591,
  "retired": false
 },
 {
  "name": "感染",
  "studio": "FunLock 放樂工作室",
  "rating": 4.4,
  "reviews": 624,
  "retired": false
 },
 {
  "name": "鄉間小盜",
  "studio": "FunLock 放樂工作室",
  "rating": 4.5,
  "reviews": 540,
  "retired": false
 },
 {
  "name": "稻荷之歌",
  "studio": "FunLock 放樂工作室",
  "rating": 4.5,
  "reviews": 726,
  "retired": false
 },
 {
  "name": "感染II：病變",
  "studio": "FunLock 放樂工作室",
  "rating": 4.4,
  "reviews": 517,
  "retired": false
 },
 {
  "name": "永生劫",
  "studio": "FunLock 放樂工作室",
  "rating": 4.6,
  "reviews": 773,
  "retired": false
 },
 {
  "name": "噬夢",
  "studio": "FunLock 放樂工作室",
  "rating": 4.4,
  "reviews": 475,
  "retired": false
 },
 {
  "name": "幻境奇航II：最終的航道",
  "studio": "FunLock 放樂工作室",
  "rating": 4.6,
  "reviews": 1377,
  "retired": false
 },
 {
  "name": "鎮魂曲：迴憶宅邸",
  "studio": "FunLock 放樂工作室",
  "rating": 4.7,
  "reviews": 1613,
  "retired": false
 },
 {
  "name": "失落魔境：序章",
  "studio": "FunLock 放樂工作室",
  "rating": 4.8,
  "reviews": 1166,
  "retired": false
 },
 {
  "name": "彼岸花－夢返",
  "studio": "FunLock 放樂工作室",
  "rating": 4.6,
  "reviews": 696,
  "retired": false
 },
 {
  "name": "彼岸花－神渡",
  "studio": "FunLock 放樂工作室",
  "rating": 4.7,
  "reviews": 584,
  "retired": false
 },
 {
  "name": "即刻越獄",
  "studio": "Miss GAME",
  "rating": 4.2,
  "reviews": 169,
  "retired": false
 },
 {
  "name": "逃出吸血古堡",
  "studio": "Miss GAME",
  "rating": 4.0,
  "reviews": 863,
  "retired": false
 },
 {
  "name": "觀落陰",
  "studio": "Miss GAME",
  "rating": 4.5,
  "reviews": 1488,
  "retired": false
 },
 {
  "name": "喵境夢遊",
  "studio": "Miss GAME",
  "rating": 4.4,
  "reviews": 986,
  "retired": false
 },
 {
  "name": "法老",
  "studio": "Miss GAME",
  "rating": 4.4,
  "reviews": 867,
  "retired": false
 },
 {
  "name": "捉咪藏",
  "studio": "Miss GAME",
  "rating": 4.6,
  "reviews": 65,
  "retired": false
 },
 {
  "name": "騎士出任務",
  "studio": "Miss GAME",
  "rating": 4.0,
  "reviews": 95,
  "retired": false
 },
 {
  "name": "魔幻午宴",
  "studio": "Miss GAME",
  "rating": 4.5,
  "reviews": 92,
  "retired": false
 },
 {
  "name": "法老之墓",
  "studio": "逃生門工作室",
  "rating": 3.9,
  "reviews": 38,
  "retired": false
 },
 {
  "name": "獄到鬼",
  "studio": "逃生門工作室",
  "rating": 3.8,
  "reviews": 38,
  "retired": false
 },
 {
  "name": "魔幻糖果屋",
  "studio": "逃生門工作室",
  "rating": 4.1,
  "reviews": 36,
  "retired": false
 },
 {
  "name": "惡一學園：丑時三刻",
  "studio": "Escapeholics 密室逃脫 EPIC",
  "rating": 3.6,
  "reviews": 75,
  "retired": true
 },
 {
  "name": "惡一學園：陰樂教室",
  "studio": "Escapeholics 密室逃脫 EPIC",
  "rating": 4.0,
  "reviews": 68,
  "retired": true
 },
 {
  "name": "掘 2.0",
  "studio": "玩笑實驗室 Plab.",
  "rating": 3.9,
  "reviews": 469,
  "retired": false
 },
 {
  "name": "紅花典藏包",
  "studio": "玩笑實驗室 Plab.",
  "rating": 4.1,
  "reviews": 92,
  "retired": false
 },
 {
  "name": "月夜獨嚎",
  "studio": "頂級豬排遊戲工作室",
  "rating": 4.6,
  "reviews": 1323,
  "retired": false
 },
 {
  "name": "鬼靈精怪店",
  "studio": "頂級豬排遊戲工作室",
  "rating": 4.7,
  "reviews": 1238,
  "retired": false
 },
 {
  "name": "鱗屋之中",
  "studio": "頂級豬排遊戲工作室",
  "rating": 4.8,
  "reviews": 3564,
  "retired": false
 },
 {
  "name": "鱗屋之中·惡夢版",
  "studio": "頂級豬排遊戲工作室",
  "rating": 4.7,
  "reviews": 699,
  "retired": false
 },
 {
  "name": "逃脫！疾風的高速追逐",
  "studio": "頂級豬排遊戲工作室",
  "rating": 4.5,
  "reviews": 191,
  "retired": false
 },
 {
  "name": "死神的閣樓",
  "studio": "LOST真人密室逃脫",
  "rating": 4.1,
  "reviews": 314,
  "retired": false
 },
 {
  "name": "蝴蝶谷",
  "studio": "LOST真人密室逃脫",
  "rating": 3.6,
  "reviews": 351,
  "retired": false
 },
 {
  "name": "被神遺棄的女孩",
  "studio": "LOST真人密室逃脫",
  "rating": 4.2,
  "reviews": 648,
  "retired": false
 },
 {
  "name": "迪賽爾街19號",
  "studio": "LOST真人密室逃脫",
  "rating": 3.5,
  "reviews": 262,
  "retired": false
 },
 {
  "name": "暗巷：束縛",
  "studio": "LOST真人密室逃脫",
  "rating": 4.2,
  "reviews": 587,
  "retired": false
 },
 {
  "name": "暗巷：執念",
  "studio": "LOST真人密室逃脫",
  "rating": 4.4,
  "reviews": 508,
  "retired": false
 },
 {
  "name": "暗巷：驟變",
  "studio": "LOST真人密室逃脫",
  "rating": 4.3,
  "reviews": 464,
  "retired": false
 },
 {
  "name": "暗巷：阻咒",
  "studio": "LOST真人密室逃脫",
  "rating": 4.3,
  "reviews": 455,
  "retired": false
 },
 {
  "name": "等我",
  "studio": "LOST真人密室逃脫",
  "rating": 4.7,
  "reviews": 117,
  "retired": false
 },
 {
  "name": "我的美好回憶",
  "studio": "謎因創意工作室",
  "rating": 4.7,
  "reviews": 348,
  "retired": false
 },
 {
  "name": "御醫",
  "studio": "許多門實境解謎",
  "rating": 3.8,
  "reviews": 84,
  "retired": false
 },
 {
  "name": "爆彈拆除班",
  "studio": "許多門實境解謎",
  "rating": 3.5,
  "reviews": 55,
  "retired": false
 },
 {
  "name": "逆轉偵訊室",
  "studio": "許多門實境解謎",
  "rating": 3.3,
  "reviews": 54,
  "retired": false
 },
 {
  "name": "新。俠盜羅賓漢",
  "studio": "許多門實境解謎",
  "rating": 4.2,
  "reviews": 79,
  "retired": false
 },
 {
  "name": "時空殺機 RUSH",
  "studio": "許多門實境解謎",
  "rating": 4.0,
  "reviews": 46,
  "retired": false
 },
 {
  "name": "嗜血病院。改",
  "studio": "許多門實境解謎",
  "rating": 3.4,
  "reviews": 18,
  "retired": false
 },
 {
  "name": "石器時代。改",
  "studio": "許多門實境解謎",
  "rating": 4.1,
  "reviews": 17,
  "retired": false
 },
 {
  "name": "米其林尋兇",
  "studio": "許多門實境解謎",
  "rating": 3.6,
  "reviews": 144,
  "retired": true
 },
 {
  "name": "歌劇名伶事件簿",
  "studio": "許多門實境解謎",
  "rating": 3.7,
  "reviews": 119,
  "retired": true
 },
 {
  "name": "穿越羅馬浴場Lite",
  "studio": "許多門實境解謎",
  "rating": 3.5,
  "reviews": 98,
  "retired": false
 },
 {
  "name": "驅魔",
  "studio": "神話密室脫逃工坊",
  "rating": 4.5,
  "reviews": 579,
  "retired": false
 },
 {
  "name": "碟仙",
  "studio": "神話密室脫逃工坊",
  "rating": 4.4,
  "reviews": 374,
  "retired": true
 },
 {
  "name": "地縛靈",
  "studio": "神話密室脫逃工坊",
  "rating": 4.5,
  "reviews": 308,
  "retired": false
 },
 {
  "name": "魔教至尊的貓",
  "studio": "神話密室脫逃工坊",
  "rating": 4.3,
  "reviews": 331,
  "retired": false
 },
 {
  "name": "鬼仙",
  "studio": "神話密室脫逃工坊",
  "rating": 4.8,
  "reviews": 455,
  "retired": false
 },
 {
  "name": "倖存者",
  "studio": "Loop迴圈工作室",
  "rating": 3.9,
  "reviews": 334,
  "retired": false
 },
 {
  "name": "雙子的懺悔",
  "studio": "Loop迴圈工作室",
  "rating": 3.7,
  "reviews": 313,
  "retired": false
 },
 {
  "name": "獄謀",
  "studio": "Loop迴圈工作室",
  "rating": 3.8,
  "reviews": 422,
  "retired": false
 },
 {
  "name": "娃娃",
  "studio": "Loop迴圈工作室",
  "rating": 4.1,
  "reviews": 438,
  "retired": false
 },
 {
  "name": "厄孕",
  "studio": "Loop迴圈工作室",
  "rating": 4.7,
  "reviews": 185,
  "retired": false
 },
 {
  "name": "玩具驚魂夜",
  "studio": "Loop迴圈工作室",
  "rating": 4.1,
  "reviews": 471,
  "retired": false
 },
 {
  "name": "傘",
  "studio": "Loop迴圈工作室",
  "rating": 4.1,
  "reviews": 684,
  "retired": false
 },
 {
  "name": "嚇水道",
  "studio": "Loop迴圈工作室",
  "rating": 4.2,
  "reviews": 640,
  "retired": false
 },
 {
  "name": "惠貞女子高校",
  "studio": "Loop迴圈工作室",
  "rating": 4.6,
  "reviews": 1224,
  "retired": false
 },
 {
  "name": "頭七",
  "studio": "Loop迴圈工作室",
  "rating": 4.6,
  "reviews": 640,
  "retired": false
 },
 {
  "name": "靈震陰",
  "studio": "Loop迴圈工作室",
  "rating": 4.6,
  "reviews": 537,
  "retired": false
 },
 {
  "name": "DREAMLAND 惡夢之地",
  "studio": "Loop迴圈工作室",
  "rating": 4.6,
  "reviews": 764,
  "retired": false
 },
 {
  "name": "魅妄廟",
  "studio": "Loop迴圈工作室",
  "rating": 4.8,
  "reviews": 684,
  "retired": false
 },
 {
  "name": "不存在的女兒",
  "studio": "Loop迴圈工作室",
  "rating": 4.8,
  "reviews": 5,
  "retired": false
 },
 {
  "name": "杰佩多先生",
  "studio": "Loop迴圈工作室",
  "rating": 5.0,
  "reviews": 1,
  "retired": false
 },
 {
  "name": "這是AI做的密室",
  "studio": "Loop迴圈工作室",
  "rating": 5.0,
  "reviews": 1,
  "retired": false
 },
 {
  "name": "True戀",
  "studio": "AngeLost真人實境密室",
  "rating": 4.3,
  "reviews": 218,
  "retired": false
 },
 {
  "name": "1407 巴爾飯店",
  "studio": "AngeLost真人實境密室",
  "rating": 4.5,
  "reviews": 665,
  "retired": false
 },
 {
  "name": "陰宅打卡",
  "studio": "AngeLost真人實境密室",
  "rating": 4.5,
  "reviews": 436,
  "retired": false
 },
 {
  "name": "末日浩劫",
  "studio": "AngeLost真人實境密室",
  "rating": 4.5,
  "reviews": 328,
  "retired": false
 },
 {
  "name": "冒險王",
  "studio": "哇沙謎創意工作室",
  "rating": 4.9,
  "reviews": 3122,
  "retired": false
 },
 {
  "name": "時光列車",
  "studio": "哇沙謎創意工作室",
  "rating": 4.9,
  "reviews": 1430,
  "retired": false
 },
 {
  "name": "秘令",
  "studio": "哇沙謎創意工作室",
  "rating": 4.7,
  "reviews": 1807,
  "retired": false
 },
 {
  "name": "瑪莉控",
  "studio": "哇沙謎創意工作室",
  "rating": 4.8,
  "reviews": 1457,
  "retired": false
 },
 {
  "name": "秘令2 三劍客的逆襲",
  "studio": "哇沙謎創意工作室",
  "rating": 4.8,
  "reviews": 1731,
  "retired": false
 },
 {
  "name": "熊熊危機",
  "studio": "哇沙謎創意工作室",
  "rating": 4.8,
  "reviews": 1532,
  "retired": false
 },
 {
  "name": "川太郎",
  "studio": "哇沙謎創意工作室",
  "rating": 4.8,
  "reviews": 1291,
  "retired": false
 },
 {
  "name": "古墓秘笈",
  "studio": "麗寶樂園密室逃脫",
  "rating": 3.1,
  "reviews": 16,
  "retired": false
 },
 {
  "name": "重返現場",
  "studio": "麗寶樂園密室逃脫",
  "rating": 2.5,
  "reviews": 32,
  "retired": false
 },
 {
  "name": "紫禁城驚魂記",
  "studio": "麗寶樂園密室逃脫",
  "rating": 2.7,
  "reviews": 35,
  "retired": false
 },
 {
  "name": "亞特蘭提斯",
  "studio": "麗寶樂園密室逃脫",
  "rating": 3.3,
  "reviews": 44,
  "retired": false
 },
 {
  "name": "奪命電梯",
  "studio": "麗寶樂園密室逃脫",
  "rating": 2.7,
  "reviews": 65,
  "retired": false
 },
 {
  "name": "龍門客棧",
  "studio": "麗寶樂園密室逃脫",
  "rating": 3.4,
  "reviews": 17,
  "retired": false
 },
 {
  "name": "加勒比海寶藏",
  "studio": "麗寶樂園密室逃脫",
  "rating": 3.0,
  "reviews": 29,
  "retired": false
 },
 {
  "name": "生化危機",
  "studio": "麗寶樂園密室逃脫",
  "rating": 2.6,
  "reviews": 22,
  "retired": false
 },
 {
  "name": "冰山逃脫",
  "studio": "麗寶樂園密室逃脫",
  "rating": 3.2,
  "reviews": 12,
  "retired": false
 },
 {
  "name": "X伯爵的委託",
  "studio": "神不在場實境遊戲",
  "rating": 4.5,
  "reviews": 612,
  "retired": true
 },
 {
  "name": "莎士比亞的邀請",
  "studio": "神不在場實境遊戲",
  "rating": 4.5,
  "reviews": 1581,
  "retired": true
 },
 {
  "name": "失落的隕石神殿",
  "studio": "神不在場實境遊戲",
  "rating": 4.6,
  "reviews": 593,
  "retired": false
 },
 {
  "name": "浮士德家的後院",
  "studio": "神不在場實境遊戲",
  "rating": 4.4,
  "reviews": 613,
  "retired": true
 },
 {
  "name": "森林的哀嚎",
  "studio": "神不在場實境遊戲",
  "rating": 4.6,
  "reviews": 432,
  "retired": false
 },
 {
  "name": "翻箱盜櫃-上鎖的靈感",
  "studio": "神不在場實境遊戲",
  "rating": 4.6,
  "reviews": 790,
  "retired": true
 },
 {
  "name": "勇者鬥惡髏",
  "studio": "神不在場實境遊戲",
  "rating": 4.1,
  "reviews": 297,
  "retired": false
 },
 {
  "name": "重返糖果屋",
  "studio": "神不在場實境遊戲",
  "rating": 4.6,
  "reviews": 579,
  "retired": false
 },
 {
  "name": "往生錄",
  "studio": "神不在場實境遊戲",
  "rating": 4.7,
  "reviews": 79,
  "retired": false
 },
 {
  "name": "魔法練習生",
  "studio": "逃出香港",
  "rating": 4.7,
  "reviews": 91,
  "retired": false
 },
 {
  "name": "生存之戰",
  "studio": "逃出香港",
  "rating": 4.6,
  "reviews": 29,
  "retired": false
 },
 {
  "name": "突然收到引路人事務所任務的我",
  "studio": "逃出香港",
  "rating": 3.8,
  "reviews": 18,
  "retired": false
 },
 {
  "name": "威廉泰爾2-毀滅與重生",
  "studio": "CANPASS密室逃脫",
  "rating": 4.7,
  "reviews": 391,
  "retired": false
 },
 {
  "name": "持碑天兵",
  "studio": "爆炸先生密室逃脫工作室",
  "rating": 4.1,
  "reviews": 88,
  "retired": false
 },
 {
  "name": "噩夢首部曲-記憶牢籠",
  "studio": "爆炸先生密室逃脫工作室",
  "rating": 4.3,
  "reviews": 226,
  "retired": false
 },
 {
  "name": "玩具總動員",
  "studio": "爆炸先生密室逃脫工作室",
  "rating": 4.1,
  "reviews": 185,
  "retired": false
 },
 {
  "name": "越南大戰",
  "studio": "爆炸先生密室逃脫工作室",
  "rating": 4.1,
  "reviews": 158,
  "retired": false
 },
 {
  "name": "噬魂森靈 奪命樹海",
  "studio": "爆炸先生密室逃脫工作室",
  "rating": 4.2,
  "reviews": 175,
  "retired": false
 },
 {
  "name": "噩夢二部曲 戰慄空間",
  "studio": "爆炸先生密室逃脫工作室",
  "rating": 4.3,
  "reviews": 155,
  "retired": false
 },
 {
  "name": "時空裂縫之１４７號入口",
  "studio": "獵時者遊戲工作室",
  "rating": 3.5,
  "reviews": 80,
  "retired": false
 },
 {
  "name": "時空幻域",
  "studio": "獵時者遊戲工作室",
  "rating": 3.2,
  "reviews": 68,
  "retired": false
 },
 {
  "name": "魔術盜徒之時契密約",
  "studio": "獵時者遊戲工作室",
  "rating": 3.8,
  "reviews": 75,
  "retired": false
 },
 {
  "name": "跨越時空的遺產",
  "studio": "夢罟密室逃脫",
  "rating": 4.4,
  "reviews": 488,
  "retired": false
 },
 {
  "name": "羅莎初章",
  "studio": "夢罟密室逃脫",
  "rating": 4.3,
  "reviews": 471,
  "retired": false
 },
 {
  "name": "枯愛",
  "studio": "夢罟密室逃脫",
  "rating": 4.1,
  "reviews": 436,
  "retired": false
 },
 {
  "name": "威廉泰爾2-毀滅與重生",
  "studio": "夢罟密室逃脫",
  "rating": 4.7,
  "reviews": 391,
  "retired": false
 },
 {
  "name": "小偷培訓班",
  "studio": "夢罟密室逃脫",
  "rating": 4.6,
  "reviews": 504,
  "retired": false
 },
 {
  "name": "符藝思盒",
  "studio": "夢罟密室逃脫",
  "rating": 4.3,
  "reviews": 455,
  "retired": false
 },
 {
  "name": "告別式",
  "studio": "夢罟密室逃脫",
  "rating": 4.1,
  "reviews": 40,
  "retired": true
 },
 {
  "name": "尋貓啟事",
  "studio": "夢罟密室逃脫",
  "rating": 4.4,
  "reviews": 407,
  "retired": false
 },
 {
  "name": "偵探小羅莎",
  "studio": "夢罟密室逃脫",
  "rating": 4.5,
  "reviews": 343,
  "retired": false
 },
 {
  "name": "見習無常",
  "studio": "夢罟密室逃脫",
  "rating": 4.3,
  "reviews": 335,
  "retired": false
 },
 {
  "name": "鄉味",
  "studio": "夢罟密室逃脫",
  "rating": 4.5,
  "reviews": 293,
  "retired": false
 },
 {
  "name": "轟！烘！哄！",
  "studio": "夢罟密室逃脫",
  "rating": 4.3,
  "reviews": 159,
  "retired": false
 },
 {
  "name": "惡一學園：丑時三刻",
  "studio": "夢罟密室逃脫",
  "rating": 4.0,
  "reviews": 57,
  "retired": false
 },
 {
  "name": "惡一學園：陰樂教室",
  "studio": "夢罟密室逃脫",
  "rating": 4.0,
  "reviews": 57,
  "retired": false
 },
 {
  "name": "喵喵偵探社",
  "studio": "夢罟密室逃脫",
  "rating": 4.6,
  "reviews": 36,
  "retired": false
 },
 {
  "name": "哇！愛情海！",
  "studio": "夢罟密室逃脫",
  "rating": 4.6,
  "reviews": 30,
  "retired": false
 },
 {
  "name": "良辰吉時",
  "studio": "夢罟密室逃脫",
  "rating": 4.1,
  "reviews": 28,
  "retired": false
 },
 {
  "name": "寶來逗遊包",
  "studio": "夢罟密室逃脫",
  "rating": 4.4,
  "reviews": 12,
  "retired": false
 },
 {
  "name": "花見小路",
  "studio": "梅林的鬍子遊戲工作室",
  "rating": 4.7,
  "reviews": 513,
  "retired": false
 },
 {
  "name": "鬼不語",
  "studio": "山裏工作室",
  "rating": 4.9,
  "reviews": 388,
  "retired": false
 },
 {
  "name": "誕生",
  "studio": "百室達密室脫逃工作室",
  "rating": 4.9,
  "reviews": 692,
  "retired": false
 },
 {
  "name": "畫屍",
  "studio": "X ROOM工作室",
  "rating": 4.9,
  "reviews": 201,
  "retired": false
 },
 {
  "name": "森林之心",
  "studio": "Escer異世客密室逃脫工作室",
  "rating": 4.2,
  "reviews": 603,
  "retired": false
 },
 {
  "name": "霸王",
  "studio": "Escer異世客密室逃脫工作室",
  "rating": 4.1,
  "reviews": 500,
  "retired": false
 },
 {
  "name": "審判者",
  "studio": "Escer異世客密室逃脫工作室",
  "rating": 4.1,
  "reviews": 564,
  "retired": false
 },
 {
  "name": "盜義有道",
  "studio": "Escer異世客密室逃脫工作室",
  "rating": 4.3,
  "reviews": 541,
  "retired": false
 },
 {
  "name": "小小鎮",
  "studio": "Escer異世客密室逃脫工作室",
  "rating": 4.3,
  "reviews": 685,
  "retired": false
 },
 {
  "name": "是不是勇者",
  "studio": "Escer異世客密室逃脫工作室",
  "rating": 4.5,
  "reviews": 812,
  "retired": false
 },
 {
  "name": "邪咒曲",
  "studio": "Escer異世客密室逃脫工作室",
  "rating": 4.4,
  "reviews": 521,
  "retired": false
 },
 {
  "name": "獄門神社",
  "studio": "Escer異世客密室逃脫工作室",
  "rating": 4.9,
  "reviews": 1639,
  "retired": false
 },
 {
  "name": "弗瑞克樂園",
  "studio": "Escer異世客密室逃脫工作室",
  "rating": 4.4,
  "reviews": 523,
  "retired": false
 },
 {
  "name": "輪迴",
  "studio": "Escer異世客密室逃脫工作室",
  "rating": 4.4,
  "reviews": 472,
  "retired": false
 },
 {
  "name": "窒愛",
  "studio": "Escer異世客密室逃脫工作室",
  "rating": 4.2,
  "reviews": 434,
  "retired": false
 },
 {
  "name": "詭鄰驚怪",
  "studio": "Escer異世客密室逃脫工作室",
  "rating": 4.5,
  "reviews": 432,
  "retired": false
 },
 {
  "name": "暗影潛行",
  "studio": "Escer異世客密室逃脫工作室",
  "rating": 4.9,
  "reviews": 1616,
  "retired": false
 },
 {
  "name": "木柵欄裡的祕密",
  "studio": "城市尋寶｜城市謎案",
  "rating": 4.4,
  "reviews": 514,
  "retired": false
 },
 {
  "name": "捷運踩地雷",
  "studio": "城市尋寶｜城市謎案",
  "rating": 4.4,
  "reviews": 360,
  "retired": false
 },
 {
  "name": "炙力測驗",
  "studio": "城市尋寶｜城市謎案",
  "rating": 4.4,
  "reviews": 199,
  "retired": false
 },
 {
  "name": "北城清涼記",
  "studio": "城市尋寶｜城市謎案",
  "rating": 4.3,
  "reviews": 238,
  "retired": false
 },
 {
  "name": "富饒之埕",
  "studio": "城市尋寶｜城市謎案",
  "rating": 4.6,
  "reviews": 146,
  "retired": false
 },
 {
  "name": "艋舺生存遊戲",
  "studio": "城市尋寶｜城市謎案",
  "rating": 4.7,
  "reviews": 97,
  "retired": false
 },
 {
  "name": "水火Battle",
  "studio": "城市尋寶｜城市謎案",
  "rating": 4.8,
  "reviews": 18,
  "retired": false
 },
 {
  "name": "串城流浪記",
  "studio": "城市尋寶｜城市謎案",
  "rating": 4.5,
  "reviews": 303,
  "retired": false
 },
 {
  "name": "日落橋頭",
  "studio": "城市尋寶｜城市謎案",
  "rating": 4.3,
  "reviews": 70,
  "retired": false
 },
 {
  "name": "波克熊的大稻埕不思議冒險",
  "studio": "玩轉城市",
  "rating": 4.1,
  "reviews": 118,
  "retired": false
 },
 {
  "name": "波克熊的北門不思議冒險",
  "studio": "玩轉城市",
  "rating": 4.3,
  "reviews": 82,
  "retired": false
 },
 {
  "name": "Metro Game 昨日列車",
  "studio": "玩轉城市",
  "rating": 4.1,
  "reviews": 102,
  "retired": false
 },
 {
  "name": "波克熊的信義超幻想冒險",
  "studio": "玩轉城市",
  "rating": 3.8,
  "reviews": 53,
  "retired": false
 },
 {
  "name": "波克熊的臺中不思議冒險",
  "studio": "玩轉城市",
  "rating": 4.4,
  "reviews": 68,
  "retired": false
 },
 {
  "name": "回憶交換所駁二",
  "studio": "玩轉城市",
  "rating": 4.0,
  "reviews": 54,
  "retired": false
 },
 {
  "name": "諾亞計畫",
  "studio": "聚樂邦 Clubon",
  "rating": 4.4,
  "reviews": 173,
  "retired": false
 },
 {
  "name": "南村邂逅中",
  "studio": "聚樂邦 Clubon",
  "rating": 4.3,
  "reviews": 55,
  "retired": false
 },
 {
  "name": "模仿犯：誰是諾拉",
  "studio": "聚樂邦 Clubon",
  "rating": 4.5,
  "reviews": 81,
  "retired": false
 },
 {
  "name": "侵門．他．who?",
  "studio": "聚樂邦 Clubon",
  "rating": 4.8,
  "reviews": 64,
  "retired": false
 },
 {
  "name": "達克比勇闖海洋風暴",
  "studio": "聚樂邦 Clubon",
  "rating": 4.5,
  "reviews": 15,
  "retired": false
 },
 {
  "name": "屋與角：埕封的記憶",
  "studio": "聚樂邦 Clubon",
  "rating": 4.1,
  "reviews": 19,
  "retired": false
 },
 {
  "name": "童ㄏㄨㄚ、",
  "studio": "說故事工作室",
  "rating": 4.4,
  "reviews": 752,
  "retired": false
 },
 {
  "name": "交替",
  "studio": "說故事工作室",
  "rating": 4.4,
  "reviews": 642,
  "retired": false
 },
 {
  "name": "交替（競賽版）",
  "studio": "說故事工作室",
  "rating": 4.6,
  "reviews": 200,
  "retired": false
 },
 {
  "name": "童ㄏㄨㄚ、（新手體驗版）",
  "studio": "說故事工作室",
  "rating": 4.5,
  "reviews": 61,
  "retired": false
 },
 {
  "name": "解鑰",
  "studio": "說故事工作室",
  "rating": 4.1,
  "reviews": 622,
  "retired": false
 },
 {
  "name": "封鎖",
  "studio": "說故事工作室",
  "rating": 4.3,
  "reviews": 504,
  "retired": false
 },
 {
  "name": "布蘭古堡I 疑雲",
  "studio": "說故事工作室",
  "rating": 4.3,
  "reviews": 732,
  "retired": false
 },
 {
  "name": "布蘭古堡II 鬼影",
  "studio": "說故事工作室",
  "rating": 4.3,
  "reviews": 621,
  "retired": false
 },
 {
  "name": "逃出閻王殿",
  "studio": "說故事工作室",
  "rating": 4.5,
  "reviews": 716,
  "retired": false
 },
 {
  "name": "民雄門市",
  "studio": "說故事工作室",
  "rating": 4.7,
  "reviews": 836,
  "retired": false
 },
 {
  "name": "蛤?",
  "studio": "說故事工作室",
  "rating": 4.8,
  "reviews": 549,
  "retired": false
 },
 {
  "name": "絕命旅舍",
  "studio": "Mystoto Escape Games 密室逃脫",
  "rating": 4.6,
  "reviews": 674,
  "retired": false
 },
 {
  "name": "嬰魂嚇水道",
  "studio": "Mystoto Escape Games 密室逃脫",
  "rating": 4.6,
  "reviews": 618,
  "retired": false
 },
 {
  "name": "異形覆沒",
  "studio": "Mystoto Escape Games 密室逃脫",
  "rating": 4.7,
  "reviews": 884,
  "retired": false
 },
 {
  "name": "法老謎城：是誰摸我屁股",
  "studio": "Mystoto Escape Games 密室逃脫",
  "rating": 4.8,
  "reviews": 727,
  "retired": false
 },
 {
  "name": "奪魂獄：滑進焚化爐",
  "studio": "Mystoto Escape Games 密室逃脫",
  "rating": 4.8,
  "reviews": 422,
  "retired": false
 }
];
