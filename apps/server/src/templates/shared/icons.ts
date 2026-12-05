import { ICONS } from './icons.generated.ts';

/** Inline reference to a Lucide icon in the page sprite. Decorative by default; pass `label` for a meaningful icon. */
export function icon(name: string, cls = '', label?: string) {
  if (!ICONS[name]) throw new Error(`Unknown icon ${name}; add it to scripts/build-assets.mjs`);
  return `<svg class="ic ${cls}"${label ? ` role="img" aria-label="${label}"` : ' aria-hidden="true" focusable="false"'}><use href="#i-${name}"/></svg>`;
}

/** Hidden sprite holding only the icons the page uses (no network request, no flash of missing icons). */
export function spriteFor(html: string) {
  const used = new Set([...html.matchAll(/href="#i-([a-z0-9-]+)"/g)].map((m) => m[1]));
  const symbols = [...used].filter((n) => ICONS[n]).map((n) => `<symbol id="i-${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${ICONS[n]}</symbol>`).join('');
  return `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>${symbols}</defs></svg>`;
}

/** Lucide icon to show for a service category / service, picked from its name. */
export function iconForService(name: string, iconName?: string | null) {
  if (iconName && ICONS[iconName]) return iconName;
  const n = name.toLowerCase();
  if (/bridal|makeup|make-up|party/.test(n)) return 'gem';
  if (/spa|massage|relax/.test(n)) return 'flower-2';
  if (/facial|skin|clean|glow|de-tan|bleach/.test(n)) return 'sparkles';
  if (/colour|color|highlight|balayage|tint|dye/.test(n)) return 'palette';
  if (/nail|mani|pedi/.test(n)) return 'hand';
  if (/beard|shave|groom|trim/.test(n)) return 'scissors';
  if (/wax|thread/.test(n)) return 'leaf';
  if (/hair|cut|style|keratin|smooth|botox|blow|wash/.test(n)) return 'scissors';
  if (/product|shampoo|serum|retail/.test(n)) return 'droplets';
  return 'sparkles';
}
