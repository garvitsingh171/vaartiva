# Vaartiva contrast checks

These pairs use the solid sRGB values in [tokens.css](../../packages/design-tokens/tokens.css).
The table uses relative luminance with a 0.05 offset and rounds the resulting ratios to two decimal places.
The last five rows check control boundaries and focus at 3 to 1. The text rows above them clear 4.5 to 1.

| Foreground | Background | Light | Dark |
| --- | --- | ---: | ---: |
| `text-primary` | `bg-canvas` | 15.11 | 17.25 |
| `text-primary` | `bg-surface` | 16.49 | 15.22 |
| `text-primary` | `bg-raised` | 14.19 | 13.16 |
| `text-secondary` | `bg-canvas` | 6.29 | 10.60 |
| `text-secondary` | `bg-surface` | 6.86 | 9.36 |
| `text-secondary` | `bg-raised` | 5.90 | 8.09 |
| `text-disabled` | `bg-disabled` | 4.78 | 5.77 |
| `action-primary` | `bg-canvas` | 7.02 | 10.39 |
| `action-on-primary` | `action-primary` | 7.65 | 9.21 |
| `action-on-primary` | `action-primary-hover` | 10.52 | 10.89 |
| `action-on-secondary` | `action-secondary` | 15.74 | 12.21 |
| `emphasis` | `selected` | 7.47 | 7.81 |
| `ai-accent` | `bg-canvas` | 7.00 | 10.56 |
| `ai-on-accent` | `ai-accent` | 7.63 | 8.83 |
| `ai-on-surface` | `ai-surface` | 7.87 | 7.90 |
| `rail-text` | `rail` | 15.07 | 15.23 |
| `rail-muted` | `rail` | 10.45 | 10.64 |
| `rail-accent` | `rail-active` | 5.90 | 6.14 |
| `status-success` | `status-success-surface` | 6.74 | 7.66 |
| `status-warning` | `status-warning-surface` | 6.93 | 8.54 |
| `status-danger` | `status-danger-surface` | 6.17 | 7.50 |
| `status-information` | `status-information-surface` | 6.95 | 8.11 |
| `status-on-danger` | `status-danger` | 7.10 | 8.53 |
| `scene-text` | `scene` | 13.42 | 14.33 |
| `scene-accent` | `scene` | 8.43 | 9.19 |
| `stage-text` | `stage` | 17.93 | 17.93 |
| `stage-muted` | `tile` | 9.22 | 9.22 |
| `stage-text` | `stage-control` | 10.97 | 10.97 |
| `stage-active-text` | `stage-active` | 9.70 | 9.70 |
| `on-leave` | `leave` | 6.00 | 6.00 |
| `rail-text` | `rail-active` | 9.61 | 9.20 |
| `on-spotlight` | `spotlight` | 9.16 | 10.81 |
| `signal` | `spotlight` | 5.96 | 6.93 |
| `focus-ring` | `bg-canvas` | 8.02 | 11.34 |
| `focus-ring` | `bg-raised` | 7.53 | 8.65 |
| `border-interactive` | `bg-surface` | 3.83 | 5.14 |
| `border-interactive` | `bg-canvas` | 3.51 | 5.82 |
| `border-interactive` | `bg-raised` | 3.30 | 4.44 |

The muted rule token separates related rows. Inputs use the stronger interactive border.
Keep captions on an opaque surface when the video underneath can change.
Use [browser checks](../ux/DEDICATED_MEETINGS.md) and keyboard review for rendered states.
These measurements cover the listed pairs. Screen readers, forced colors, text scaling and overlays need separate evaluation.
