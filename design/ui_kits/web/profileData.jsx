/* global React */
const { useState } = React;

/* ===========================================================
   DATA — Margaret O'Sullivan (sample)
   =========================================================== */
const PERSON = {
  id: "p-mo-1894",
  given: "Margaret",
  surname: "O'Sullivan",
  maiden: "Walsh",
  initials: "MO",
  tone: "amber",
  rel: "great-grandmother",
  birth: { date: "12 Mar 1894", place: "Skibbereen, Co. Cork, Ireland" },
  death: { date: "8 Nov 1972", place: "Boston, Massachusetts, USA" },
  ageAtDeath: 78,
  verified: true,
  favorited: true,
  portraitTone: "amber",
};

const FACTS = [
  { id: "f1",  year: 1894, age: 0,  type: "Birth",          value: "12 Mar 1894",                  loc: "Skibbereen, Co. Cork, Ireland", sources: ["s1","s3"], owned: true },
  { id: "f2",  year: 1894, age: 0,  type: "Baptism",        value: "Roman Catholic · 19 Mar 1894", loc: "St Patrick's, Skibbereen",      sources: ["s3"],     owned: true },
  { id: "f3",  year: 1896, age: 2,  type: "Birth of brother", value: "Thomas Walsh",               loc: "Skibbereen, Co. Cork",          sources: [],         owned: false },
  { id: "f4",  year: 1901, age: 7,  type: "Residence",      value: "Census of Ireland",            loc: "North Street, Skibbereen",      sources: ["s2"],     owned: true },
  { id: "f5",  year: 1911, age: 17, type: "Residence",      value: "Census of Ireland",            loc: "Skibbereen, Cork West",         sources: ["s2"],     owned: true },
  { id: "f6",  year: 1914, age: 20, type: "Emigration",     value: "S.S. Cymric → New York",       loc: "Queenstown → Ellis Island",     sources: ["s4"],     owned: true, gated: true },
  { id: "f7",  year: 1916, age: 22, type: "Marriage",       value: "James Kelleher",               loc: "Boston, Massachusetts",         sources: ["s1","s5"], owned: true },
  { id: "f8",  year: 1918, age: 24, type: "Birth of child", value: "Catherine Kelleher",           loc: "Boston, MA",                    sources: [],         owned: false },
  { id: "f9",  year: 1921, age: 27, type: "Birth of child", value: "Patrick Kelleher",             loc: "Boston, MA",                    sources: [],         owned: false },
  { id: "f10", year: 1930, age: 36, type: "Residence",      value: "U.S. Federal Census",          loc: "Dorchester, Suffolk, MA",       sources: ["s2"],     owned: true },
  { id: "f11", year: 1939, age: 45, type: "Death of father",value: "Daniel Walsh",                 loc: "Skibbereen, Cork",              sources: [],         owned: false },
  { id: "f12", year: 1956, age: 62, type: "Death of spouse",value: "James Kelleher",               loc: "Boston, MA",                    sources: ["s5"],     owned: false },
  { id: "f13", year: 1972, age: 78, type: "Death",          value: "8 Nov 1972",                   loc: "Boston, Massachusetts",         sources: ["s5"],     owned: true },
];

const SOURCES = [
  { id: "s1", title: "Massachusetts Marriage Records, 1916", collection: "Massachusetts Vital Records", thumb: "marriage", linked: ["f7"] },
  { id: "s2", title: "U.S. Federal Census, 1930", collection: "U.S. Census Bureau",                   thumb: "census",   linked: ["f4","f5","f10"] },
  { id: "s3", title: "Catholic Parish Registers — Skibbereen", collection: "Diocese of Cork & Ross",  thumb: "parish",   linked: ["f1","f2"] },
  { id: "s4", title: "New York Passenger Lists, 1914",       collection: "Ellis Island Records",      thumb: "ship",     linked: ["f6"] },
  { id: "s5", title: "Massachusetts Death Index, 1972",      collection: "Massachusetts Vital Records", thumb: "death",  linked: ["f12","f13"] },
];

const RELATIONS = {
  parents: [
    { id: "r1", given: "Daniel",  surname: "Walsh",      dates: "1862 – 1939", tone: "primary", initials: "DW" },
    { id: "r2", given: "Brigid",  surname: "O'Donovan",  dates: "1868 – 1941", tone: "amber",   initials: "BO" },
  ],
  siblings: [
    { id: "r3", given: "Thomas",  surname: "Walsh",      dates: "1896 – 1962", tone: "primary", initials: "TW" },
    { id: "r4", given: "Mary",    surname: "Walsh",      dates: "1898 – 1979", tone: "amber",   initials: "MW" },
    { id: "r5", given: "John",    surname: "Walsh",      dates: "1900 – 1918", tone: "neutral", initials: "JW" },
  ],
  union: {
    spouse: { id: "r6", given: "James", surname: "Kelleher", dates: "1889 – 1956", tone: "primary", initials: "JK" },
    children: [
      { id: "r7", given: "Catherine", surname: "Kelleher", dates: "1918 – 2001", tone: "amber",   initials: "CK" },
      { id: "r8", given: "Patrick",   surname: "Kelleher", dates: "1921 – 1995", tone: "primary", initials: "PK" },
      { id: "r9", given: "Eileen",    surname: "Kelleher", dates: "1924 – 2010", tone: "amber",   initials: "EK" },
    ],
  },
};

Object.assign(window, { PERSON, FACTS, SOURCES, RELATIONS });
