# Architecture

Sanctuary is a token pipeline: a small engine in `src/`, written in TypeScript and with no runtime dependencies, generates DTCG token files, a stylesheet and a palette as plain data. Themes for desktop applications are generated from that palette in the [`ports`](https://github.com/sanctuary-ds/ports) repository. Everything a consumer uses is generated; everything a maintainer edits is in `src/`.

## Pipeline

```text
src/palette.ts    ─┐
src/foundation.ts ├─► src/tokens.ts ─► tokens/*.tokens.json   (DTCG 2025.10, interchange)
src/color.ts      ─┘        │         ─► tokens/sanctuary.resolver.json
                            ├─► src/emit/css.ts   ─► dist/css/sanctuary.css
                            ├─► scripts/build.ts  ─► dist/palette.json
                            └─► src/emit/palette.ts ─► dist/palette.js, dist/palette.d.ts
```

The palette module and `palette.json` are two forms of one generated object, never edited by hand, and `pnpm run check` fails if either goes stale. The module exists so that bundlers keep only the keys a consumer imports; the JSON exists because the DTCG files use aliases, so a tool in another language would otherwise have to resolve them.

`pnpm run build` writes all of it. `pnpm run check` (also run by the test suite) fails when a generated file is stale.

## Token tiers

| Tier | Example token | Custom property | Depends on |
|------|---------------|-----------------|------------|
| 1. Pigment (primitive) | `pigment.cobalt.300` | `--_san-pigment-cobalt-300` (private) | Nothing |
| 2. Flavor roles | `surface.raised-2`, `glass.cobalt.container` | `--san-surface-raised-2`, `--san-glass-cobalt-container` | Flavor |
| 3. Semantic aliases | `accent.$root`, `danger.container`, `syntax.keyword` | `--san-accent`, `--san-danger-container` | Flavor, accent |
| 4. Light (CSS only) | glaze, cast, focus ring, disabled surface/border, selection, window | `--san-glaze-bg`, `--san-danger-glaze-bg`, `--san-cast-md`, `--san-focus-ring`, `--san-window` | Flavor, accent, glazing, window setting |

Components must read tiers 3 and 4 (and tier 2 for stone, ink and border). Reading a pigment directly bypasses the flavor and breaks contrast guarantees, so the stylesheet declares the pigments with the private `--_san-` prefix and the public API leaves them out.

Foundations (space, radius, type, motion, elevation geometry, layers) are flavor-independent and live beside tier 1.

## Color generation

Colors are computed in OKLCH and gamut-mapped to sRGB.

1. Each tone has a fixed lightness, shared by every pigment.
2. Chroma follows a bell curve over the ramp, scaled by the pigment's peak chroma.
3. Chroma is capped at 94% of the sRGB gamut boundary for that lightness and hue, so no color is clipped and none sits on the edge of the gamut.
4. Yellow pigments rotate their hue toward orange in the dark tones (`drift`), so they deepen to amber instead of olive.

Tokens store the OKLCH triple and a hex fallback, as the DTCG color module specifies. CSS uses `oklch()`; ports use hex.

## How switching works in CSS

```css
@layer sanctuary.tokens {
  :root, [data-san-flavor="compline"] { /* stone, glass roles, default accent, elevation */ }
  [data-san-flavor="lauds"]           { /* same properties, other values */ }
  [data-san-accent="ruby"]            { --san-accent: var(--san-glass-ruby); /* ... */ }
  :root, [data-san-*]                 { /* cast, status cast, focus ring, disabled, selection, state layers, default glaze and window */ }
  [data-san-glazing="flashed"]        { /* accent and status glaze overrides */ }
  [data-san-window="harmonic"]        { /* window stops: the accent and its neighbors */ }
}
```

Two rules of the cascade shape this file:

- **Order.** `:root` and an attribute selector have the same specificity. The default flavor is therefore emitted first, or a flavor attribute on `<html>` would lose to it.
- **Re-resolution.** `var()` is substituted on the element where a property is *declared*. A value that depends on another axis must be redeclared on every nested theming element, so each accent, glazing and window rule also matches descendants that carry a different theming attribute:

  ```css
  [data-san-accent="ruby"],
  [data-san-accent="ruby"] :is([data-san-flavor], [data-san-accent], [data-san-glazing], [data-san-window]):not([data-san-accent]) { ... }
  ```

Known limit: when the *same* axis is nested twice with a different axis in between (accent inside flavor inside accent), source order decides instead of the nearest ancestor. Set the attribute again on the inner element to be explicit.

## Decisions

| Decision | Choice | Reason | Trade-off |
|----------|--------|--------|-----------|
| Token format | DTCG 2025.10 (Format, Color, Resolver) | First stable revision; a vendor-neutral contract for Figma, Style Dictionary, Terrazzo and others | The spec has no string type and no color functions, so tier 4 cannot be expressed in it |
| Source of truth | Code in `src/`, DTCG is generated | The palette is parametric: 132 pigment tones and 4 flavors derive from a few numbers | Designers cannot edit token JSON directly; they change parameters |
| Language | TypeScript, run by Node's type stripping | Typed palette and token trees with no compile step; `tsc` only checks | Only erasable syntax (no enums or namespaces); TypeScript and `@types/node` are development dependencies |
| Build tooling | Own emitters, no runtime dependencies | Nothing to install for consumers; support for the 2025.10 revision in third-party tools could not be confirmed at the time | The emitters must be maintained; adopting Style Dictionary or Terrazzo later is possible because the DTCG files already exist |
| Color space | OKLCH, sRGB gamut | Perceptually even ramps and predictable contrast; sRGB keeps ports exact | Display P3 pigments are left for after `1.0.0`, as an addition |
| Accent model | Tonal ramps plus per-flavor role mapping | Guarantees contrast for any accent in any flavor | Less hand-tuned per flavor than a curated palette |
| Glazing | A separate axis, CSS only | Keeps the accent a pure color choice; needs `color-mix()` | Not portable through DTCG; ports receive solid colors |
| Window | A setting derived from the accent (`mono`, `harmonic`), not an axis | A window independent of the accent made cast light compete with the controls; ports ignore it anyway | A whole theme cannot be recolored against its accent with one attribute; the five named windows remain as fixed gradients to place by hand |
| Generated files | Committed | A review sees exactly which values each source change produces, which the API report cannot show because it lists names only | Diffs include generated output; `pnpm run check` guards drift |
| Prefix | `san` (`--san-*`, `data-san-*`, future `<san-button>`) | Short and unlikely to collide | None known |

## Browser support

The stylesheet relies on `@layer`, `oklch()`, `color-mix()` and `:is()` (widely available 2022–2023), plus `light-dark()` (Baseline 2024).

## Testing

`pnpm test` covers the contracts that are easy to break silently:

| Test | Guards |
|------|--------|
| OKLCH conversion against the DTCG color module example | The color maths |
| Ramps are in gamut and strictly darkening | Palette generation |
| Text, accent, `on` and `on-container` pairs reach 4.5:1 in every flavor | Accessibility |
| Every token has a type, a legal name and a resolvable alias | DTCG validity |
| Every `var(--san-*)` that is read is declared | Stylesheet integrity |
| The default flavor block precedes the others | Flavor switching on the root element |
| The package matches the committed API report | The [public API](public-api.md) |
| Generated files match the sources | Drift |

The `test` script passes the `test/*.test.ts` pattern to `node --test`. Without it, the default discovery only finds `.ts` files while type stripping is on, so a run without stripping would find nothing and pass; with it, that run fails. The pattern does not cover an empty run: `node --test` still exits successfully when a pattern matches no file.
