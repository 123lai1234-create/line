// Static network fallback for TMRT / KLRT.
// Source: official open data (Taichung City open data platform TMRT station
// dataset; station names/codes cross-checked against operator publications,
// coordinates via Wikidata). TDX is always preferred; this fills in only when
// TDX returns nothing for the operator (its shared quota starves TMRT/KLRT
// almost every round). LiveBoard is never synthesized here.
export const METRO_STATIC_FALLBACK: Record<string, { stations: unknown[]; stationOfLine: unknown[]; lines: unknown[] }> = {
 "TMRT": {
  "stations": [
   {
    "StationID": "103a",
    "StationName": {
     "Zh_tw": "北屯總站",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.189138888,
     "PositionLon": 120.708638888
    }
   },
   {
    "StationID": "103",
    "StationName": {
     "Zh_tw": "舊社",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.18222222,
     "PositionLon": 120.70638889
    }
   },
   {
    "StationID": "104",
    "StationName": {
     "Zh_tw": "松竹",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.18072222,
     "PositionLon": 120.70144444
    }
   },
   {
    "StationID": "105",
    "StationName": {
     "Zh_tw": "四維國小",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.17111111,
     "PositionLon": 120.69333333
    }
   },
   {
    "StationID": "106",
    "StationName": {
     "Zh_tw": "文心崇德",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.17222222,
     "PositionLon": 120.685
    }
   },
   {
    "StationID": "107",
    "StationName": {
     "Zh_tw": "文心中清",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.17333333,
     "PositionLon": 120.67055556
    }
   },
   {
    "StationID": "108",
    "StationName": {
     "Zh_tw": "文華高中",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.17138889,
     "PositionLon": 120.66055556
    }
   },
   {
    "StationID": "109",
    "StationName": {
     "Zh_tw": "文心櫻花",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.1675,
     "PositionLon": 120.65388889
    }
   },
   {
    "StationID": "110",
    "StationName": {
     "Zh_tw": "市政府",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.16222222,
     "PositionLon": 120.64944444
    }
   },
   {
    "StationID": "111",
    "StationName": {
     "Zh_tw": "水安宮",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.15305556,
     "PositionLon": 120.64666667
    }
   },
   {
    "StationID": "112",
    "StationName": {
     "Zh_tw": "文心森林公園",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.14500046,
     "PositionLon": 120.64666748
    }
   },
   {
    "StationID": "113",
    "StationName": {
     "Zh_tw": "南屯",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.14027786,
     "PositionLon": 120.64666748
    }
   },
   {
    "StationID": "114",
    "StationName": {
     "Zh_tw": "豐樂公園",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.1325,
     "PositionLon": 120.64638889
    }
   },
   {
    "StationID": "115",
    "StationName": {
     "Zh_tw": "大慶",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.118947,
     "PositionLon": 120.647317
    }
   },
   {
    "StationID": "116",
    "StationName": {
     "Zh_tw": "九張犁",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.11444444,
     "PositionLon": 120.64138889
    }
   },
   {
    "StationID": "117",
    "StationName": {
     "Zh_tw": "九德",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.11111111,
     "PositionLon": 120.63444444
    }
   },
   {
    "StationID": "118",
    "StationName": {
     "Zh_tw": "烏日",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.108828,
     "PositionLon": 120.625032
    }
   },
   {
    "StationID": "119",
    "StationName": {
     "Zh_tw": "高鐵台中",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 24.110103,
     "PositionLon": 120.614252
    }
   }
  ],
  "stationOfLine": [
   {
    "LineID": "G",
    "LineName": {
     "Zh_tw": "綠線",
     "En": ""
    },
    "Stations": [
     {
      "StationID": "103a",
      "Sequence": 1
     },
     {
      "StationID": "103",
      "Sequence": 2
     },
     {
      "StationID": "104",
      "Sequence": 3
     },
     {
      "StationID": "105",
      "Sequence": 4
     },
     {
      "StationID": "106",
      "Sequence": 5
     },
     {
      "StationID": "107",
      "Sequence": 6
     },
     {
      "StationID": "108",
      "Sequence": 7
     },
     {
      "StationID": "109",
      "Sequence": 8
     },
     {
      "StationID": "110",
      "Sequence": 9
     },
     {
      "StationID": "111",
      "Sequence": 10
     },
     {
      "StationID": "112",
      "Sequence": 11
     },
     {
      "StationID": "113",
      "Sequence": 12
     },
     {
      "StationID": "114",
      "Sequence": 13
     },
     {
      "StationID": "115",
      "Sequence": 14
     },
     {
      "StationID": "116",
      "Sequence": 15
     },
     {
      "StationID": "117",
      "Sequence": 16
     },
     {
      "StationID": "118",
      "Sequence": 17
     },
     {
      "StationID": "119",
      "Sequence": 18
     }
    ]
   }
  ],
  "lines": [
   {
    "LineID": "G",
    "LineName": {
     "Zh_tw": "綠線",
     "En": ""
    },
    "LineColor": "#65B03A"
   }
  ]
 },
 "KLRT": {
  "stations": [
   {
    "StationID": "C1",
    "StationName": {
     "Zh_tw": "籬仔內",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.604713,
     "PositionLon": 120.32465
    }
   },
   {
    "StationID": "C2",
    "StationName": {
     "Zh_tw": "凱旋瑞田",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.599171,
     "PositionLon": 120.319388
    }
   },
   {
    "StationID": "C3",
    "StationName": {
     "Zh_tw": "前鎮之星",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.5955,
     "PositionLon": 120.315
    }
   },
   {
    "StationID": "C4",
    "StationName": {
     "Zh_tw": "凱旋中華",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.59363,
     "PositionLon": 120.31052
    }
   },
   {
    "StationID": "C5",
    "StationName": {
     "Zh_tw": "夢時代",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.595248,
     "PositionLon": 120.304888
    }
   },
   {
    "StationID": "C6",
    "StationName": {
     "Zh_tw": "經貿園區",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.600972,
     "PositionLon": 120.302633
    }
   },
   {
    "StationID": "C7",
    "StationName": {
     "Zh_tw": "軟體園區",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.605442,
     "PositionLon": 120.300916
    }
   },
   {
    "StationID": "C8",
    "StationName": {
     "Zh_tw": "高雄展覽館",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.610003,
     "PositionLon": 120.297732
    }
   },
   {
    "StationID": "C9",
    "StationName": {
     "Zh_tw": "旅運中心",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.6115988,
     "PositionLon": 120.2933561
    }
   },
   {
    "StationID": "C10",
    "StationName": {
     "Zh_tw": "光榮碼頭",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.616649,
     "PositionLon": 120.293121
    }
   },
   {
    "StationID": "C11",
    "StationName": {
     "Zh_tw": "真愛碼頭",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.619256,
     "PositionLon": 120.289421
    }
   },
   {
    "StationID": "C12",
    "StationName": {
     "Zh_tw": "駁二大義",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.6185409,
     "PositionLon": 120.2840973
    }
   },
   {
    "StationID": "C13",
    "StationName": {
     "Zh_tw": "駁二蓬萊",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.6204734,
     "PositionLon": 120.2798187
    }
   },
   {
    "StationID": "C14",
    "StationName": {
     "Zh_tw": "哈瑪星",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.621553,
     "PositionLon": 120.275613
    }
   },
   {
    "StationID": "C15",
    "StationName": {
     "Zh_tw": "壽山公園",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.6265203,
     "PositionLon": 120.2786911
    }
   },
   {
    "StationID": "C16",
    "StationName": {
     "Zh_tw": "文武聖殿",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.629428055,
     "PositionLon": 120.280621111
    }
   },
   {
    "StationID": "C17",
    "StationName": {
     "Zh_tw": "鼓山區公所",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.636183888,
     "PositionLon": 120.282525
    }
   },
   {
    "StationID": "C18",
    "StationName": {
     "Zh_tw": "鼓山",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.6428,
     "PositionLon": 120.281
    }
   },
   {
    "StationID": "C19",
    "StationName": {
     "Zh_tw": "馬卡道",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.647055555,
     "PositionLon": 120.281388888
    }
   },
   {
    "StationID": "C20",
    "StationName": {
     "Zh_tw": "臺鐵美術館",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.6525978,
     "PositionLon": 120.281477
    }
   },
   {
    "StationID": "C21A",
    "StationName": {
     "Zh_tw": "內惟藝術中心",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.654897539,
     "PositionLon": 120.282208305
    }
   },
   {
    "StationID": "C21",
    "StationName": {
     "Zh_tw": "美術館",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.655083,
     "PositionLon": 120.287194
    }
   },
   {
    "StationID": "C22",
    "StationName": {
     "Zh_tw": "聯合醫院",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.654833,
     "PositionLon": 120.291194
    }
   },
   {
    "StationID": "C23",
    "StationName": {
     "Zh_tw": "龍華國小",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.65444,
     "PositionLon": 120.2951
    }
   },
   {
    "StationID": "C24",
    "StationName": {
     "Zh_tw": "愛河之心",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.656164,
     "PositionLon": 120.303245
    }
   },
   {
    "StationID": "C25",
    "StationName": {
     "Zh_tw": "新上國小",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.65667,
     "PositionLon": 120.308826
    }
   },
   {
    "StationID": "C26",
    "StationName": {
     "Zh_tw": "大順民族",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.65561,
     "PositionLon": 120.31497
    }
   },
   {
    "StationID": "C27",
    "StationName": {
     "Zh_tw": "灣仔內",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.6535,
     "PositionLon": 120.3189
    }
   },
   {
    "StationID": "C28",
    "StationName": {
     "Zh_tw": "高雄高工",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.649801,
     "PositionLon": 120.32416
    }
   },
   {
    "StationID": "C29",
    "StationName": {
     "Zh_tw": "樹德家商",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.64412,
     "PositionLon": 120.32624
    }
   },
   {
    "StationID": "C30",
    "StationName": {
     "Zh_tw": "科工館",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.6369,
     "PositionLon": 120.327
    }
   },
   {
    "StationID": "C31",
    "StationName": {
     "Zh_tw": "聖功醫院",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.632851,
     "PositionLon": 120.32561
    }
   },
   {
    "StationID": "C32",
    "StationName": {
     "Zh_tw": "凱旋公園",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.62925,
     "PositionLon": 120.322694444
    }
   },
   {
    "StationID": "C33",
    "StationName": {
     "Zh_tw": "衛生局",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.625194444,
     "PositionLon": 120.323666666
    }
   },
   {
    "StationID": "C34",
    "StationName": {
     "Zh_tw": "五權國小",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.620728,
     "PositionLon": 120.325306
    }
   },
   {
    "StationID": "C35",
    "StationName": {
     "Zh_tw": "凱旋武昌",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.617264,
     "PositionLon": 120.326665
    }
   },
   {
    "StationID": "C36",
    "StationName": {
     "Zh_tw": "凱旋二聖",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.611845,
     "PositionLon": 120.326958
    }
   },
   {
    "StationID": "C37",
    "StationName": {
     "Zh_tw": "輕軌機廠",
     "En": ""
    },
    "StationPosition": {
     "PositionLat": 22.6086086,
     "PositionLon": 120.3256851
    }
   }
  ],
  "stationOfLine": [
   {
    "LineID": "C",
    "LineName": {
     "Zh_tw": "環狀輕軌",
     "En": ""
    },
    "Stations": [
     {
      "StationID": "C1",
      "Sequence": 1
     },
     {
      "StationID": "C2",
      "Sequence": 2
     },
     {
      "StationID": "C3",
      "Sequence": 3
     },
     {
      "StationID": "C4",
      "Sequence": 4
     },
     {
      "StationID": "C5",
      "Sequence": 5
     },
     {
      "StationID": "C6",
      "Sequence": 6
     },
     {
      "StationID": "C7",
      "Sequence": 7
     },
     {
      "StationID": "C8",
      "Sequence": 8
     },
     {
      "StationID": "C9",
      "Sequence": 9
     },
     {
      "StationID": "C10",
      "Sequence": 10
     },
     {
      "StationID": "C11",
      "Sequence": 11
     },
     {
      "StationID": "C12",
      "Sequence": 12
     },
     {
      "StationID": "C13",
      "Sequence": 13
     },
     {
      "StationID": "C14",
      "Sequence": 14
     },
     {
      "StationID": "C15",
      "Sequence": 15
     },
     {
      "StationID": "C16",
      "Sequence": 16
     },
     {
      "StationID": "C17",
      "Sequence": 17
     },
     {
      "StationID": "C18",
      "Sequence": 18
     },
     {
      "StationID": "C19",
      "Sequence": 19
     },
     {
      "StationID": "C20",
      "Sequence": 20
     },
     {
      "StationID": "C21A",
      "Sequence": 21
     },
     {
      "StationID": "C21",
      "Sequence": 22
     },
     {
      "StationID": "C22",
      "Sequence": 23
     },
     {
      "StationID": "C23",
      "Sequence": 24
     },
     {
      "StationID": "C24",
      "Sequence": 25
     },
     {
      "StationID": "C25",
      "Sequence": 26
     },
     {
      "StationID": "C26",
      "Sequence": 27
     },
     {
      "StationID": "C27",
      "Sequence": 28
     },
     {
      "StationID": "C28",
      "Sequence": 29
     },
     {
      "StationID": "C29",
      "Sequence": 30
     },
     {
      "StationID": "C30",
      "Sequence": 31
     },
     {
      "StationID": "C31",
      "Sequence": 32
     },
     {
      "StationID": "C32",
      "Sequence": 33
     },
     {
      "StationID": "C33",
      "Sequence": 34
     },
     {
      "StationID": "C34",
      "Sequence": 35
     },
     {
      "StationID": "C35",
      "Sequence": 36
     },
     {
      "StationID": "C36",
      "Sequence": 37
     },
     {
      "StationID": "C37",
      "Sequence": 38
     }
    ]
   }
  ],
  "lines": [
   {
    "LineID": "C",
    "LineName": {
     "Zh_tw": "環狀輕軌",
     "En": ""
    },
    "LineColor": "#8DC63F"
   }
  ]
 }
};
