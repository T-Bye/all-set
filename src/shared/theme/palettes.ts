import type { ColorPalette } from "@shared/types/workspace";

export interface PaletteMeta {
  id: ColorPalette;
  nameZh: string;
  nameEn: string;
  taglineZh: string;
  taglineEn: string;
  swatchesLight: [string, string, string, string];
  swatchesDark: [string, string, string, string];
}

export const COLOR_PALETTES: PaletteMeta[] = [
  {
    id: "porcelain",
    nameZh: "暖瓷松石",
    nameEn: "Porcelain Teal",
    taglineZh: "暖宣纸 × 沉静松石青 × 陶土橙",
    taglineEn: "Warm alabaster, pine teal & terracotta",
    swatchesLight: ["#f6f4ef", "#0f6e6e", "#c85a32", "#2e7d5b"],
    swatchesDark: ["#101312", "#2bb3a3", "#e87a54", "#4cc38a"],
  },
  {
    id: "graphite",
    nameZh: "极简石墨",
    nameEn: "Graphite",
    taglineZh: "Linear 极简黑白灰 × 克制电光蓝紫",
    taglineEn: "Distraction-free monochrome & crisp indigo",
    swatchesLight: ["#f7f7f8", "#18181b", "#5e6ad2", "#10b981"],
    swatchesDark: ["#0d0e11", "#6c79e0", "#f97316", "#34d399"],
  },
  {
    id: "catppuccin",
    nameZh: "Catppuccin",
    nameEn: "Catppuccin",
    taglineZh: "奶油柔彩 Latte / Mocha × 薰衣草与蜜桃",
    taglineEn: "Pastel Latte / Mocha with mauve & peach",
    swatchesLight: ["#eff1f5", "#8839ef", "#fe640b", "#40a02b"],
    swatchesDark: ["#1e1e2e", "#cba6f7", "#fab387", "#a6e3a1"],
  },
  {
    id: "nord",
    nameZh: "北欧极光",
    nameEn: "Nord",
    taglineZh: "冰川蓝灰 × 霜蓝极光，冷静沉稳专注",
    taglineEn: "Arctic slate blues & frost cyan clarity",
    swatchesLight: ["#eceff4", "#5e81ac", "#d08770", "#a3be8c"],
    swatchesDark: ["#242933", "#88c0d0", "#d08770", "#a3be8c"],
  },
  {
    id: "everforest",
    nameZh: "森林抹茶",
    nameEn: "Everforest",
    taglineZh: "低饱和暖米 × 苔藓抹茶绿，长读最护眼",
    taglineEn: "Warm parchment & soft moss green for eye comfort",
    swatchesLight: ["#f8f5e4", "#5f8c3d", "#e67e22", "#3a94c5"],
    swatchesDark: ["#1e2326", "#a7c080", "#e69875", "#7fbbb3"],
  },
  {
    id: "rosepine",
    nameZh: "玫瑰松木",
    nameEn: "Rosé Pine",
    taglineZh: "莫兰迪玫瑰粉 × 柔雾紫 × 松木雅灰",
    taglineEn: "Muted rose, iris mist & pine undertones",
    swatchesLight: ["#faf4ed", "#b4637a", "#d7827e", "#286983"],
    swatchesDark: ["#191724", "#ebbcba", "#c4a7e7", "#9ccfd8"],
  },
  {
    id: "oriental",
    nameZh: "东方雅韵",
    nameEn: "Oriental Elegance",
    taglineZh: "古宣纸 × 官窑青黛 × 朱砂印泥 × 竹青",
    taglineEn: "Rice paper, Song celadon, cinnabar & bamboo",
    swatchesLight: ["#f4efe4", "#2f5d62", "#b83b2e", "#4a7c59"],
    swatchesDark: ["#141210", "#6fa8a5", "#df6252", "#74b086"],
  },
  {
    id: "dopamine",
    nameZh: "多巴胺",
    nameEn: "Dopamine Pop",
    taglineZh: "奶油暖白 × 草莓洋红 × 活力晴空橙",
    taglineEn: "Cream canvas, electric berry & sunset mango",
    swatchesLight: ["#fff9f2", "#e11d6d", "#f97316", "#059669"],
    swatchesDark: ["#130e1c", "#ff4d94", "#ff9f1c", "#34d399"],
  },
  {
    id: "pioneer",
    nameZh: "先锋",
    nameEn: "Pioneer",
    taglineZh: "瑞士冷灰 × 国际克莱因蓝 / 暗夜酸绿",
    taglineEn: "Swiss grid, Klein blue / acid lime & signal red",
    swatchesLight: ["#f1f4f8", "#1d4ed8", "#ff3d00", "#0891b2"],
    swatchesDark: ["#080a0e", "#b4ff39", "#ff5c2b", "#22d3ee"],
  },
];
