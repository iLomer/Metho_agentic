/** The board's colours: one palette, drawn as 24-bit codes, as the basic 16 colours, or not at all. */

/** The colours the board names. */
export type Tone =
  | "text"
  | "dim"
  | "faint"
  | "line"
  | "border"
  | "accent"
  | "cyan"
  | "green"
  | "red"
  | "yellow"
  | "redLine"
  | "greenBg"
  | "redBg"
  | "yellowBg"
  | "pendBg"
  | "pill"
  | "code"
  | "head"
  | "box"
  | "side"
  | "sideSel";

export interface Style {
  fg?: Tone;
  bg?: Tone;
  bold?: boolean;
  /** Drawn half-way to the background (done cards). */
  faded?: boolean;
}

/** `none`: plain text; `basic`: the 16 colours every terminal has; `truecolor`: 24-bit colour. */
export type ColorMode = "none" | "basic" | "truecolor";

/** The background the palette is made for: fading mixes towards it. */
const BACKGROUND = "#18191e";

const mix = (a: string, b: string, t: number): string =>
  "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0")).join("");

const HEX: Record<Tone, string> = {
  text: "#e7e9ee",
  dim: "#9aa1ac",
  faint: "#626873",
  line: "#2b2f37",
  border: "#353a45",
  accent: "#8b7cf6",
  cyan: "#5ec4d4",
  green: "#6fdc9a",
  red: "#f47174",
  yellow: "#e5c15e",
  redLine: mix("#f47174", BACKGROUND, 0.45),
  greenBg: "#1b3a29",
  redBg: "#42232a",
  yellowBg: "#3b3420",
  pendBg: "#262930",
  pill: "#121317",
  code: "#e8b86a",
  head: "#c4b5fd",
  box: "#1f2229",
  side: "#1c1e24",
  sideSel: "#2a2f3c",
};

/** Foreground codes of the basic colours; "text" keeps the terminal's own. */
const BASIC_FG: Record<Tone, number> = {
  text: 39,
  dim: 37,
  faint: 90,
  line: 90,
  border: 90,
  accent: 95,
  cyan: 36,
  green: 32,
  red: 31,
  yellow: 33,
  redLine: 31,
  greenBg: 32,
  redBg: 31,
  yellowBg: 33,
  pendBg: 90,
  pill: 30,
  code: 33,
  head: 95,
  box: 39,
  side: 39,
  sideSel: 39,
};

/** Background codes of the basic colours, each with the foreground that reads on it (undefined keeps the style's own). */
const BASIC_BG: Partial<Record<Tone, [number, number | undefined]>> = {
  greenBg: [42, 30],
  redBg: [41, 30],
  yellowBg: [43, 30],
  pendBg: [100, 37],
  accent: [45, 30],
  sideSel: [100, undefined],
};

/** 24-bit colour where the terminal says it has it, the basic colours otherwise; none when colour is off. */
export function colorMode(color: boolean, env: Record<string, string | undefined>): ColorMode {
  if (!color) return "none";
  return /^(truecolor|24bit)$/i.test(env.COLORTERM ?? "") ? "truecolor" : "basic";
}

const rgb = (hex: string): string => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(";");

function truecolor(style: Style): string[] {
  const shade = (hex: string): string => (style.faded ? mix(hex, BACKGROUND, 0.5) : hex);
  const params = [`38;2;${rgb(shade(HEX[style.fg ?? "text"]))}`];
  if (style.bg) params.push(`48;2;${rgb(shade(HEX[style.bg]))}`);
  return params;
}

function basic(style: Style): string[] {
  const params = style.faded ? ["2"] : [];
  const onBg = style.bg ? BASIC_BG[style.bg] : undefined;
  if (onBg) return [...params, String(onBg[1] ?? BASIC_FG[style.fg ?? "text"]), String(onBg[0])];
  return [...params, String(BASIC_FG[style.fg ?? "text"])];
}

/** The escape code that sets `style` from a clean state; "" when colour is off. */
export function sgrOf(style: Style | undefined, mode: ColorMode): string {
  if (mode === "none") return "";
  if (!style) return "\u001b[0m";
  const params = ["0", ...(style.bold ? ["1"] : []), ...(mode === "truecolor" ? truecolor(style) : basic(style))];
  return `\u001b[${params.join(";")}m`;
}
