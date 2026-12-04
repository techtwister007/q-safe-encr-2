import type { TemplateDef } from '../types.ts';
import { screens } from './screens.ts';
import { pages } from './pages.ts';
import { shell } from './shell.ts';
import { css } from './styles.ts';
import * as core from '@vs/core';

export const BLUSH_PRESETS = [
  { key: 'blush', name: 'Blush (default)', colors: { ...core.BLUSH_COLORS } },
  { key: 'blush-plum', name: 'Blush and plum', colors: { primary: '#B0679A', accent: '#B0306A', background: '#FBF1F6', surface: '#FFFFFF', text: '#2A1B25', muted: '#6E5F69' } },
  { key: 'peach', name: 'Peach', colors: { primary: '#E08A5E', accent: '#C2410C', background: '#FFF4EC', surface: '#FFFFFF', text: '#2B2019', muted: '#6F6259' } },
  { key: 'sage', name: 'Sage', colors: { primary: '#6FA88D', accent: '#2F6B4F', background: '#F2F7F3', surface: '#FFFFFF', text: '#1E2A23', muted: '#5F6F66' } },
  { key: 'sunny', name: 'Sunny yellow', colors: { primary: '#F2B705', accent: '#B45309', background: '#FFFBEA', surface: '#FFFFFF', text: '#2B2412', muted: '#6B6140' } },
];

export const blush: Omit<TemplateDef, 'module'> & { module: TemplateDef['module'] } = {
  key: 'blush', siteTemplateKey: 'salon-blush', name: 'Blush',
  description: 'Soft, warm and airy. Blush backgrounds, white cards, large rounded corners and a dusty-rose primary.',
  defaultPalette: { ...core.BLUSH_COLORS },
  presets: BLUSH_PRESETS,
  tokens: [
    { key: 'primary', label: 'Primary', hint: 'Buttons, active tab, highlights' },
    { key: 'accent', label: 'Accent', hint: 'Small highlights and badges' },
    { key: 'background', label: 'Page background', hint: 'Behind the cards' },
    { key: 'surface', label: 'Cards', hint: 'Card and sheet background' },
    { key: 'text', label: 'Text', hint: 'Headings and body text' },
    { key: 'muted', label: 'Secondary text', hint: 'Captions and hints' },
  ],
  fonts: [{ family: 'Poppins', license: 'SIL Open Font License 1.1' }],
  screens: Object.keys(screens),
  sections: ['hero', 'services', 'offers', 'memberships', 'team', 'gallery', 'reviews', 'map_hours', 'faq'],
  thumbnails: { mobile: '/static/templates/blush-mobile.webp', desktop: '/static/templates/blush-desktop.webp' },
  module: { css, screens: { ...screens, ...pages }, shell: (p, r, tokens) => shell(p, r, tokens, p.x.cssHref) },
};
