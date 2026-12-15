# Using the tokens

Almost every token is a custom property prefixed `--san-`; [pigments](#pigments) (`--_san-pigment-*`), harmony stops (`--_san-harmony-*`) and [breakpoints](#breakpoints) are the exceptions. The name is the DTCG token path joined with hyphens; a group's `$root` token takes the group's own name (`accent.$root` is `--san-accent`).

## Quick path

```css
@import "@sanctuary-ds/tokens/css"; /* resolved by a bundler; or link dist/css/sanctuary.css directly */

.button {
  background: var(--san-glaze-sheen), var(--san-glaze-bg);
  color: var(--san-glaze-fg);
  border: var(--san-border-width-sm) solid var(--san-glaze-border);
  border-radius: var(--san-radius-sm);
  box-shadow: var(--san-glaze-glow), var(--san-elevation-1);
  backdrop-filter: var(--san-glaze-blur);
  font: var(--san-type-label-lg);
  letter-spacing: var(--san-type-label-lg-tracking);
}
.button:focus-visible {
  outline: var(--san-focus-ring);
  outline-offset: var(--san-focus-ring-offset);
}
```

The entire stylesheet is wrapped in `@layer sanctuary.tokens`, so unlayered application and component styles (or later consumer layers such as Tailwind v4's `@layer theme, base, components, utilities`) override token declarations cleanly without `!important`.

## The groups

The [token reference](https://sanctuary-ds.github.io/docs/tokens) on the site lists every token and custom property, with its value in each flavor. It is generated from this package, so it always matches the version the site documents. It is organized by group: [stone, ink and border](https://sanctuary-ds.github.io/docs/tokens#stone), [glass](https://sanctuary-ds.github.io/docs/tokens#glass), [accent](https://sanctuary-ds.github.io/docs/tokens#accent), [status](https://sanctuary-ds.github.io/docs/tokens#status), [syntax](https://sanctuary-ds.github.io/docs/tokens#syntax), [terminal](https://sanctuary-ds.github.io/docs/tokens#terminal), [named windows](https://sanctuary-ds.github.io/docs/tokens#windows), [pigments](https://sanctuary-ds.github.io/docs/tokens#pigments) and the foundations, from [space](https://sanctuary-ds.github.io/docs/tokens#space) to [effect](https://sanctuary-ds.github.io/docs/tokens#effect). What each glass role is for, and which pairs are safe for text, is explained in [Color](https://sanctuary-ds.github.io/docs/foundations/color) and [Accessibility](https://sanctuary-ds.github.io/docs/accessibility).

The notes below cover what the reference does not: how to read the tokens that are not custom properties, and what the stylesheet does for you.

### Pigments

The raw ramps are not custom properties you can rely on: the stylesheet declares them as private `--_san-pigment-<p>-<tone>` (and `--_san-harmony-*` for window stops) to build the glass, and they can change in any release. Use a glass role (`--san-glass-<p>`, `-lume`, `-text`, `-container`, `-on`, `-on-container`) in an interface. For illustration and data, read the ramps from `@sanctuary-ds/tokens/palette` (`pigments.<p>.tones`) or `tokens/pigment.tokens.json`.

### Glass, accent and status roles

Every glass pigment, `accent`, and status (`danger`, `warning`, `success`, `info`) exposes the same six roles:

| Role | Custom property suffix | Purpose |
|------|------------------------|---------|
| `$root` | *(group name)* | Primary fill for high-emphasis surfaces and solid controls |
| `on` | `-on` | Text and icons placed on `$root` (4.5:1+ contrast) |
| `container` | `-container` | Tinted surface for lower-emphasis badges, banners, and selections |
| `on-container` | `-on-container` | Text and icons placed on `container` (4.5:1+ contrast) |
| `text` | `-text` | Colored text and icons placed directly on stone surfaces (4.5:1+ contrast) |
| `lume` | `-lume` | Soft highlight tint used for glass sheens, casts, and decorative light |

### Accent and status

Each flavor's default accent is kept off the four status pigments (danger is ruby, warning amber, success verdure, info azure), so a primary action never matches a status out of the box. An accent you set yourself can be a status pigment: `data-san-accent="ruby"` makes `--san-accent` the same color as `--san-danger`. Color alone never carries the meaning of a status; pair it with a label or an icon, as [Accessibility](https://sanctuary-ds.github.io/docs/accessibility) describes.

### Light

Glazing, cast, focus ring, state layers, disabled surface/border, selection and the window that follows the accent (`--san-window`, with its stops `-a` to `-c`) are computed by the stylesheet from the active flavor, accent, glazing and window setting, so they exist as derived custom properties rather than standalone DTCG values. The named windows and elevation are in both. A state layer (`--san-state-layer-<state>`) is `currentColor` at `--san-opacity-<state>`, so it follows the content color and the opacity token; [State layers](#state-layers) explains where each part resolves.

For Shadow DOM components that need a fixed status look regardless of the surrounding accent, every status (`danger`, `warning`, `success`, `info`) also gets pre-derived glazing and cast tokens: `--san-<status>-glaze-{bg,bg-hover,fg,border,sheen,glow,blur}` and `--san-<status>-cast-{sm,md,lg}`. They follow the active flavor and `data-san-glazing` attribute alongside `--san-glaze-*` and `--san-cast-*`.

### Focus ring

Focus indicators use native `outline` rather than `box-shadow`, so they remain visible in High Contrast (`forced-colors: active`) mode:

```css
:focus-visible {
  outline: var(--san-focus-ring);
  outline-offset: var(--san-focus-ring-offset);
}
```

`--san-focus-ring` expands to `var(--san-focus-ring-width) solid var(--san-focus-ring-color)` (defaulting to `0.125rem` width and offset, and `var(--san-accent)` color). Because CSS custom properties substitute where they are declared, Shadow DOM components that override focus color or width per state (for example `var(--san-danger)`) compose the atomic tokens directly:

```css
:host([invalid]) :focus-visible {
  outline: var(--san-focus-ring-width) solid var(--san-danger);
  outline-offset: var(--san-focus-ring-offset);
}
```

### State layers

`--san-state-layer-hover`, `-focus` and `-pressed` are `color-mix(in oklab, currentColor calc(var(--san-opacity-<state>) * 100%), transparent)`. The two parts resolve in different places:

- `var(--san-opacity-<state>)` is substituted where the token is declared: the theming scope (`:root`, `[data-san-flavor]`, `[data-san-accent]`, `[data-san-glazing]`, `[data-san-window]`). Setting `--san-opacity-hover` on any other element does not change the layer below it; there, redeclare the layer or compose it from the opacity token.
- `currentColor` is kept as a keyword and resolves on the element that uses the token, so the layer takes that element's `color`.

To tint the layer with a color other than the text, set `color` on the element that paints it (for example its `::before`) instead of composing a new mix from `--san-opacity-*`:

```css
.control {
  position: relative;
}

.control::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  color: var(--san-accent); /* the layer's tint; the label keeps its own color */
  pointer-events: none;
}

.control:hover::before {
  background-color: var(--san-state-layer-hover);
}

.control:active::before {
  background-color: var(--san-state-layer-pressed);
}
```

The layer is a non-essential tint: never carry state with it alone. In `forced-colors: active` the browser forces `background-color` to a system color and keeps only its alpha, so the layer is close to invisible there; hide it and paint a system color pair (`Highlight` / `HighlightText`) for states that must stay visible, such as a highlighted menu item. Focus is shown by the [focus ring](#focus-ring); `--san-state-layer-focus` is an optional extra tint that Sanctuary components do not use today (a keyboard-highlighted item uses the hover level).

### Disabled and selection

Disabled styling separates neutral controls from glazed controls and icons:

- **Neutral controls** use solid or pre-mixed semantic tokens (`--san-text-disabled`, `--san-surface-disabled`, `--san-border-disabled`) without setting CSS `opacity`, so nested elements never stack transparency.
- **Glazed controls and icons** use the opacity primitives `--san-opacity-disabled-content` (`0.38`) and `--san-opacity-disabled-container` (`0.12`).

Selection uses `--san-selection-bg` (`var(--san-accent-container)`) and `--san-selection-fg` (`var(--san-accent-on-container)`), emitted in the theming scope so nested `[data-san-accent]` overrides re-evaluate both cleanly.

### Typography, sizing and borders

Every typography role emits the `font` shorthand (`--san-type-<role>`) and tracking (`--san-type-<role>-tracking`), plus atomic properties for Shadow DOM or partial overrides: `--san-type-<role>-family`, `--san-type-<role>-size`, `--san-type-<role>-line-height`, and `--san-type-<role>-weight`.

The 4px spacing scale includes `--san-space-px` (`1px`), `--san-space-0-5` (`0.125rem` / 2px), `--san-space-1-5` (`0.375rem` / 6px), and `--san-space-2-5` (`0.625rem` / 10px) for dense controls and icon-label gaps. Component and layout dimensions live separately in `tokens/foundation/size.tokens.json`: `--san-size-control-{xs,sm,md,lg}`, `--san-size-icon-{xs,sm,md,lg}`, `--san-size-target-min` (`2.75rem`), and `--san-size-measure` (`42rem`). Border widths use `--san-border-width-{sm,md,lg}` (`1px`, `2px`, `3px`), and pill corners use `--san-radius-full` (`9999px`).

### Elevation and shapes

`--san-elevation-0` emits zero-offset shadows rather than `none` so `box-shadow` transitions from level 0 to level 1+ animate smoothly without jumping. `--san-shape-lancet` and `--san-shape-ogive` are CSS-only `clip-path` polygon values (not emitted in DTCG).

### Breakpoints

Breakpoints are not custom properties: a media query cannot read one. Read them from `breakpoint` in `tokens/foundation/layout.tokens.json` and write the values into your queries, or let a preprocessor do it.

### Reduced motion

When the visitor asks for reduced motion (`prefers-reduced-motion: reduce`), the stylesheet sets every `--san-duration-*` token to `0ms`, so anything timed with the tokens changes instantly. A zero-length transition does not start, so it fires no `transitionend` event; code that waits for one should check the duration first. Animations or durations written without the tokens are not covered.

## Using the DTCG files

`tokens/sanctuary.resolver.json` declares the sets and two modifiers a DTCG resolver needs:

| Modifier | Contexts | Default |
|----------|----------|---------|
| `flavor` | `lauds`, `vespers`, `compline`, `matins` | `compline` |
| `accent` | `flavor` (keep the flavor's default) or any pigment | `flavor` |

Glazing, cast, focus ring (`--san-focus-ring`, `--san-focus-ring-color`), disabled surface/border, state layers and the CSS-only arch shapes (`--san-shape-lancet`, `--san-shape-ogive` `clip-path` polygons) are not in the token files: the format has no color functions or string type. They are defined in `src/emit/css.ts`.

## Using the plain palette

The palette holds resolved values for tools that do not want a token pipeline. It comes in two forms, with the same data:

| Entry point | For | How to read it |
|-------------|-----|----------------|
| `@sanctuary-ds/tokens/palette` | JavaScript and TypeScript, with types such as `FlavorId` and `PigmentId` | `import { flavors } from '@sanctuary-ds/tokens/palette';` |
| `@sanctuary-ds/tokens/palette.json` | Tools in any other language | Read `dist/palette.json` from the package |

Each top-level key below is a named export of the module:

```json
{ "flavors": { "compline": { "scheme": "dark", "accent": "cobalt",
    "colors": { "surface": { "hex": "#0d111b", "oklch": [0.18, 0.022, 265] } } } },
  "pigments": { "cobalt": { "hue": 259, "tones": { "300": "#9bc1fb" } } } }
```

Each flavor's `colors` holds every color the stylesheet declares for that flavor, named as its custom property without `--san-`: stone, ink and border, glass, accent, ANSI, status (`danger`, `danger-on-container`) and syntax (`syntax-keyword`). A port reads a status from here instead of choosing the pigment behind it.

It also lists the named windows (`windows`), the values of `data-san-window` (`windowModes`) and the glazings (`glazings`), each with a display name and a note, so a tool can offer the same choices as the stylesheet. `defaultFlavor`, `defaultGlazing` and `defaultWindow` name what the stylesheet shows before anyone chooses.

`fonts` lists each font family with its fallbacks, its generic family, and the weights the type scale uses, so a site loads exactly those. `styles` is `["normal"]` for every family today, because no type role sets an italic:

```json
"fonts": { "text": { "family": "Hanken Grotesk", "fallbacks": ["Inter", "system-ui"],
    "generic": "sans-serif", "weights": [400, 500, 600], "styles": ["normal"] } }
```

## Fonts

Sanctuary names its fonts but does not load them. Each key of `fonts` in `palette.json` is a font role, and the stylesheet exposes the same role as a custom property:

| Role | Custom property | Used by |
|------|-----------------|---------|
| `display` | `--san-font-family-display` | Display and headline type |
| `text` | `--san-font-family-text` | Titles, body and labels |
| `mono` | `--san-font-family-mono` | Code |
| `inscription` | `--san-font-family-inscription` | Carved overlines |

The match between a `fonts` key and its custom property is part of the contract, and a test keeps it true. Renaming a role is a breaking change.

### Hosting your own fonts

Load the families and weights listed in `fonts` with whatever your site uses (Google Fonts, Fontsource, self-hosted files). If your font is published under a different family name, for example `Cormorant Garamond Variable`, override the role on the root element:

```css
:root {
  --san-font-family-display: "Cormorant Garamond Variable", "Cormorant Garamond", Georgia, serif;
}
```

Override on `:root` (or `html`), not on a descendant. The type roles (`--san-type-*`) are declared on `:root` and resolve the family there, so an override on a nested element changes `font-family` declarations that read the role directly, but not the type roles.
