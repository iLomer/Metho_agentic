// Splits a bash command into simple commands, for the read guard.
// Not a full shell parser: it knows quotes and escapes, comments, the separators ; & && || ( )
// and newlines, pipes and output redirection, which is all the guard needs to tell "prints a
// file" from the rest. At a here-doc (<<) or a PowerShell here-string it stops reading, since
// what follows is text, not commands: the guard lets through what it can't read.

/**
 * The simple commands in `cmd`, in order. Each is { words, piped, redirected }:
 * `piped` when its output goes into the next command, `redirected` when it goes to a file.
 * `2>`, `2>&1` and `>&2` don't count as redirecting the output away from the screen.
 */
export function simpleCommands(cmd) {
  const s = { out: [], cur: newCommand(), word: null };
  for (let i = 0; i < cmd.length; i++) {
    const next = step(cmd, i, s);
    if (next < 0) break;
    i = next;
  }
  endCommand(s, false);
  return s.out;
}

function newCommand() {
  return { words: [], piped: false, redirected: false };
}

function endWord(s) {
  if (s.word !== null) s.cur.words.push(s.word);
  s.word = null;
}

function endCommand(s, piped) {
  endWord(s);
  if (piped) s.cur.piped = true;
  if (s.cur.words.length > 0 || s.cur.redirected) s.out.push(s.cur);
  s.cur = newCommand();
}

const append = (s, text) => (s.word = (s.word ?? "") + text);

/** Reads the character at `i` and what belongs to it; returns the last index used, or -1 to stop. */
function step(cmd, i, s) {
  const c = cmd[i];
  if (c === "'") return quoted(cmd, i, s);
  if (c === '"') return doubleQuoted(cmd, i, s);
  if (c === "\\") {
    if (i + 1 < cmd.length && cmd[i + 1] !== "\n") append(s, cmd[i + 1]);
    return i + 1;
  }
  if (c === "#" && s.word === null) {
    const nl = cmd.indexOf("\n", i);
    return nl < 0 ? cmd.length : nl - 1;
  }
  if (c === "<" && cmd[i + 1] === "<" && cmd[i + 2] !== "<") return -1;
  if (c === "@" && s.word === null && /^["'][ \t]*\r?\n/.test(cmd.slice(i + 1, i + 5))) return -1;
  if (c === " " || c === "\t" || c === "\r") return endWord(s), i;
  if (c === "\n" || c === ";" || c === ")" || (c === "(" && s.word === null)) return endCommand(s, false), i;
  if (c === "&") return ampersand(cmd, i, s);
  if (c === "|") return pipe(cmd, i, s);
  if (c === ">") return redirect(cmd, i, s);
  append(s, c);
  return i;
}

function quoted(cmd, i, s) {
  const close = cmd.indexOf("'", i + 1);
  const end = close < 0 ? cmd.length : close;
  append(s, cmd.slice(i + 1, end));
  return end;
}

/** Inside double quotes a backslash escapes only " \ $ ` and a newline, as in bash. */
function doubleQuoted(cmd, i, s) {
  let j = i + 1;
  let text = "";
  while (j < cmd.length && cmd[j] !== '"') {
    if (cmd[j] === "\\" && j + 1 < cmd.length && '"\\$`\n'.includes(cmd[j + 1])) {
      if (cmd[j + 1] !== "\n") text += cmd[j + 1];
      j += 2;
    } else {
      text += cmd[j++];
    }
  }
  append(s, text);
  return j;
}

function ampersand(cmd, i, s) {
  if (cmd[i + 1] === ">") {
    endWord(s);
    s.cur.redirected = true;
    return cmd[i + 2] === ">" ? i + 2 : i + 1;
  }
  endCommand(s, false);
  return cmd[i + 1] === "&" ? i + 1 : i;
}

function pipe(cmd, i, s) {
  if (cmd[i + 1] === "|") return endCommand(s, false), i + 1;
  endCommand(s, true);
  return cmd[i + 1] === "&" ? i + 1 : i;
}

function redirect(cmd, i, s) {
  const fd = s.word !== null && /^\d$/.test(s.word) ? s.word : null;
  if (fd !== null) s.word = null;
  else endWord(s);
  const j = cmd[i + 1] === ">" ? i + 1 : i;
  // >&N copies the output to another stream, which still reaches the screen.
  if (cmd[j + 1] === "&") return j + 2;
  if (fd !== "2") s.cur.redirected = true;
  return j;
}
