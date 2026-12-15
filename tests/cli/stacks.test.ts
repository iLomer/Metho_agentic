import { describe, it, expect } from "vitest";
import {
  getStackDescription,
  getDefinitionOfDone,
} from "../../src/cli/stacks.js";

describe("getStackDescription", () => {
  it("returns Python FastAPI description with expected layers", () => {
    const result = getStackDescription("python-fastapi");

    expect(result).toContain("Python 3.11+");
    expect(result).toContain("FastAPI");
    expect(result).toContain("PostgreSQL or SQLite");
    expect(result).toContain("SQLAlchemy or Tortoise");
    expect(result).toContain("OpenAPI/Swagger");
  });

  it("returns Go description with expected layers", () => {
    const result = getStackDescription("go");

    expect(result).toContain("Go 1.22+");
    expect(result).toContain("net/http or Chi/Gin");
    expect(result).toContain("PostgreSQL via pgx or GORM");
    expect(result).toContain("Built-in testing package");
  });

  it("returns Vite + React description with expected layers", () => {
    const result = getStackDescription("vite-react");

    expect(result).toContain("Vite");
    expect(result).toContain("React 18+");
    expect(result).toContain("Tailwind CSS or CSS Modules");
    expect(result).toContain("React Router");
    expect(result).toContain("Zustand or Redux Toolkit");
  });

  it("returns Flutter description with expected layers", () => {
    const result = getStackDescription("flutter");

    expect(result).toContain("Dart");
    expect(result).toContain("Flutter widgets");
    expect(result).toContain("Riverpod or Bloc");
    expect(result).toContain("Firebase or custom API");
    expect(result).toContain("Flutter test framework");
  });
});

describe("getDefinitionOfDone", () => {
  it("returns Python FastAPI DoD with universal and stack-specific checks", () => {
    const result = getDefinitionOfDone("python-fastapi");

    expect(result).toContain("mypy type checking");
    expect(result).toContain("No `print()`");
    expect(result).toContain("No commented-out code");
    expect(result).toContain("proper HTTP status codes");
    expect(result).toContain("Pydantic models");
    expect(result).toContain("Database migrations");
    expect(result).toContain("/docs");
  });

  it("returns Go DoD with universal and stack-specific checks", () => {
    const result = getDefinitionOfDone("go");

    expect(result).toContain("`go build`");
    expect(result).toContain("`go vet`");
    expect(result).toContain("No `fmt.Println`");
    expect(result).toContain("No commented-out code");
    expect(result).toContain("`golangci-lint`");
    expect(result).toContain("Error values always checked");
    expect(result).toContain("Context propagated");
    expect(result).toContain("`go test ./...`");
  });

  it("returns Vite + React DoD with universal and stack-specific checks", () => {
    const result = getDefinitionOfDone("vite-react");

    expect(result).toContain("TypeScript compiles");
    expect(result).toContain("No `any`");
    expect(result).toContain("No `console.log`");
    expect(result).toContain("No commented-out code");
    expect(result).toContain("No layout shifts");
    expect(result).toContain("Responsive at 375px");
    expect(result).toContain("Route transitions");
    expect(result).toContain("`npm run build`");
    expect(result).toContain("browser console");
  });

  it("returns Flutter DoD with universal and stack-specific checks", () => {
    const result = getDefinitionOfDone("flutter");

    expect(result).toContain("`dart analyze`");
    expect(result).toContain("No `print()`");
    expect(result).toContain("No commented-out code");
    expect(result).toContain("iOS simulator");
    expect(result).toContain("Android emulator");
    expect(result).toContain("No hardcoded dimensions");
    expect(result).toContain("`flutter test`");
    expect(result).toContain("Responsive across screen sizes");
  });
});

function section(text: string, heading: string): string[] | undefined {
  const lines = text.split(/\r?\n/);
  const start = lines.indexOf(heading);
  if (start === -1) return undefined;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith("## "));
  const body = end === -1 ? rest : rest.slice(0, end);
  return body.filter((l) => l.trim() !== "");
}

const PRESETS = [
  "nextjs-supabase",
  "react-native",
  "nodejs-cli",
  "python-fastapi",
  "go",
  "vite-react",
  "flutter",
] as const;

describe("Gate section", () => {
  it.each(PRESETS)("%s has Gate commands and no prose", (stack) => {
    const gate = section(getDefinitionOfDone(stack), "## Gate");
    expect(gate).toBeDefined();
    expect(gate!.length).toBeGreaterThan(0);
    for (const line of gate!) {
      expect(line).not.toMatch(/^[-*>#]/);
      expect(line).not.toMatch(/(:|\w\.)$/);
    }
  });

  it("nodejs-cli gate runs tsc, build and test in order", () => {
    expect(section(getDefinitionOfDone("nodejs-cli"), "## Gate")).toEqual([
      "npx tsc --noEmit",
      "npm run build",
      "npm test",
    ]);
  });

  it("custom stack has no Gate section", () => {
    expect(getDefinitionOfDone("custom")).not.toContain("## Gate");
    expect(getDefinitionOfDone("custom", "Rust")).not.toContain("## Gate");
  });

  it.each(PRESETS)("%s lists protected paths including the definition of done", (stack) => {
    const paths = section(getDefinitionOfDone(stack), "## Protected paths");
    expect(paths).toContain("ai/workflows/definition-of-done.md");
  });
});
