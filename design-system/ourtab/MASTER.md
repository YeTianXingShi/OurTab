# OurTab Design System Master (`MASTER.md`)

> **LOGIC:** When building or updating any OurTab page or component, read this file first, then check `design-system/ourtab/pages/[page-name].md` for page-specific overrides. Always consult `.agents/skills/ui-ux-pro-max/SKILL.md` (`search.py`) before introducing new UI patterns, interaction flows, or charts.

---

**Project:** OurTab（情侣双人记账与预算管理 PWA）  
**Visual Direction:** Soft Modern FinTech — 浅色鸢尾紫（Iris Purple） / 深色星夜紫（Starry Night Purple），支持成都（UTC+8）天文日出日落自动切换  
**Primary Platform:** Mobile-first PWA（单手拇指热区优先），兼顾桌面端 920px 居中双栏壳层

---

## 1. Color Palette & Semantic Tokens

All UI components MUST use semantic CSS custom properties from `frontend/src/index.css`. Never hardcode per-screen hex or light-only RGBA values.

### Light Theme (`[data-theme='light']` — 鸢尾紫)

| Token | Value | Role |
| :--- | :--- | :--- |
| `--bg` | `#f6f4fb` | Canvas background (tinted off-white, never harsh pure `#fff`) |
| `--bg-elevated` | `#ece7f7` | Segmented tracks, soft recessed wells |
| `--surface` | `#ffffff` | Primary card & sheet surface |
| `--surface-hover` | `#f8f5fe` | Subtle interactive surface hover |
| `--border` | `rgba(62, 42, 118, 0.09)` | Hairline card & divider border |
| `--border-strong` | `rgba(62, 42, 118, 0.18)` | Active input & pill borders |
| `--text` | `#1c172b` | Primary text (≥ 14:1 contrast on surface) |
| `--text-secondary` | `#554d6d` | Secondary labels & metadata (≥ 6.8:1 contrast on surface) |
| `--text-muted` | `#746c8c` | Muted captions & placeholders (≥ 4.6:1 contrast on surface) |
| `--primary` | `#6e4cd6` | Brand primary CTA & active highlight (≥ 5.6:1 with white) |
| `--primary-hover` | `#5c3bc2` | Primary hover/pressed state |
| `--primary-soft` | `rgba(110, 76, 214, 0.11)` | Soft purple pill/tint |
| `--primary-glow` | `rgba(110, 76, 214, 0.28)` | Primary button/FAB elevation glow |
| `--primary-contrast` | `#ffffff` | Text on `--primary` |
| `--income` | `#1f856c` | Positive / income / surplus |
| `--income-soft` | `rgba(31, 133, 108, 0.11)` | Soft income tint |
| `--warning` | `#c77d1f` | Approaching limit / pending / offline |
| `--warning-soft` | `rgba(199, 125, 31, 0.13)` | Soft warning tint |
| `--danger` | `#cf4462` | Overspent / destructive / error |
| `--danger-soft` | `rgba(207, 68, 98, 0.11)` | Soft danger tint |
| `--shared` | `#4f68d4` | Shared couple expense accent |
| `--shared-soft` | `rgba(79, 104, 212, 0.11)` | Soft shared tint |

### Dark Theme (`[data-theme='dark']` — 星夜紫)

| Token | Value | Role |
| :--- | :--- | :--- |
| `--bg` | `#110e1a` | Deep starry night canvas |
| `--bg-elevated` | `#221d33` | Segmented tracks & recessed wells |
| `--surface` | `#1a1628` | Primary card & sheet surface |
| `--surface-hover` | `#231e36` | Subtle interactive surface hover |
| `--border` | `rgba(224, 212, 255, 0.10)` | Hairline card & divider border |
| `--border-strong` | `rgba(224, 212, 255, 0.20)` | Active input & pill borders |
| `--text` | `#f4f1fc` | Primary text (≥ 14:1 contrast on surface) |
| `--text-secondary` | `#bcb4d4` | Secondary labels (≥ 7.8:1 contrast on surface) |
| `--text-muted` | `#9188ad` | Muted captions (≥ 4.6:1 contrast on surface) |
| `--primary` | `#a085f5` | Brand primary highlight |
| `--primary-hover` | `#b39bf8` | Primary hover/pressed state |
| `--primary-soft` | `rgba(160, 133, 245, 0.17)` | Soft purple pill/tint |
| `--primary-glow` | `rgba(160, 133, 245, 0.30)` | Primary button/FAB elevation glow |
| `--primary-contrast` | `#130f22` | Text on `--primary` |
| `--income` | `#52c7a8` | Positive / income / surplus |
| `--warning` | `#ebb054` | Approaching limit / pending / offline |
| `--danger` | `#f0718b` | Overspent / destructive / error |
| `--shared` | `#839bf5` | Shared couple expense accent |

---

## 2. Typography

- **Font Stack**: `'DM Sans Variable', 'DM Sans', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans SC', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`
  - Bundled locally via `@fontsource-variable/dm-sans` (Latin + numerals subset, precached offline by Vite PWA and fast over Cloudflare CDN).
- **Numeric Discipline**: Every monetary figure, percentage, date, and counter MUST use `.num` (`font-variant-numeric: tabular-nums; letter-spacing: -0.02em;`).
- **Type Scale**:
  - Hero KPI Amount: `32px–38px`, weight `700`, line-height `1.1`
  - Card Title: `16px`, weight `700`, letter-spacing `-0.015em`
  - Body / Primary Row: `14.5px–15px`, weight `500–600`, line-height `1.45`
  - Secondary / Caption: `12px–13px`, weight `400–500`, color `--text-secondary` or `--text-muted`

---

## 3. Iconography (`@phosphor-icons/react`)

- **Single Icon Family**: Exclusively use `@phosphor-icons/react` across all navigation, actions, alerts, pickers, and category tiles. Do NOT use emojis as structural UI icons (user avatars are personal choices, not structural icons).
- **Weight Discipline**:
  - Navigation tabs & toggle states: `weight="regular"` (inactive) → `weight="fill"` (active).
  - System 16+3 category badges: `weight="duotone"` for warm, cohesive FinTech depth.
  - Primary CTA & utility actions: `weight="bold"` or `weight="regular"`, consistent per layer.
- **Size Tokens**: `14px` (inline/pill), `16px–18px` (buttons/inputs), `20px–22px` (nav/category), `24px` (empty states/hero).
- **Semantics**: Decorative icons beside text MUST include `aria-hidden="true"`. Standalone icon buttons MUST have `aria-label` and ≥ `44×44px` hit area (or expanded tap area on mobile).

---

## 4. Layout, Spacing & Elevation

- **Spacing Rhythm**: 4px base (`4 / 8 / 12 / 16 / 20 / 24px`).
- **Radii**: `--radius-sm: 10px`, `--radius-md: 16px`, `--radius-lg: 22px`, `--radius-sheet: 24px`, `--radius-pill: 999px`.
- **Safe Areas**:
  - Top sticky header MUST account for `env(safe-area-inset-top, 0px)`.
  - Bottom nav, sheets, and keypad docks MUST account for `env(safe-area-inset-bottom, 0px)`.
- **Mobile Top Header (`< 900px`)**: Omit redundant brand wordmark on narrow viewports so the 3-way scope switcher (`我的 / TA / 双方`) gets generous breathing room with ellipsis truncation, paired with the top-right avatar Settings trigger (with update indicator dot).
- **Z-Index Scale**:
  - `--z-header: 30`
  - `--z-nav: 40`
  - `--z-modal: 80`
  - `--z-picker: 110`
  - `--z-confirm: 118`
  - `--z-toast: 125` (pinned to top safe area so it never obscures bottom nav or `AmountKeypad`)
  - `--z-overlay: 130`

---

## 5. Motion & Interaction Rules

- **Durations & Easings**:
  - `--duration-fast: 140ms` (tap feedback, chip toggles)
  - `--duration-base: 220ms` (sheet entry, progress fills, panel expand)
  - `--ease-out: cubic-bezier(0.22, 1, 0.36, 1)`
- **Press Feedback**: Active scale (`0.97–0.98`) or background/opacity tint only — never shift layout bounds.
- **Reduced Motion**: Always honor `@media (prefers-reduced-motion: reduce)` by disabling keyframe animations and transitions.
- **Focus & Keyboard**:
  - Provide visible `:focus-visible` ring (`2px solid var(--primary)` with `2px` offset) on all interactive controls.
  - Nested sheets/modals (`ConfirmModal`, `BottomPickerSheet`, `ImageLightbox`) must handle `Escape` top-down without closing underlying layers.
  - Inline validation errors (e.g., zero amount on submit) trigger an in-place subtle horizontal shake + danger border highlight in addition to clear feedback.

---

## 6. Copy & Hint Restraint Rules (提示文案精简准则)

Keep the interface calm and scannable. **Default to zero explanatory prose.**

1. **Delete self-evident subtitles & filler**: Never add marketing taglines, coaching fluff (`注意控制开支哦`), repeated rules (`不结转` repeated across cards), or obvious descriptions (`每记一笔实时扣减`).
2. **Keep only high-value, 1-line hints**:
   - Financial invariants & scope clarity (e.g., sub-budget sum constraint, active amortization per-month/first-month remainder, historical estimated budget badge, partner read-only banner).
   - Sync/offline failure states and one-time invite code expiry.
   - Irreversible action confirmations (delete transaction/recurring rule, skip recurring cycle, hot-update restart, logout).
3. **Progressive disclosure**: Collapse secondary reference content (preset 19-category preview, browser-specific PWA install steps) by default so users expand only when needed.
4. **Accurate empty states**: Distinguish between no records, zero filter matches (with one-tap reset), and partner read-only empty view (never prompt to add a bill when viewing partner's ledger).

---

## 7. Pre-Delivery Checklist

- [ ] No emojis used as structural UI icons; `@phosphor-icons/react` used consistently
- [ ] All colors use semantic CSS tokens; light & dark mode body text contrast ≥ 4.5:1
- [ ] Top & bottom safe areas respected; mobile header fits 360px–390px without clipping
- [ ] Interactive controls have ≥ 44px touch targets on mobile and visible `:focus-visible` rings
- [ ] Top toast never blocks `AmountKeypad` or bottom nav
- [ ] Nested modals handle `Escape` without closing parent layers
- [ ] `prefers-reduced-motion` respected
- [ ] Zero redundant helper prose; all retained hints are concise and unambiguous
- [ ] Anti-negative-incentive rule upheld: zero couple public-spending comparison anywhere
