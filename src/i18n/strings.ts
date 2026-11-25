export type Lang = "zh" | "en";

export const STRINGS = {
  zh: {
    hintMove: "WASD 或点击地面移动 · 点击座位入座 · 按住拖拽转动视角",
    hintSit: "点击入座",
    hintSeated: "按住拖拽环顾四周",
    stand: "起身",
    viewFirst: "第一人称",
    viewThird: "第三人称",
    bootFailed: "页面没能启动。请确认浏览器支持 WebGL，然后刷新重试。",
    loading: "加载中…",
  },
  en: {
    hintMove: "WASD or click the floor to move · click a seat to sit · drag to look around",
    hintSit: "Click to sit",
    hintSeated: "Drag to look around",
    stand: "Stand up",
    viewFirst: "First person",
    viewThird: "Third person",
    bootFailed: "The page could not start. Please check that your browser supports WebGL, then reload.",
    loading: "Loading…",
  },
} as const;

export type StringKey = keyof typeof STRINGS.zh;

export const detectLang = (browserLang: string | undefined): Lang => (browserLang?.toLowerCase().startsWith("zh") ? "zh" : "en");

export const t = (lang: Lang, key: StringKey): string => STRINGS[lang][key];
