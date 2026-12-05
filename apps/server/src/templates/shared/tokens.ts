import * as core from '@vs/core';

/**
 * `:root{...}` for one salon: the editable colours plus everything derived from them (soft/strong primary, text on
 * primary, readable ink colours, borders). The stylesheet only ever uses these variables.
 * Unreadable palettes are repaired here too (auto-fix), so a bad override can never ship unreadable text.
 */
export function tokensCss(theme: any, defaults: Record<string, string>, rules?: any) {
  const colors: Record<string, string> = { ...defaults, ...(theme?.colors ?? {}) };
  const safe = core.palette.autoFixPalette(colors, rules);
  const derived = core.palette.deriveTokens(safe);
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(safe)) vars[k.replace(/_/g, '-')] = v;
  Object.assign(vars, derived);
  const rgb = core.palette.parseHex(derived.shadow)!;
  vars['shadow-rgb'] = `${rgb.r} ${rgb.g} ${rgb.b}`;
  if (theme?.radius) vars['r-card'] = String(theme.radius).replace(/[^0-9a-z.%]/gi, '');
  return `:root{${Object.entries(vars).map(([k, v]) => `--${k}:${v}`).join(';')}}`;
}
