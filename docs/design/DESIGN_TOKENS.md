# Vaartiva — Cross-Platform Design Tokens

> The shared palette defines both themes. The web client owns layouts, illustration and font files.

## 1. Source of truth and naming

**Canonical source:** [`tokens.json`](../../packages/design-tokens/tokens.json). Raw palette values live under `primitive.color.*`; UI code uses `semantic.light.color.*` or `semantic.dark.color.*`. The paths below those theme prefixes are identical, so clients share meaning without sharing platform-specific rendering.

Examples: `color.background.canvas`, `color.text.primary`, `color.action.primary`, `color.ai.accent`, `color.status.success`, and `color.focus.ring`.

| Canonical semantic key | CSS custom property | Web meaning | Native meaning |
|---|---|---|---|
| `color.background.canvas` | `--v-bg-canvas` | App background | Screen background |
| `color.background.surface` | `--v-bg-surface` | Cards and sheets | View background |
| `color.background.raised` | `--v-bg-raised` | Secondary panels | Elevated surface |
| `color.background.popover` | `--v-bg-popover` | Dialogs and popovers | Modal/sheet surface |
| `color.text.primary` | `--v-text-primary` | Essential text | Text color |
| `color.text.secondary` | `--v-text-secondary` | Supporting text | Text color |
| `color.border.interactive` | `--v-border-interactive` | Input/control boundary | View border |
| `color.action.primary` | `--v-action-primary` | Primary CTA | Primary Pressable |
| `color.action.onPrimary` | `--v-action-on-primary` | CTA label | CTA text |
| `color.ai.accent` | `--v-ai-accent` | AI identity foreground | AI badge foreground |
| `color.ai.onAccent` | `--v-ai-on-accent` | AI badge label | AI badge text |
| `color.status.success` | `--v-status-success` | Successful state text/icon | Successful state text/icon |
| `color.status.warning` | `--v-status-warning` | Warning text/icon | Warning text/icon |
| `color.status.danger` | `--v-status-danger` | Destructive/error text/icon | Destructive/error text/icon |
| `color.focus.ring` | `--v-focus-ring` | Keyboard focus outline | Platform focus equivalent |

The preview and web client share the manually maintained [CSS adapter](../../packages/design-tokens/tokens.css).
Keep it synchronized with the JSON source. The web theme controller applies the account
or system preference through `data-theme`. The web app's global CSS maps tokens into Tailwind.

The navigation rail uses `color.interface.rail`, `railText` and `railAccent`. Pair `emphasis` with
`selected` for local navigation. The CSS equivalents use the `--v-` prefix and kebab case.
Use `railMuted` for supporting labels, `railActive` for the selected route and `hover` for interactive rows on the canvas. The `scene` tokens support the illustrated welcome panel. Dialogs use `scrim` over the underlying view.
Both themes keep the video stage dark. Use `--v-stage`, `--v-tile`, `--v-stage-text` and
`--v-stage-muted` for connected calls. Use `stageControl` for devices, `stageActiveText` on `stageActive` for selected controls and `onLeave` on `leave` for leaving a call.
Use `--v-overlay-shadow` for floating content such as the inbox. Inline sections use separators.
Web layout dimensions come from `--v-layout-rail` (226px), `--v-layout-content` (1200px),
`--v-layout-reading` (760px), `--v-layout-form` (420px), `--v-layout-room` (1640px) and
`--v-layout-control` (42px). Widths adapt to the available viewport.

## 2. Brand and semantic color roles

| Role | Light | Dark | Usage |
|---|---|---|---|
| `bg-canvas` | `#F6F5F1` | `#131316` | Page background |
| `bg-surface` | `#FFFFFF` | `#201F24` | Dialogs and forms |
| `bg-raised` | `#EFEEE9` | `#2C2A32` | Secondary panel |
| `text-primary` | `#241D22` | `#FAF6F2` | Essential copy |
| `text-secondary` | `#605860` | `#C9C2C5` | Supporting copy |
| `action-primary` | `#942E48` | `#FFADA4` | Main action |
| `action-on-primary` | `#FFFFFF` | `#35151E` | Main action label |
| `ai-accent` | `#854020` | `#E8BB93` | AI identity |
| `status-success` | `#345670` | `#ACCEE2` | Completed |
| `status-warning` | `#76470F` | `#F1CC81` | Needs attention |
| `status-danger` | `#A72723` | `#FFABA5` | Destructive action |
| `status-information` | `#3A527B` | `#B7CEEB` | Information |
| `rail` | `#301E29` | `#201922` | Workspace navigation |
| `spotlight` | `#7C243E` | `#562A3D` | Connected meeting strip |
| `on-spotlight` | `#FFF8F1` | `#FFF4EC` | Strip text |
| `signal` | `#FFBCA6` | `#FFB69E` | Activity indicator |
| `stage` | `#101014` | `#101014` | Connected call |
| `focus-ring` | `#832C40` | `#F7BBC2` | Keyboard focus |

Check [foreground and background pairs](CONTRAST_REPORT.md) when combining tokens.

## 3. Typography

- Instrument Sans serves navigation, reading, data and controls. Newsreader sets editorial headings, greetings and meeting titles. The web client serves local variable WOFF2 files with system sans and Georgia fallbacks. See [font licenses](../../apps/web/src/app/fonts).
- Weight recommendations: regular 400, medium 500, semibold 600, bold 700.
- Type scale (size / line-height): XS 12/16; SM 14/20; Base 16/24; LG 18/28; XL 22/30; 2XL 28/36; 3XL 36/44.
- Required explanations do not depend on 12px text. Captions may use 12px when contrast and scaling remain adequate.
- Native clients should use scalable text units and OS font scaling.
- IDs and codes may use monospace, never as the sole indicator of a user's role.

## 4. Spacing, radius, sizing

- **4px spacing grid:** 0, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64px.
- **Radii:** none 0, sm 6, md 9, lg 12, xl 16, pill 9999px.
- **Touch targets:** aim for 44–48 logical pixels where feasible; WCAG 2.2 AA target-size evaluation has its own 24 CSS pixel criterion and exceptions.
- **Layout:** target roughly 70 characters per long text line; use one main column on narrow phones and stable auxiliary rails on wide screens.
- **Elevation:** prefer surfaces, borders and spacing first. Optional web shadows use neutral charcoal; native shadows are platform implementations.

## 5. Motion

- Duration scale: instant 0, fast 120ms, normal 200ms, slow 320ms.
- Animate only state or layout changes that aid comprehension. Consent and approval changes must appear immediately.
- Honor reduced-motion preference on web and native. Essential information never depends on animation.
- AI activity animation must not imply speech capture unless the state is true and labeled.

## 6. Theme and component rules

- Keep semantic token names stable across themes; components ask for purpose, not a raw palette value.
- Theme changes do not change permissions or hidden content.
- Map destructive components to the existing `color.status.danger` role and use a tested on-color.
- Use component variants and semantic tokens rather than scattered raw hex values.
- Do not use color alone for AI/human identity, consent, audience scope, approval, success or failure.

## 7. Cross-platform mapping

**Web:** the preview demonstrates CSS custom properties and a `data-theme` switch. An eventual shadcn/ui adapter should map these semantic roles to its `background`, `foreground`, `primary`, `primary-foreground`, `destructive`, `ring` and related slots without changing generated component APIs.

Native work remains deferred. These web styles leave the recovery materials and mobile runtime untouched.

## 8. Verification

See [the contrast report](./CONTRAST_REPORT.md). Listed solid foreground/background pairs meet the documented AA thresholds; browser, device and assistive-technology review remains necessary.

## Links

[Brand foundations](./BRAND_FOUNDATIONS.md) · [UI kit](./UI_KIT_SPEC.md) · [Accessibility](./ACCESSIBILITY.md) · [Figma handoff](./FIGMA_HANDOFF.md)
