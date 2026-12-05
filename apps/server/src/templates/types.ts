
/** Palette preset shown in the Control Centre colour editor. */
export interface PalettePreset { key: string; name: string; colors: Record<string, string> }

/** One editable colour token of a template (shown in the colour editor). */
export interface TokenDef { key: string; label: string; hint: string }

/**
 * A customer-app template: layout, components and CSS, using design tokens only.
 * Register new templates in `registry.ts` (one line); nothing else in other templates changes.
 */
export interface TemplateDef {
  key: string;
  /** key of the `site_templates` row for the salon vertical */
  siteTemplateKey: string;
  name: string;
  description: string;
  defaultPalette: Record<string, string>;
  presets: PalettePreset[];
  tokens: TokenDef[];
  fonts: { family: string; license: string }[];
  /** screens the template implements (all of them are required; see docs/ADDING_A_TEMPLATE.md) */
  screens: string[];
  /** optional sections of the desktop website the template supports */
  sections: string[];
  thumbnails: { mobile: string; desktop: string };
  module: TemplateModule;
}

/** Everything a screen needs; filled in by the customer-app routes. */
export interface PageData {
  b: { id: string; slug: string; name: string; timezone: string; profile: any };
  base: string;
  d: any;
  customer: { id: string; name: string; phone: string } | null;
  flags: Record<string, any>;
  embed: boolean;
  preview: boolean;
  /** screen specific data */
  x: Record<string, any>;
}

export interface Rendered { redirect?: string; title: string; body: string; nav?: 'home' | 'appointments' | 'services' | 'profile' | null; robots?: boolean; description?: string; bare?: boolean; splash?: boolean; head?: string; status?: number; bodyClass?: string }

export type Screen = (p: PageData) => Rendered;

export interface TemplateModule {
  css: string;
  /** colour tokens as CSS custom properties for one salon */
  screens: Record<string, Screen>;
  /** wrap a rendered screen in the document (head, tokens, chrome, scripts) */
  shell: (p: PageData, r: Rendered, tokensCss: string) => string;
}
