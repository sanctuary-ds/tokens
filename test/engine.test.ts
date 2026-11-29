import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { oklchToHex, hexToOklch, contrast } from '../src/color.ts';
import { FLAVORS, PIGMENTS, STATUS, TONES, WINDOW_TONES, buildPalette, harmony } from '../src/palette.ts';
import { buildTokens, cssName, flatten, groupTokens, resolveHex } from '../src/tokens.ts';
import { emitCss } from '../src/emit/css.ts';
import type { FlavorId, PigmentId } from '../src/palette.ts';
import type { DtcgColor } from '../src/tokens.ts';

/** A font as dist/palette.json lists it. */
interface FontData {
  family: string;
  fallbacks: string[];
  generic: string;
  weights: number[];
  styles: string[];
}

const palette = buildPalette();
const tokens = buildTokens(palette);
const flavorIds = Object.keys(FLAVORS) as FlavorId[];
const pigmentIds = Object.keys(PIGMENTS) as PigmentId[];
const data = JSON.parse(readFileSync(new URL('../dist/palette.json', import.meta.url), 'utf8'));

test('oklch converts to the sRGB hex given in the DTCG color module example', () => {
  assert.equal(oklchToHex([0.7016, 0.3225, 328.363]), '#ff00ff');
});

test('hex round-trips through oklch', () => {
  for (const hex of ['#000000', '#ffffff', '#3b6fd4', '#c0392b', '#f2c94c']) {
    assert.equal(oklchToHex(hexToOklch(hex)), hex);
  }
});

test('contrast matches the WCAG extremes', () => {
  assert.equal(contrast('#000000', '#ffffff'), 21);
  assert.equal(contrast('#777777', '#777777'), 1);
});

test('every pigment has a full ramp of in-gamut, strictly darkening tones', () => {
  for (const id of pigmentIds) {
    const ramp = palette.pigments[id];
    assert.deepEqual(Object.keys(ramp).map(Number), TONES);
    let previous = 2;
    for (const tone of TONES) {
      assert.match(ramp[tone].hex, /^#[0-9a-f]{6}$/);
      // Gamut mapping must not have clipped: the hex has to decode to the same color.
      const [l, c, h] = hexToOklch(ramp[tone].hex);
      const [expectedL, expectedC, expectedH] = ramp[tone].oklch;
      assert.ok(Math.abs(l - expectedL) < 0.006, `${id}.${tone} lightness clipped`);
      assert.ok(Math.abs(c - expectedC) < 0.004, `${id}.${tone} chroma clipped`);
      // Hue is only meaningful with some chroma; 8-bit rounding moves it by up to about 2°.
      const hueShift = Math.abs(((h - expectedH + 540) % 360) - 180);
      if (expectedC > 0.02) assert.ok(hueShift < 3, `${id}.${tone} hue shifted by ${hueShift.toFixed(1)}°`);
      assert.ok(l < previous, `${id}.${tone} is not darker than the previous tone`);
      previous = l;
    }
  }
});

test('text and accent roles meet WCAG AA against the surfaces of every flavor', () => {
  for (const flavor of flavorIds) {
    const hex = (path: string) => resolveHex(tokens, flavor, path);
    const surfaces = ['surface', 'surface.sunken', 'surface.raised-1', 'surface.raised-2', 'surface.raised-3', 'surface.raised-4'];
    const pass = (fg: string, bg: string) => {
      const ratio = contrast(hex(fg), hex(bg));
      assert.ok(ratio >= 4.5, `${flavor}: ${fg} on ${bg} is ${ratio.toFixed(2)}`);
    };
    for (const surface of surfaces) {
      for (const text of ['text', 'text.muted', 'text.subtle']) pass(text, surface);
    }
    // Every pairing the site's glass roles promise (/docs/foundations/color, /docs/accessibility).
    // Lume is light, not text, so it has no text guarantee; on sunken stone, accent text uses text.
    for (const id of pigmentIds) {
      const glass = `glass.${id}`;
      for (const surface of surfaces) {
        if (surface !== 'surface.sunken') pass(glass, surface);
        pass(`${glass}.text`, surface);
      }
      pass(`${glass}.text`, `${glass}.container`);
      pass(`${glass}.on`, glass);
      pass(`${glass}.on-container`, `${glass}.container`);
    }
  }
});

test('the focus ring uses outline properties in the accent, which clears 3:1 against all standard surfaces', () => {
  const css = emitCss(palette, tokens);
  assert.doesNotMatch(css, /--san-halo\b/);
  assert.match(css, /--san-focus-ring-width: 0\.125rem;/);
  assert.match(css, /--san-focus-ring-offset: 0\.125rem;/);
  assert.match(css, /--san-focus-ring-color: var\(--san-accent\);/);
  assert.match(css, /--san-focus-ring: var\(--san-focus-ring-width\) solid var\(--san-focus-ring-color\);/);
  const surfaces = ['surface', 'surface.sunken', 'surface.raised-1', 'surface.raised-2', 'surface.raised-3', 'surface.raised-4'];
  for (const flavor of flavorIds) {
    const hex = (path: string) => resolveHex(tokens, flavor, path);
    for (const id of pigmentIds) {
      for (const surface of surfaces) {
        const ratio = contrast(hex(`glass.${id}`), hex(surface));
        assert.ok(ratio >= 3, `${flavor}: focus ring in ${id} on ${surface} is ${ratio.toFixed(2)}`);
      }
    }
  }
});

function mixOklabHex(hexA: string, hexB: string, weightB: number): string {
  const toLab = (hex: string): [number, number, number] => {
    const [l, c, h] = hexToOklch(hex);
    const rad = (h * Math.PI) / 180;
    return [l, c * Math.cos(rad), c * Math.sin(rad)];
  };
  const [l1, a1, b1] = toLab(hexA);
  const [l2, a2, b2] = toLab(hexB);
  const w1 = 1 - weightB;
  const l = w1 * l1 + weightB * l2;
  const a = w1 * a1 + weightB * a2;
  const b = w1 * b1 + weightB * b2;
  return oklchToHex([l, Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360]);
}

function compositeSrgbHex(fgHex: string, alpha: number, bgHex: string): string {
  const ch = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
  const mix = (i: number) => Math.round(alpha * ch(fgHex, i) + (1 - alpha) * ch(bgHex, i)).toString(16).padStart(2, '0');
  return `#${mix(1)}${mix(3)}${mix(5)}`;
}

test('all glazing modes meet WCAG AA (>= 4.5:1) across all flavors, pigments, and standard surfaces', () => {
  const css = emitCss(palette, tokens);
  assert.doesNotMatch(css, /color-mix\(in oklch/);
  assert.match(css, /--san-glaze-bg-hover: color-mix\(in oklab, var\(--san-accent\), light-dark\(var\(--san-accent-text\), var\(--san-accent-lume\)\) 55%\);/);
  assert.match(css, /--san-glaze-fg: var\(--san-accent-on-container\);/);

  const surfaces = ['surface', 'surface.sunken', 'surface.raised-1', 'surface.raised-2', 'surface.raised-3', 'surface.raised-4'];
  for (const flavor of flavorIds) {
    const hex = (path: string) => resolveHex(tokens, flavor, path);
    const scheme = FLAVORS[flavor].scheme;
    for (const surface of surfaces) {
      const surfaceHex = hex(surface);
      for (const id of pigmentIds) {
        const glass = `glass.${id}`;
        const rootHex = hex(glass);
        const onHex = hex(`${glass}.on`);
        const onContainerHex = hex(`${glass}.on-container`);

        const potMetalBase = contrast(onHex, rootHex);
        assert.ok(potMetalBase >= 4.5, `${flavor} pot-metal base ${id}: ${potMetalBase.toFixed(2)}`);
        const hoverMixTarget = hex(scheme === 'light' ? `${glass}.text` : `${glass}.lume`);
        const potMetalHoverBg = mixOklabHex(rootHex, hoverMixTarget, 0.55);
        const potMetalHover = contrast(onHex, potMetalHoverBg);
        assert.ok(potMetalHover >= 4.5, `${flavor} pot-metal hover ${id}: ${potMetalHover.toFixed(2)}`);

        const flashedBaseBg = compositeSrgbHex(rootHex, 0.2, surfaceHex);
        const flashedBase = contrast(onContainerHex, flashedBaseBg);
        assert.ok(flashedBase >= 4.5, `${flavor} flashed base ${id} on ${surface}: ${flashedBase.toFixed(2)}`);
        const flashedHoverBg = compositeSrgbHex(rootHex, 0.32, surfaceHex);
        const flashedHover = contrast(onContainerHex, flashedHoverBg);
        assert.ok(flashedHover >= 4.5, `${flavor} flashed hover ${id} on ${surface}: ${flashedHover.toFixed(2)}`);
      }
    }
    assert.ok(contrast(hex('text'), hex('surface.raised-2')) >= 4.5, `${flavor} grisaille base`);
    assert.ok(contrast(hex('text'), hex('surface.raised-4')) >= 4.5, `${flavor} grisaille hover`);
  }
});

test('DTCG token files are structurally valid and every alias resolves', () => {
  for (const [file, tree] of Object.entries(tokens.files)) {
    for (const { path, token, type } of flatten(tree)) {
      assert.ok(type, `${file}: ${path.join('.')} has no $type`);
      for (const segment of path) {
        assert.ok(segment === '$root' || !/^\$|[{}.]/.test(segment), `${file}: bad name ${segment}`);
      }
      if (type === 'color' && typeof token.$value === 'object') {
        const value = token.$value as DtcgColor;
        assert.equal(value.colorSpace, 'oklch');
        assert.equal(value.components.length, 3);
        assert.match(value.hex, /^#[0-9a-f]{6}$/);
      }
    }
  }
  for (const flavor of flavorIds) {
    for (const { path, type } of flatten(tokens.files[`flavor/${flavor}.tokens.json`])) {
      if (type === 'color') assert.match(resolveHex(tokens, flavor, path.join('.')), /^#[0-9a-f]{6}$/);
    }
  }
});

test('the resolver document declares the DTCG 2025.10 version and schema', () => {
  // Resolver module 2025.10, section 4.1.2: the version MUST be `2025.10`.
  assert.equal(tokens.resolver.version, '2025.10');
  assert.equal(tokens.resolver.$schema, 'https://www.designtokens.org/schemas/2025.10/resolver.json');
  assert.equal(Object.keys(tokens.resolver)[0], '$schema', 'the schema comes first, as in the spec examples');
});

test('the stylesheet exposes every flavor, accent, glazing and window switch', () => {
  const css = emitCss(palette, tokens);
  for (const flavor of flavorIds) assert.ok(css.includes(`[data-san-flavor="${flavor}"]`), flavor);
  for (const id of pigmentIds) assert.ok(css.includes(`[data-san-accent="${id}"]`), id);
  // The shipped glazings and window modes are public API: removing one must fail here, not only in the CSS.
  const glazings = ['pot-metal', 'flashed', 'grisaille'];
  assert.deepEqual(Object.keys(palette.glazings), glazings);
  for (const id of glazings) assert.ok(css.includes(`[data-san-glazing="${id}"]`), id);
  const windowModes = ['mono', 'harmonic'];
  assert.deepEqual(Object.keys(palette.windowModes), windowModes);
  for (const id of windowModes) assert.ok(css.includes(`[data-san-window="${id}"]`), id);
  // Named windows are fixed gradients to place by hand, not a theme-wide switch.
  for (const id of Object.keys(palette.windows)) {
    assert.ok(css.includes(`--san-window-${id}: linear-gradient(`), id);
    assert.ok(!css.includes(`[data-san-window="${id}"]`), `${id} must not be a switch`);
  }
  // Every custom property that is read must also be declared somewhere.
  const declared = new Set([...css.matchAll(/(--san-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  for (const [, name] of css.matchAll(/var\((--san-[a-z0-9-]+)/g)) {
    assert.ok(declared.has(name), `${name} is used but never declared`);
  }
});

test('a glazing declared in the palette without CSS fails the build instead of shipping silently', () => {
  const glazings = { ...palette.glazings, stained: { name: 'Stained', note: 'Not implemented.' } };
  assert.throws(() => emitCss({ ...palette, glazings }, tokens), /glazing "stained"/);
});

test('a field name keeps one type across the published palette tables', () => {
  for (const window of Object.values(palette.windows)) assert.ok(Array.isArray(window.stops));
  for (const [id, mode] of Object.entries(palette.windowModes)) {
    assert.equal((mode as { stops?: unknown }).stops, undefined, `${id} describes its light in source, not stops`);
    assert.equal(typeof mode.source, 'string', id);
  }
});

test('a window mode declared in the palette without CSS fails the build instead of shipping silently', () => {
  const windowModes = { ...palette.windowModes, prism: { name: 'Prism', source: 'every pigment', note: 'Not implemented.' } };
  assert.throws(() => emitCss({ ...palette, windowModes }, tokens), /window mode "prism"/);
});

test('the palette data names the default of every theme axis', () => {
  // The defaults are public API: a consumer applies them before the user has chosen anything.
  assert.equal(data.defaultFlavor, 'compline');
  assert.equal(data.defaultGlazing, 'pot-metal');
  assert.equal(data.defaultWindow, 'mono');
  assert.ok(data.defaultGlazing in data.glazings);
  assert.ok(data.defaultWindow in data.windowModes);
});

test('the palette data lists each font family with exactly the weights the type scale uses', () => {
  const typography = tokens.files['foundation/typography.tokens.json'];
  const families = Object.fromEntries(groupTokens(typography.font.family));
  const scale = groupTokens(typography.type).map(([, role]) => role.$value);
  assert.deepEqual(Object.keys(data.fonts), Object.keys(families));
  for (const [id, font] of Object.entries(data.fonts as Record<string, FontData>)) {
    const stack = families[id].$value;
    assert.equal(font.family, stack[0], id);
    assert.deepEqual(font.fallbacks, stack.slice(1, -1), id);
    assert.equal(font.generic, stack.at(-1), id);
    const used = scale
      .filter((role) => role.fontFamily === `{font.family.${id}}`)
      .map((role) => role.fontWeight);
    assert.deepEqual(font.weights, [...new Set(used)].sort((a, b) => a - b), id);
    assert.deepEqual(font.styles, ['normal'], id);
  }
});

test('a group keeps its $root token and leaves out the other $ properties', () => {
  const root = { $value: 'root' };
  const named = { $value: 'named' };
  assert.deepEqual(groupTokens({ $type: 'color', $description: 'A group', $root: root, named }), [['$root', root], ['named', named]]);
});

test('the palette module holds the same data as palette.json', async () => {
  const module = await import(new URL('../dist/palette.js', import.meta.url).href);
  assert.deepEqual({ ...module }, data);
});

test('each flavor in the palette data holds every color the stylesheet declares for it, status and syntax included', () => {
  // Ports read colors from the palette; a color missing here would make a port map it again by hand.
  const files = (flavor: FlavorId) => [`flavor/${flavor}.tokens.json`, 'semantic.tokens.json'];
  for (const flavor of flavorIds) {
    const colors = data.flavors[flavor].colors;
    const declared = files(flavor).flatMap((file) => flatten(tokens.files[file]).filter(({ type }) => type === 'color'));
    for (const { path } of declared) {
      const name = cssName(path).slice('--san-'.length);
      assert.equal(colors[name]?.hex, resolveHex(tokens, flavor, path), `${flavor}: ${name}`);
    }
    assert.equal(Object.keys(colors).length, declared.length, flavor);
  }
  assert.equal(data.flavors.compline.colors.danger.hex, data.flavors.compline.colors['glass-ruby'].hex);
  assert.ok('danger-on-container' in data.flavors.compline.colors);
  assert.ok('syntax-keyword' in data.flavors.compline.colors);
});

test('every font in the palette data has the stylesheet variable of the same name', () => {
  // Consumers that host their own fonts map fonts.<role> onto --san-font-family-<role>.
  const css = emitCss(palette, tokens);
  for (const [role, font] of Object.entries(data.fonts as Record<string, FontData>)) {
    const declared = css.match(new RegExp(`--san-font-family-${role}: ([^;]+);`));
    assert.ok(declared, `--san-font-family-${role} is not declared`);
    assert.ok(declared[1].startsWith(`"${font.family}"`) || declared[1].startsWith(font.family), role);
  }
});

test('under reduced motion every duration token collapses to zero', () => {
  const css = emitCss(palette, tokens);
  const at = css.indexOf('@media (prefers-reduced-motion: reduce)');
  assert.ok(at >= 0, 'no reduced-motion rule in the stylesheet');
  const reduced = css.slice(at);
  // The names come from the motion tokens, not from the stylesheet, so no duration can be missed.
  const durations = flatten(tokens.files['foundation/motion.tokens.json'])
    .filter(({ type }) => type === 'duration')
    .map(({ path }) => cssName(path));
  assert.ok(durations.length > 0);
  for (const name of durations) assert.match(reduced, new RegExp(`${name}: 0ms;`), name);
});

test('a number token keeps a number value in every declaration of its custom property', () => {
  const css = emitCss(palette, tokens);
  const numbers = Object.entries(tokens.files)
    .filter(([file]) => file.startsWith('foundation/'))
    .flatMap(([, tree]) => flatten(tree))
    .filter(({ type }) => type === 'number')
    .map(({ path }) => cssName(path));
  assert.ok(numbers.length > 0);
  for (const name of numbers) {
    const values = [...css.matchAll(new RegExp(`${name}: ([^;]+);`, 'g'))].map((match) => match[1]);
    assert.ok(values.length > 0, `${name} is not declared`);
    for (const value of values) assert.match(value, /^-?\d+(\.\d+)?$/, `${name} is redeclared as ${value}`);
  }
});

test('each state layer mixes the content color at the opacity token of its state', () => {
  const css = emitCss(palette, tokens);
  for (const state of ['hover', 'focus', 'pressed']) {
    assert.ok(css.includes(`--san-opacity-${state}: `), `--san-opacity-${state} is not declared`);
    assert.ok(
      css.includes(`--san-state-layer-${state}: color-mix(in oklab, currentColor calc(var(--san-opacity-${state}) * 100%), transparent);`),
      `--san-state-layer-${state} does not read --san-opacity-${state}`,
    );
  }
});

test('pigment ramps are private custom properties that the stylesheet still resolves', () => {
  const css = emitCss(palette, tokens);
  assert.doesNotMatch(css, /--san-pigment-/, 'a pigment is declared or read under the public prefix');
  const declared = new Set([...css.matchAll(/(--_san-pigment-[a-z0-9-]+):/g)].map((match) => match[1]));
  assert.equal(declared.size, pigmentIds.length * TONES.length);
  for (const [, name] of css.matchAll(/var\((--_san-pigment-[a-z0-9-]+)\)/g)) assert.ok(declared.has(name), `${name} is read but not declared`);
});

test('each foundation file holds the groups of one concern', () => {
  const groups = Object.fromEntries(
    Object.entries(tokens.files)
      .filter(([file]) => file.startsWith('foundation/'))
      .map(([file, tree]) => [file, Object.keys(tree).filter((key) => !key.startsWith('$'))]),
  );
  assert.deepEqual(groups, {
    'foundation/space.tokens.json': ['space'],
    'foundation/size.tokens.json': ['size'],
    'foundation/layout.tokens.json': ['breakpoint', 'z'],
    'foundation/shape.tokens.json': ['radius', 'border'],
    'foundation/typography.tokens.json': ['font', 'type'],
    'foundation/motion.tokens.json': ['duration', 'ease'],
    'foundation/elevation.tokens.json': ['elevation'],
    'foundation/effect.tokens.json': ['blur', 'opacity', 'focus'],
  });
});

test("no flavor's default accent shares a pigment with a status", () => {
  // An accent on a status pigment renders the same color as that status: a primary action would read as an error.
  const statusPigments = new Map(Object.entries(STATUS).map(([status, pigment]) => [pigment, status]));
  for (const [id, flavor] of Object.entries(FLAVORS)) {
    assert.ok(!statusPigments.has(flavor.accent), `${id}: its accent ${flavor.accent} is the ${statusPigments.get(flavor.accent)} pigment`);
  }
});

test('breakpoints are DTCG tokens only, since custom properties cannot be read in a media query', () => {
  assert.deepEqual(Object.keys(tokens.files['foundation/layout.tokens.json'].breakpoint).filter((key) => !key.startsWith('$')), ['sm', 'md', 'lg', 'xl', '2xl']);
  assert.doesNotMatch(emitCss(palette, tokens), /--san-breakpoint-/);
});

test('stacking order is the z group, so no custom property is named layer', () => {
  const css = emitCss(palette, tokens);
  assert.doesNotMatch(css, /--san-layer-/);
  for (const level of ['base', 'raised', 'sticky', 'overlay', 'modal', 'toast', 'tooltip']) {
    assert.match(css, new RegExp(`--san-z-${level}: \\d+;`), `--san-z-${level} is not declared as a number`);
  }
});

test('the harmony stops behind the harmonic window are private custom properties', () => {
  const css = emitCss(palette, tokens);
  assert.doesNotMatch(css, /--san-harmony-/, 'a harmony stop is declared or read under the public prefix');
  for (const stop of 'abc') assert.ok(css.includes(`--_san-harmony-${stop}: `), `--_san-harmony-${stop} is not declared`);
});

test('white light is a token, and the glass sheen is drawn with it', () => {
  const css = emitCss(palette, tokens);
  assert.match(css, /--san-light: oklch\(1 0 0\);/);
  const sheen = css.match(/--san-glaze-sheen: ([^;]+);/)![1];
  assert.ok(sheen.includes('var(--san-light)'), sheen);
  assert.ok(!/oklch\(1 0 0 \//.test(css), 'white light written as a literal');
});

test('the npm package ships only the stylesheet, the palette and the token files', (t) => {
  // pnpm sets npm_execpath for the scripts it runs; a bare `node --test` cannot pack, so it skips.
  // The jobs that run `pnpm test`, in CI and in the release workflow, run this check.
  const pnpm = process.env.npm_execpath;
  if (!pnpm || !/pnpm/.test(pnpm)) return t.skip('run through pnpm to check the package contents');
  const [command, args] = /\.c?js$/.test(pnpm)
    ? [process.execPath, [pnpm, 'pack', '--dry-run', '--json']]
    : [pnpm, ['pack', '--dry-run', '--json']];
  const result = spawnSync(command, args, { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  // pnpm may print lifecycle output before the JSON result, so parse from its first brace.
  const start = result.stdout.indexOf('{');
  assert.ok(start >= 0, `pnpm pack printed no JSON:\n${result.stdout}`);
  const { files } = JSON.parse(result.stdout.slice(start));
  const roots = [...new Set(files.map(({ path }: { path: string }) => path.split('/')[0]))].sort();
  assert.deepEqual(roots, ['LICENSE', 'README.md', 'dist', 'package.json', 'tokens']);
});

test('the harmonic window leads each accent with its two neighbors on the hue wheel', () => {
  assert.deepEqual(harmony('cobalt'), ['azure', 'cobalt', 'indigo']);
  // The wheel is circular: rose (3°) sits between murrey (342°) and ruby (24°).
  assert.deepEqual(harmony('ruby'), ['rose', 'ruby', 'ember']);
  assert.deepEqual(harmony('rose'), ['murrey', 'rose', 'ruby']);

  const css = emitCss(palette, tokens);
  const blockOf = (selector: string) => css.slice(css.indexOf(selector), css.indexOf('}', css.indexOf(selector)));
  const stops = (id: PigmentId) => harmony(id).map((pigment, i) => `--_san-harmony-${'abc'[i]}: var(--_san-pigment-${pigment}-${WINDOW_TONES[i]});`);
  for (const id of pigmentIds) {
    for (const stop of stops(id)) assert.ok(blockOf(`[data-san-accent="${id}"]`).includes(stop), `${id}: ${stop}`);
  }
  // A flavor's default accent needs its harmony too, before any accent attribute is set.
  for (const flavor of flavorIds) {
    for (const stop of stops(FLAVORS[flavor].accent)) assert.ok(blockOf(`[data-san-flavor="${flavor}"] {`).includes(stop), `${flavor}: ${stop}`);
  }
  const harmonic = blockOf('[data-san-window="harmonic"]');
  for (const stop of 'abc') assert.ok(harmonic.includes(`--san-window-${stop}: var(--_san-harmony-${stop});`), stop);
  // Mono is the default and can also be set explicitly, to opt out inside a harmonic scope.
  assert.ok(blockOf('[data-san-window="mono"]').includes('--san-window-b: var(--san-accent);'));
});

test('the default flavor is declared first so that any flavor attribute on the root overrides it', () => {
  const css = emitCss(palette, tokens);
  const rootAt = css.indexOf(':root,\n[data-san-flavor=');
  assert.ok(rootAt > 0, 'default flavor block not found');
  for (const flavor of flavorIds) {
    assert.ok(css.indexOf(`[data-san-flavor="${flavor}"] {`) > rootAt, `${flavor} is declared before the default`);
  }
});

test('committed build outputs are up to date with the sources', () => {
  const script = fileURLToPath(new URL('../scripts/build.ts', import.meta.url));
  execFileSync(process.execPath, [script, '--check'], { stdio: 'pipe' });
});

test('the build check fails on a generated file that the sources no longer produce', () => {
  const repo = fileURLToPath(new URL('..', import.meta.url));
  const copy = mkdtempSync(join(tmpdir(), 'sanctuary-check-'));
  try {
    for (const dir of ['scripts', 'src', 'tokens', 'dist']) cpSync(join(repo, dir), join(copy, dir), { recursive: true });
    cpSync(join(repo, 'package.json'), join(copy, 'package.json'));
    // Stands in for the token file of a flavor that was renamed or removed.
    writeFileSync(join(copy, 'tokens/flavor/vigils.tokens.json'), '{}\n');
    writeFileSync(join(copy, 'tokens/flavor/.DS_Store'), '');
    const result = spawnSync(process.execPath, [join(copy, 'scripts/build.ts'), '--check'], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /tokens\/flavor\/vigils\.tokens\.json/);
    assert.doesNotMatch(result.stderr, /\.DS_Store/, 'hidden files are not build output');
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});

test('status glaze and cast tokens are pre-derived in ANY_SCOPE and every glazing block', () => {
  const css = emitCss(palette, tokens);
  const blockOf = (selector: string) => css.slice(css.indexOf(selector), css.indexOf('}', css.indexOf(selector)));
  const anyScope = blockOf(':root, [data-san-flavor], [data-san-accent], [data-san-glazing], [data-san-window]');
  const glazeProps = ['bg', 'bg-hover', 'fg', 'border', 'sheen', 'glow', 'blur'];
  const castProps = ['sm', 'md', 'lg'];

  for (const status of Object.keys(STATUS)) {
    for (const size of castProps) {
      assert.ok(anyScope.includes(`--san-${status}-cast-${size}:`), `ANY_SCOPE missing --san-${status}-cast-${size}`);
    }
    for (const prop of glazeProps) {
      assert.ok(anyScope.includes(`--san-${status}-glaze-${prop}:`), `ANY_SCOPE missing --san-${status}-glaze-${prop}`);
      for (const glazing of Object.keys(palette.glazings)) {
        const glazingBlock = blockOf(`[data-san-glazing="${glazing}"]`);
        assert.ok(glazingBlock.includes(`--san-${status}-glaze-${prop}:`), `${glazing} missing --san-${status}-glaze-${prop}`);
      }
    }
    const potMetal = blockOf('[data-san-glazing="pot-metal"]');
    assert.ok(
      potMetal.includes(`--san-${status}-glaze-bg-hover: color-mix(in oklab, var(--san-${status}), light-dark(var(--san-${status}-text), var(--san-${status}-lume)) 55%);`),
      `pot-metal ${status} bg-hover`,
    );
    const flashed = blockOf('[data-san-glazing="flashed"]');
    assert.ok(flashed.includes(`--san-${status}-glaze-fg: var(--san-${status}-on-container);`), `flashed ${status} fg`);
    assert.ok(flashed.includes(`--san-${status}-glaze-glow: var(--san-${status}-cast-sm);`), `flashed ${status} glow`);
  }
});

test('every typography role emits shorthand plus atomic family, size, line-height, weight, and tracking tokens', () => {
  const css = emitCss(palette, tokens);
  const roles = groupTokens(tokens.files['foundation/typography.tokens.json'].type);
  assert.equal(roles.length, 18);
  for (const [role] of roles) {
    for (const suffix of ['', '-family', '-size', '-line-height', '-weight', '-tracking']) {
      assert.match(css, new RegExp(`--san-type-${role}${suffix}:`), `missing --san-type-${role}${suffix}`);
    }
  }
});

test('disabled surface/border and selection tokens are emitted in ANY_SCOPE and resolve in every flavor', () => {
  const css = emitCss(palette, tokens);
  const blockOf = (selector: string) => css.slice(css.indexOf(selector), css.indexOf('}', css.indexOf(selector)));
  const anyScope = blockOf(':root, [data-san-flavor], [data-san-accent], [data-san-glazing], [data-san-window]');

  assert.ok(
    anyScope.includes('--san-surface-disabled: color-mix(in oklab, var(--san-text) calc(var(--san-opacity-disabled-container) * 100%), transparent);'),
    'missing --san-surface-disabled in ANY_SCOPE',
  );
  assert.ok(
    anyScope.includes('--san-border-disabled: color-mix(in oklab, var(--san-border-strong) calc(var(--san-opacity-disabled-content) * 100%), transparent);'),
    'missing --san-border-disabled in ANY_SCOPE',
  );
  assert.ok(anyScope.includes('--san-selection-bg: var(--san-accent-container);'), 'missing --san-selection-bg in ANY_SCOPE');
  assert.ok(anyScope.includes('--san-selection-fg: var(--san-accent-on-container);'), 'missing --san-selection-fg in ANY_SCOPE');

  for (const flavor of flavorIds) {
    const flavorBlock = blockOf(`[data-san-flavor="${flavor}"] {`);
    assert.ok(!flavorBlock.includes('--san-selection-bg:'), `${flavor} block must not duplicate --san-selection-bg`);
    assert.ok(!flavorBlock.includes('--san-selection-fg:'), `${flavor} block must not duplicate --san-selection-fg`);
    assert.match(resolveHex(tokens, flavor, 'selection.bg'), /^#[0-9a-f]{6}$/);
    assert.match(resolveHex(tokens, flavor, 'selection.fg'), /^#[0-9a-f]{6}$/);
  }
});

test('the spacing scale includes intermediate 1-5 and 2-5 steps', () => {
  const css = emitCss(palette, tokens);
  assert.match(css, /--san-space-1-5: 0\.375rem;/);
  assert.match(css, /--san-space-2-5: 0\.625rem;/);
  assert.ok('1-5' in tokens.files['foundation/space.tokens.json'].space);
  assert.ok('2-5' in tokens.files['foundation/space.tokens.json'].space);
});

test('the stylesheet wraps rules in @layer sanctuary.tokens', () => {
  const css = emitCss(palette, tokens);
  assert.match(css, /^\/\* Sanctuary design tokens\. Generated by scripts\/build\.ts; do not edit by hand\. \*\/\n\n@layer sanctuary\.tokens \{\n/);
  assert.ok(css.endsWith('\n}\n'), 'stylesheet does not end with closing layer brace');
});

test('size scale includes xs control/icon, target.min, and dedicated foundation/size.tokens.json', () => {
  const css = emitCss(palette, tokens);
  assert.match(css, /--san-size-control-xs: 1\.5rem;/);
  assert.match(css, /--san-size-icon-xs: 0\.75rem;/);
  assert.match(css, /--san-size-target-min: 2\.75rem;/);

  const sizeFile = tokens.files['foundation/size.tokens.json'] as {
    size: {
      control: Record<string, { $value?: { value: number; unit: string } }>;
      icon: Record<string, { $value?: { value: number; unit: string } }>;
      target: Record<string, { $value?: { value: number; unit: string } }>;
      measure: { $value: { value: number; unit: string } };
    };
  };
  assert.deepEqual(sizeFile.size.control.xs.$value, { value: 1.5, unit: 'rem' });
  assert.deepEqual(sizeFile.size.icon.xs.$value, { value: 0.75, unit: 'rem' });
  assert.deepEqual(sizeFile.size.target.min.$value, { value: 2.75, unit: 'rem' });
  assert.deepEqual(sizeFile.size.measure.$value, { value: 42, unit: 'rem' });
  assert.deepEqual(Object.keys(sizeFile.size.control).filter((k) => !k.startsWith('$')), ['xs', 'sm', 'md', 'lg']);
  assert.deepEqual(Object.keys(sizeFile.size.icon).filter((k) => !k.startsWith('$')), ['xs', 'sm', 'md', 'lg']);
});

test('foundation units and naming cleanup: border.width (sm/md/lg), space (px in px, 0-5), radius.full in px', () => {
  const css = emitCss(palette, tokens);

  assert.match(css, /--san-border-width-sm: 1px;/);
  assert.match(css, /--san-border-width-md: 2px;/);
  assert.match(css, /--san-border-width-lg: 3px;/);
  assert.doesNotMatch(css, /--san-border-width-(hairline|came|heavy)\b/);

  assert.match(css, /--san-space-px: 1px;/);
  assert.match(css, /--san-space-0-5: 0\.125rem;/);
  assert.doesNotMatch(css, /--san-space-half\b/);

  assert.match(css, /--san-radius-full: 9999px;/);

  const spaceFile = tokens.files['foundation/space.tokens.json'] as {
    space: Record<string, { $value?: { value: number; unit: string } }>;
  };
  assert.deepEqual(spaceFile.space.px.$value, { value: 1, unit: 'px' });
  assert.deepEqual(spaceFile.space['0-5'].$value, { value: 0.125, unit: 'rem' });
  assert.ok(!('half' in spaceFile.space), 'space.half must not exist');
  assert.deepEqual(
    Object.keys(spaceFile.space).filter((k) => !k.startsWith('$')).sort(),
    ['0', '0-5', '1', '1-5', '10', '12', '16', '2', '2-5', '20', '24', '3', '32', '4', '5', '6', '8', 'px'],
  );

  const shapeFile = tokens.files['foundation/shape.tokens.json'] as {
    radius: Record<string, { $value?: { value: number; unit: string } }>;
  };
  assert.deepEqual(shapeFile.radius.full.$value, { value: 9999, unit: 'px' });
});

test('border color roles replace lead and coexist with border.width in DTCG, CSS, and palette.json', () => {
  const css = emitCss(palette, tokens);
  assert.match(css, /--san-border:/);
  assert.match(css, /--san-border-subtle:/);
  assert.match(css, /--san-border-strong:/);
  assert.match(css, /--san-border-came:/);
  assert.match(css, /--san-border-width-sm: 1px;/);
  assert.doesNotMatch(css, /--san-lead\b|--san-lead-/);

  const shapeFile = tokens.files['foundation/shape.tokens.json'] as {
    border: { width: Record<string, { $value?: { value: number; unit: string } }> };
  };
  assert.deepEqual(shapeFile.border.width.sm.$value, { value: 1, unit: 'px' });

  for (const flavor of flavorIds) {
    const flavorTree = tokens.files[`flavor/${flavor}.tokens.json`] as {
      border: Record<string, unknown>;
    };
    assert.ok('border' in flavorTree, `${flavor} DTCG missing border group`);
    assert.ok(!('lead' in flavorTree), `${flavor} DTCG still has lead group`);
    assert.deepEqual(
      Object.keys(flavorTree.border).filter((k) => k === '$root' || !k.startsWith('$')),
      ['subtle', '$root', 'strong', 'came'],
    );

    const colors = data.flavors[flavor].colors as Record<string, unknown>;
    for (const key of ['border', 'border-subtle', 'border-strong', 'border-came']) {
      assert.ok(key in colors, `${flavor} palette.json missing ${key}`);
    }
    assert.equal(
      Object.keys(colors).some((k) => k === 'lead' || k.startsWith('lead-')),
      false,
      `${flavor} palette.json still has lead* keys`,
    );
  }
});

test('glass, accent, and status roles use text, container, and on-container with zero remaining pane, on-pane, or ink tokens', () => {
  const css = emitCss(palette, tokens);
  assert.doesNotMatch(css, /--san-[a-z0-9-]*-(pane|on-pane|ink)\b/);
  assert.match(css, /--san-window-a: var\(--san-accent-container\);/);
  assert.match(css, /--san-accent-text:/);
  assert.match(css, /--san-accent-container:/);
  assert.match(css, /--san-accent-on-container:/);

  for (const flavor of flavorIds) {
    const colors = data.flavors[flavor].colors as Record<string, unknown>;
    assert.equal(
      Object.keys(colors).some((k) => /-(pane|on-pane|ink)$/.test(k)),
      false,
      `${flavor} palette.json still has -pane, -on-pane, or -ink keys`,
    );
    for (const role of ['text', 'container', 'on-container']) {
      assert.ok(`accent-${role}` in colors, `${flavor} palette.json missing accent-${role}`);
      for (const status of Object.keys(STATUS)) {
        assert.ok(`${status}-${role}` in colors, `${flavor} palette.json missing ${status}-${role}`);
      }
      for (const id of pigmentIds) {
        assert.ok(`glass-${id}-${role}` in colors, `${flavor} palette.json missing glass-${id}-${role}`);
      }
    }
  }
});
