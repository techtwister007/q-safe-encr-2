import type { TemplateDef } from '../types.ts';
import { screens } from './screens.ts';
import { shell } from './shell.ts';
import { css } from './styles.ts';
import * as core from '@vs/core';

export const ORCHID_PRESETS = [
  { key: 'orchid', name: 'Orchid (default)', colors: { ...core.ORCHID_COLORS } },
  { key: 'rosewood', name: 'Rosewood', colors: { primary: '#C2417A', primary_2: '#E07BA8', accent: '#7C4DDB', background: '#FBEFF5', surface: '#FFFFFF', text: '#2A1722', muted: '#6E5563' } },
  { key: 'ocean', name: 'Ocean', colors: { primary: '#2A6FDB', primary_2: '#5FA2F5', accent: '#E0489B', background: '#EAF1FD', surface: '#FFFFFF', text: '#14213A', muted: '#53607F' } },
  { key: 'emerald', name: 'Emerald', colors: { primary: '#0F8F6E', primary_2: '#3CC49C', accent: '#D6409F', background: '#E9F7F2', surface: '#FFFFFF', text: '#10261F', muted: '#4F6B61' } },
  { key: 'sunset', name: 'Sunset', colors: { primary: '#E0561F', primary_2: '#F5934F', accent: '#7C4DDB', background: '#FDF0E8', surface: '#FFFFFF', text: '#2A1A12', muted: '#6F5A4D' } },
];

export const orchid: TemplateDef = {
  key: 'orchid', siteTemplateKey: 'salon-orchid', name: 'Orchid',
  description: 'Lavender and violet. Frosted cards, gradient buttons, photo-led service cards, round date picker and an expert row.',
  defaultPalette: { ...core.ORCHID_COLORS },
  presets: ORCHID_PRESETS,
  tokens: [
    { key: 'primary', label: 'Primary', hint: 'Buttons, active tab, highlights (deeper end of the gradient)' },
    { key: 'primary_2', label: 'Gradient light end', hint: 'The lighter colour of the button gradient' },
    { key: 'accent', label: 'Accent', hint: 'Notification dot and small highlights' },
    { key: 'background', label: 'Page background', hint: 'The lavender behind the cards' },
    { key: 'surface', label: 'Cards', hint: 'Card and sheet background' },
    { key: 'text', label: 'Text', hint: 'Headings and body text' },
    { key: 'muted', label: 'Secondary text', hint: 'Captions and hints' },
  ],
  fonts: [{ family: 'Plus Jakarta Sans', license: 'SIL Open Font License 1.1' }],
  screens: Object.keys(screens),
  sections: ['hero', 'services', 'offers', 'memberships', 'team', 'gallery', 'reviews', 'map_hours', 'faq'],
  thumbnails: { mobile: '/static/templates/orchid-mobile.webp', desktop: '/static/templates/orchid-desktop.webp' },
  module: { css, screens, shell: (p, r, tokens) => shell(p, r, tokens, p.x.cssHref) },
};
