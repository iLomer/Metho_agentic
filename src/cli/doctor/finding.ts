/** One thing `meto doctor` found wrong, in words an owner who doesn't read code can follow. */
export interface Finding {
  problem: string;
  means: string;
  /** The first line is the instruction; the rest is text to paste. */
  fix: string;
}
