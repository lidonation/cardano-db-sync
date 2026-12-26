import type {Page} from '@playwright/test';

import {contrast} from '../browser/contrast';

interface Sample {
  readonly text: string;
  readonly colour: string;
  readonly surface: string;
  readonly token: string;
  readonly floor: number;
}

/**
 * FLOOR-1 and FLOOR-2: the contrast of every visible text node and placeholder against the surface
 * it is painted on. axe reports text over pseudo-element fills as undecided rather than failed;
 * this decides it. Each failure names the surface token, so a regression points at one cell.
 */
export async function lowContrastText(page: Page): Promise<string[]> {
  const samples = await page.evaluate(paintedText);
  if (samples.length === 0) throw new Error('No visible text to measure');
  const failures = samples.flatMap(({text, colour, surface, token, floor}) => {
    const ratio = contrast(colour, surface);
    if (ratio >= floor) return [];
    return `${token}: "${text}" ${colour} on ${surface} is ${ratio.toFixed(2)}:1, needs ${floor}:1`;
  });
  return [...new Set(failures)];
}

/** Browser-only and self-contained, so Playwright can serialize it into the page. */
function paintedText(): Sample[] {
  type Colour = [number, number, number, number];
  const parse = (value: string): Colour => {
    const channels = (value.match(/[\d.]+/g) ?? []).map(Number);
    if (!/^rgba?\(/.test(value) || channels.length < 3) throw new Error(`Cannot measure ${value}`);
    return [channels[0], channels[1], channels[2], channels[3] ?? 1];
  };
  const over = (top: Colour, under: Colour): Colour => {
    const alpha = top[3] + under[3] * (1 - top[3]);
    if (alpha === 0) return [0, 0, 0, 0];
    const mix = (i: number) => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / alpha;
    return [mix(0), mix(1), mix(2), alpha];
  };
  const fade = (colour: Colour, opacity: string): Colour => [
    colour[0],
    colour[1],
    colour[2],
    colour[3] * Number(opacity),
  ];

  const root = getComputedStyle(document.documentElement);
  const surfaces = new Map<string, string>();
  for (const name of [
    'surface-base',
    'surface-sunken',
    'surface-accent-subtle',
    'surface-warm',
    'code-surface',
  ]) {
    // One probe each: a reused one would read back its last colour mid-transition.
    const probe = document.createElement('span');
    probe.style.color = root.getPropertyValue(`--dbs-${name}`);
    document.body.append(probe);
    const key = parse(getComputedStyle(probe).color).slice(0, 3).join(',');
    surfaces.set(key, [surfaces.get(key), name].filter(Boolean).join('/'));
    probe.remove();
  }

  /**
   * The text colour and the surface under it, composited through the element's background, its
   * covering pseudo-element fills and its ancestors. Opacity fades both, as the browser paints it.
   */
  const painted = (element: Element, textColour: Colour): {ink: Colour; surface: Colour} => {
    let ink = textColour;
    let surface: Colour = [0, 0, 0, 0];
    const paint = (layer: Colour) => {
      ink = over(ink, layer);
      surface = over(surface, layer);
    };
    for (let node: Element | null = element; node; node = node.parentElement) {
      const box = node.getBoundingClientRect();
      for (const pseudo of ['::after', '::before']) {
        const style = getComputedStyle(node, pseudo);
        if (style.content === 'none' || style.position !== 'absolute') continue;
        const covers =
          parseFloat(style.width) >= box.width * 0.9 &&
          parseFloat(style.height) >= box.height * 0.8;
        if (covers) paint(fade(parse(style.backgroundColor), style.opacity));
      }
      const style = getComputedStyle(node);
      if (style.backgroundImage !== 'none' && surface[3] < 1) {
        throw new Error('Text over a background image needs a pixel measurement');
      }
      paint(parse(style.backgroundColor));
      ink = fade(ink, style.opacity);
      surface = fade(surface, style.opacity);
    }
    paint([255, 255, 255, 1]);
    return {ink, surface};
  };

  const samples: Sample[] = [];
  const measure = (
    element: Element,
    style: CSSStyleDeclaration,
    textColour: Colour,
    text: string,
  ) => {
    const {ink, surface} = painted(element, textColour);
    const rgb = (colour: Colour) => `rgb(${colour.slice(0, 3).join(', ')})`;
    const size = parseFloat(style.fontSize);
    samples.push({
      text: text.trim().slice(0, 40),
      colour: rgb(ink),
      surface: rgb(surface),
      token: surfaces.get(surface.slice(0, 3).map(Math.round).join(',')) ?? 'no surface token',
      floor: size >= 24 || (size >= 19 && Number(style.fontWeight) >= 700) ? 3 : 4.5,
    });
  };

  const exempt = 'script, style, noscript, [disabled], [aria-disabled="true"]';
  const visible = (element: Element) => {
    const box = element.getBoundingClientRect();
    return (
      box.width > 1 &&
      box.height > 1 &&
      element.checkVisibility({opacityProperty: true, visibilityProperty: true})
    );
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const element = walker.currentNode.parentElement!;
    const text = walker.currentNode.textContent ?? '';
    if (!text.trim() || element.closest(exempt) || !visible(element)) continue;
    const style = getComputedStyle(element);
    // An SVG label is painted with `fill`, and is measured against the page, not other shapes.
    const colour = element instanceof SVGElement ? style.fill : style.color;
    measure(element, style, parse(colour), text);
  }
  for (const field of Array.from(
    document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'input[placeholder], textarea[placeholder]',
    ),
  )) {
    if (field.matches(exempt) || !visible(field)) continue;
    const style = getComputedStyle(field, '::placeholder');
    measure(field, style, fade(parse(style.color), style.opacity), field.placeholder);
  }
  return samples;
}
