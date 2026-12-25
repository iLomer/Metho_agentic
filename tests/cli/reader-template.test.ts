import { describe, expect, it } from "vitest";
import { fillReaderTemplate } from "../../src/cli/reader-template.js";

const values = { task: 'Say "hello" {chore}', files: "", chore: "check notes", project: "example" };

describe("fillReaderTemplate", () => {
  it("groups quoted text and substitutes inside the resulting arguments", () => {
    expect(fillReaderTemplate('"fake reader" "task: {task}" --chore={chore} "" {project}', values)).toEqual([
      "fake reader", 'task: Say "hello" {chore}', "--chore=check notes", "", "example",
    ]);
  });

  it("drops a whole optional part when any of its placeholders is empty", () => {
    expect(fillReaderTemplate('fake-reader [--label "{project} {files}"] [{chore}] {task}', values)).toEqual([
      "fake-reader", "check notes", values.task,
    ]);
  });

  it("keeps literal brackets inside quotes and expands a populated optional part", () => {
    expect(fillReaderTemplate('fake-reader "[literal {project}]" [-File "{files}"]', {
      ...values, files: "file [1].txt,file 2.txt",
    })).toEqual(["fake-reader", "[literal example]", "-File", "file [1].txt,file 2.txt"]);
  });
});
