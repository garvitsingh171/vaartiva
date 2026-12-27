# Vaartiva contrast checks

These pairs use the solid sRGB values in [tokens.css](../../packages/design-tokens/tokens.css).
The table uses relative luminance with a 0.05 offset and rounds the resulting ratios to two decimal places.
The last five rows check control boundaries and focus at 3 to 1. The text rows above them clear 4.5 to 1.

| Foreground | Background | Light | Dark |
| --- | --- | ---: | ---: |
| `text-primary` | `bg-canvas` | 15.21 | 16.16 |
| `text-primary` | `bg-surface` | 15.74 | 14.94 |
| `text-primary` | `bg-raised` | 13.72 | 13.14 |
| `text-secondary` | `bg-canvas` | 6.15 | 9.46 |
| `text-secondary` | `bg-surface` | 6.36 | 8.75 |
| `text-secondary` | `bg-raised` | 5.55 | 7.69 |
| `text-disabled` | `bg-disabled` | 4.78 | 5.77 |
| `action-primary` | `bg-canvas` | 8.46 | 9.53 |
| `action-on-primary` | `action-primary` | 8.75 | 8.85 |
| `action-on-primary` | `action-primary-hover` | 11.41 | 10.47 |
| `action-on-secondary` | `action-secondary` | 13.97 | 12.03 |
| `emphasis` | `selected` | 7.97 | 7.81 |
| `ai-accent` | `bg-canvas` | 7.38 | 10.08 |
| `ai-on-accent` | `ai-accent` | 7.63 | 8.83 |
| `ai-on-surface` | `ai-surface` | 7.87 | 7.90 |
| `rail-text` | `rail` | 13.59 | 14.54 |
| `rail-muted` | `rail` | 6.90 | 9.18 |
| `rail-accent` | `rail-active` | 6.30 | 6.29 |
| `status-success` | `status-success-surface` | 6.74 | 7.66 |
| `status-warning` | `status-warning-surface` | 6.93 | 8.54 |
| `status-danger` | `status-danger-surface` | 6.17 | 7.50 |
| `status-information` | `status-information-surface` | 6.95 | 8.11 |
| `status-on-danger` | `status-danger` | 7.10 | 8.53 |
| `scene-text` | `scene` | 12.65 | 12.89 |
| `scene-accent` | `scene` | 6.89 | 7.97 |
| `stage-text` | `stage` | 17.35 | 17.35 |
| `stage-muted` | `tile` | 8.87 | 8.87 |
| `stage-text` | `stage-control` | 11.56 | 11.56 |
| `stage-active-text` | `stage-active` | 9.32 | 9.32 |
| `on-leave` | `leave` | 6.23 | 6.23 |
| `focus-ring` | `bg-canvas` | 8.46 | 10.83 |
| `focus-ring` | `bg-raised` | 7.63 | 8.80 |
| `border-interactive` | `bg-surface` | 3.83 | 5.14 |
| `border-interactive` | `bg-canvas` | 3.70 | 5.56 |
| `border-interactive` | `bg-raised` | 3.34 | 4.52 |

The muted rule token separates related rows. Inputs use the stronger interactive border.
Keep captions on an opaque surface when the video underneath can change.
Use [browser checks](../ux/DEDICATED_MEETINGS.md) and keyboard review for rendered states.
These measurements cover the listed pairs. Screen readers, forced colors, text scaling and overlays need separate evaluation.
