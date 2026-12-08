---
name: 面序 · AI 模拟面试平台
description: 钴蓝理性工作台：面向校招简历校对、模拟面试与间隔复盘的清晰高对比设计系统
colors:
  brand: "#2156F5"
  brand-hover: "#1A48D8"
  brand-press: "#153BB8"
  brand-text: "#1D4ED8"
  brand-soft: "#EEF2FE"
  brand-soft-strong: "#DCE6FD"
  sky: "#6EA8FF"
  navy: "#0A1633"
  canvas: "#F5F7FB"
  surface: "#FFFFFF"
  surface-2: "#F1F4FA"
  surface-3: "#E8EEFB"
  ink: "#0B1633"
  ink-2: "#33415F"
  ink-3: "#5A6782"
  ink-4: "#98A2B8"
  line: "#EAECF2"
  line-strong: "#D2D6E0"
  good: "#047857"
  good-soft: "#E8F3F0"
  warn: "#A24A14"
  warn-soft: "#F7EFE9"
  bad: "#C0321F"
  bad-soft: "#FAEFED"
  cyan: "#0E7490"
  cyan-soft: "#ECF4F6"
  heat-0: "#E8EDF6"
  heat-1: "#8FADF9"
  heat-2: "#5B87F5"
  heat-3: "#2F5FE0"
  heat-4: "#1A3A9C"
typography:
  display:
    fontFamily: "\"Geist\", \"Noto Sans SC\", \"PingFang SC\", \"Microsoft YaHei UI\", system-ui, sans-serif"
    fontSize: "40px"
    fontWeight: 600
    lineHeight: "46px"
    letterSpacing: "-0.035em"
  headline:
    fontFamily: "\"Geist\", \"Noto Sans SC\", \"PingFang SC\", \"Microsoft YaHei UI\", system-ui, sans-serif"
    fontSize: "32px"
    fontWeight: 600
    lineHeight: "38px"
    letterSpacing: "-0.03em"
  title:
    fontFamily: "\"Geist\", \"Noto Sans SC\", \"PingFang SC\", \"Microsoft YaHei UI\", system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: "26px"
    letterSpacing: "-0.02em"
  body:
    fontFamily: "\"Geist\", \"Noto Sans SC\", \"PingFang SC\", \"Microsoft YaHei UI\", system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: "24px"
    letterSpacing: "0em"
  ui:
    fontFamily: "\"Geist\", \"Noto Sans SC\", \"PingFang SC\", \"Microsoft YaHei UI\", system-ui, sans-serif"
    fontSize: "13.5px"
    fontWeight: 500
    lineHeight: "20px"
    letterSpacing: "0em"
  mono:
    fontFamily: "\"Geist Mono\", ui-monospace, \"SFMono-Regular\", Consolas, monospace"
    fontSize: "12.5px"
    fontWeight: 500
    lineHeight: "18px"
    letterSpacing: "0em"
    fontFeature: "tabular-nums"
rounded:
  sm: "8px"
  md: "10px"
  lg: "12px"
  xl: "16px"
  full: "999px"
spacing:
  s-1: "4px"
  s-2: "8px"
  s-3: "12px"
  s-4: "16px"
  s-5: "20px"
  s-6: "24px"
  s-8: "32px"
  s-10: "40px"
  s-12: "48px"
  s-16: "64px"
---

# Design System: 面序 · AI 模拟面试平台（钴蓝体系）

## Overview

**Creative North Star: "清晰考台 · Cobalt Precision Prep Studio"**

面序采用高对比钴蓝（`#2156F5`）+ 纯白卡片表面（`#FFFFFF`）+ 冷调浅灰蓝画布（`#F5F7FB`）+ 深海军蓝正文（`#0B1633`）构建理性、克制、可读性极高的校招面试准备工作台。应用外壳采用 **244px 固定左侧边栏**，按学生备考心智分为「准备 / 训练 / 复盘」三组，并将低频个人资料收束为左下角账户小窗内的可独立收放浮窗。

## Colors & Semantic Tokens

- **主品牌钴蓝 (`#2156F5` / hover `#1A48D8` / soft `#EEF2FE`)**：主行动按钮、当前导航项高亮、选中题卡/项目行、得分趋势主线与五维能力评估上层覆盖多边形。
- **深海军蓝文字色阶 (`#0B1633` / `#33415F` / `#5A6782` / `#98A2B8`)**：四级清晰对比，拒绝低对比灰字展示可读信息。
- **表面与描边 (`#FFFFFF` / `#F5F7FB` / `#F1F4FA` / `#EAECF2` / `#D2D6E0`)**：以 1px `#EAECF2` 细描边与克制的双层阴影界定卡片，不在卡片顶部叠加装饰彩条。
- **语义状态色**：通过/已确认/已打卡使用翡翠绿（`#047857` / `#E8F3F0`），待校对/优先加强/待打卡使用琥珀棕（`#A24A14` / `#F7EFE9`），异常/录音/禁用使用朱红（`#C0321F` / `#FAEFED`），说明提示使用青蓝（`#0E7490` / `#ECF4F6`）。
- **热力日历五阶 (`#E8EDF6` → `#8FADF9` → `#5B87F5` → `#2F5FE0` → `#1A3A9C`)**：专用于 16 周练习活跃度热力图。

## Typography

- **字体栈**：拉丁字母与数字使用自托管可变字体 `Geist` 与 `Geist Mono`（启用 `tabular-nums`），中文使用 `Noto Sans SC` / `PingFang SC` / `Microsoft YaHei UI`。
- **15 级收敛语义字号**：从 86 个原始碎片样式收敛为 `72 / 56 / 44 / 40 / 32 / 24 / 18 / 17 / 15 / 14 / 13.5 / 13 / 12.5 / 12 / 11px` 语义令牌。

## Layout & Motion

- **应用外壳**：桌面端左侧 `244px` 导航栏 + 右侧纯白顶栏（`.page-head` 面包屑 + 32px 标题 + 操作区）+ `#F5F7FB` 内容画布；`< 960px` 窄屏自动折叠为顶部双排紧凑导航，确保 `390px` 移动端零横向溢出。
- **动效规范**：统一缓出曲线 `cubic-bezier(0.2, 0.7, 0.2, 1)`（微交互 `120ms` / 标准 `160ms` / 卡片与浮层 `250ms`），入场只播一次，完整尊重 `prefers-reduced-motion: reduce`。
