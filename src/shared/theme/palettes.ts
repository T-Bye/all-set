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
    id: "crimson",
    nameZh: "朱砂玄墨",
    nameEn: "Crimson Noir",
    taglineZh: "玄墨炭黑 × 朱砂印红，沉静凌厉的黑红质感",
    taglineEn: "Obsidian charcoal & refined cinnabar crimson",
    swatchesLight: ["#f8f6f3", "#c92a2a", "#c96a2b", "#2a7b62"],
    swatchesDark: ["#0b0b0d", "#e5484d", "#e09f5a", "#46b88e"],
  },
  {
    id: "porcelain",
    nameZh: "暖瓷松石",
    nameEn: "Porcelain Teal",
    taglineZh: "温润宣纸 × 沉静松石青 × 陶土橙，日常书写最耐看",
    taglineEn: "Warm alabaster, calm pine teal & terracotta",
    swatchesLight: ["#f7f5f0", "#0f6e6e", "#c85a32", "#2e7d5b"],
    swatchesDark: ["#101312", "#2bb3a3", "#e87a54", "#4cc38a"],
  },
  {
    id: "graphite",
    nameZh: "极简石墨",
    nameEn: "Graphite",
    taglineZh: "极简黑白灰 × 克制靛蓝，纯粹专注无干扰",
    taglineEn: "Pure monochrome slate & restrained indigo",
    swatchesLight: ["#f7f7f8", "#18181b", "#5e6ad2", "#10b981"],
    swatchesDark: ["#0c0d10", "#6c79e0", "#f59e0b", "#34d399"],
  },
  {
    id: "oriental",
    nameZh: "东方雅韵",
    nameEn: "Oriental Elegance",
    taglineZh: "古宣纸 × 官窑青黛 × 朱砂点缀，温雅静气",
    taglineEn: "Rice paper, Song celadon & cinnabar accent",
    swatchesLight: ["#f4efe4", "#2f5d62", "#b83b2e", "#4a7c59"],
    swatchesDark: ["#141210", "#6fa8a5", "#df6252", "#74b086"],
  },
  {
    id: "everforest",
    nameZh: "森林抹茶",
    nameEn: "Everforest",
    taglineZh: "护眼暖米 × 苔藓抹茶绿，柔和轻盈无负担",
    taglineEn: "Soft warm parchment & gentle moss matcha",
    swatchesLight: ["#f8f5e4", "#5f8c3d", "#d6683a", "#35a77c"],
    swatchesDark: ["#1e2326", "#a7c080", "#e69875", "#83c092"],
  },
];
