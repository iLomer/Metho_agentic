// Splits a shell command (bash or PowerShell) into simple commands, for the read guard.
// Not a full shell parser: it knows quotes, the separators ; & && || and newlines, pipes,
// and output redirection, which is all the guard needs to tell "prints a file" from the rest.

/**
 * The simple commands in `cmd`, in order. Each is { words, piped, redirected }:
 * `piped` when its output goes into another command, `redirected` when it goes to a file.
 * Quotes are removed from the words; `2>` and `2>&1` don't count as redirecting the output.
 */
export function simpleCommands(cmd) {
  const out = [];
  let cur = newCommand();
  let word = null;
  const endWord = () => {
    if (word !== null) cur.words.push(word);
    word = null;
  };
  const endCommand = (piped) => {
    endWord();
    if (piped) cur.piped = true;
    if (cur.words.length > 0 || cur.redirected) out.push(cur);
    cur = newCommand();
  };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (c === "'" || c === '"') {
      const close = cmd.indexOf(c, i + 1);
      const end = close < 0 ? cmd.length : close;
      word = (word ?? "") + cmd.slice(i + 1, end);
      i = end;
    } else if (c === "\\" && i + 1 < cmd.length && cmd[i + 1] === "\n") {
      i++;
    } else if (c === " " || c === "\t") {
      endWord();
    } else if (c === "\n" || c === ";" || c === "&") {
      if (c === "&" && cmd[i - 1] === ">") continue;
      endCommand(false);
      if (c === "&" && cmd[i + 1] === "&") i++;
    } else if (c === "|") {
      const or = cmd[i + 1] === "|";
      endCommand(!or);
      if (or) i++;
    } else if (c === ">") {
      const fd = word;
      if (fd !== null && /^\d$/.test(fd)) word = null;
      else endWord();
      if (fd !== "2") cur.redirected = true;
      if (cmd[i + 1] === ">") i++;
      if (cmd[i + 1] === "&") i += 2;
    } else {
      word = (word ?? "") + c;
    }
  }
  endCommand(false);
  return out;
}

function newCommand() {
  return { words: [], piped: false, redirected: false };
}
