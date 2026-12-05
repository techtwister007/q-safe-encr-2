export type Colors = Record<string, string>;
export interface ContrastIssue { token: string; against: string; ratio: number; min: number; message: string }
export type ContrastRule = [string, string, number, string];
export function parseHex(hex: string): { r: number; g: number; b: number } | null;
export function toHex(c: { r: number; g: number; b: number }): string;
export function luminance(hex: string): number;
export function contrast(a: string, b: string): number;
export function toHsl(hex: string): { h: number; s: number; l: number };
export function fromHsl(c: { h: number; s: number; l: number }): string;
export function mix(a: string, b: string, t: number): string;
export function onColor(bg: string): string;
export function ensureContrast(fg: string, bgs: string[], min: number): string;
export const CONTRAST_RULES: ContrastRule[];
export function checkPalette(colors: Colors, rules?: ContrastRule[]): { ok: boolean; issues: ContrastIssue[] };
export function autoFixPalette(colors: Colors, rules?: ContrastRule[]): Colors;
export function deriveTokens(colors: Colors): Record<string, string>;
