import { createHash } from 'node:crypto';
import type { TemplateDef } from './types.ts';
import { blush } from './blush/index.ts';
import { orchid } from './orchid/index.ts';

/**
 * Template registry: one entry per customer-app template. To add a template, create `templates/<key>/` and add it here
 * (see docs/ADDING_A_TEMPLATE.md). Nothing in other templates changes.
 */
export const UI_TEMPLATES: Record<string, TemplateDef> = {
  blush,
  orchid,
};

export const uiTemplate = (key: string | null | undefined) => (key ? UI_TEMPLATES[key] ?? null : null);

/** Stylesheet text and its cache-busting hash, per template. */
export const templateCss = (t: TemplateDef) => ({ css: t.module.css, v: createHash('sha1').update(t.module.css).digest('hex').slice(0, 10) });

/** What the Control Centre needs to show the picker and the colour editor. */
export function listUiTemplates() {
  return Object.values(UI_TEMPLATES).map((t) => ({ key: t.key, site_template: t.siteTemplateKey, name: t.name, description: t.description, default_palette: t.defaultPalette, presets: t.presets, tokens: t.tokens, fonts: t.fonts, screens: t.screens, sections: t.sections, thumbnails: t.thumbnails }));
}
