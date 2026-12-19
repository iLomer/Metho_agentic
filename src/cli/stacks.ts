import type { TechStack } from "./types.js";
import { inManager, type PackageManager } from "./package-manager.js";
import { STACK_DESCRIPTIONS } from "./stack-descriptions.js";
import { CUSTOM_STACK_GUIDELINES, STACK_GUIDELINES, STACK_RULES_POINTER } from "./stack-guidelines.js";

/**
 * Definition of Done criteria for the Next.js + Supabase stack.
 */
const NEXTJS_SUPABASE_DOD = `## Universal Checks
- [ ] TypeScript compiles with no errors (\`npx tsc --noEmit\`)
- [ ] No \`any\` types in changed files
- [ ] No \`console.log\` in committed code
- [ ] No commented-out code in committed files
- [ ] Error states handled (loading, empty, error UI)

## Stack-Specific Checks
- [ ] Supabase migrations applied and tested locally
- [ ] Environment variables documented in \`.env.example\`
- [ ] Responsive on mobile (tested at 375px width minimum)
- [ ] API routes return proper HTTP status codes
- [ ] Row-level security policies reviewed for new tables`;

/**
 * Definition of Done criteria for the React Native stack.
 */
const REACT_NATIVE_DOD = `## Universal Checks
- [ ] TypeScript compiles with no errors (\`npx tsc --noEmit\`)
- [ ] No \`any\` types in changed files
- [ ] No \`console.log\` in committed code
- [ ] No commented-out code in committed files
- [ ] Error states handled (loading, empty, error UI)

## Stack-Specific Checks
- [ ] Runs on iOS simulator without crash
- [ ] Runs on Android emulator without crash
- [ ] Navigation works (forward, back, deep links if applicable)
- [ ] No hardcoded dimensions (use responsive units)
- [ ] Keyboard does not obscure input fields`;

/**
 * Definition of Done criteria for the Node.js CLI stack.
 */
const NODEJS_CLI_DOD = `## Universal Checks
- [ ] TypeScript compiles with no errors (\`npx tsc --noEmit\`)
- [ ] No \`any\` types in changed files
- [ ] No \`console.log\` in committed code
- [ ] No commented-out code in committed files
- [ ] Error states handled (graceful error messages, no stack traces for users)

## Stack-Specific Checks
- [ ] Help text present and accurate (\`--help\`)
- [ ] Exit codes correct (0 for success, 1 for errors)
- [ ] Unit tests pass (\`npm test\`)
- [ ] CLI runs without crash on a clean install (\`npx\`)
- [ ] No hardcoded file paths (use platform-agnostic path resolution)`;

/**
 * Definition of Done criteria for a custom stack.
 */
const CUSTOM_STACK_DOD = `## Universal Checks
- [ ] TypeScript compiles with no errors (\`npx tsc --noEmit\`)
- [ ] No \`any\` types in changed files
- [ ] No \`console.log\` in committed code
- [ ] No commented-out code in committed files
- [ ] Error states handled

## Stack-Specific Checks
*Add stack-specific checks here based on your chosen technology.*`;

/**
 * Definition of Done criteria for the Python (FastAPI) stack.
 */
const PYTHON_FASTAPI_DOD = `## Universal Checks
- [ ] mypy type checking passes with no errors
- [ ] No \`print()\` statements in committed code
- [ ] No commented-out code in committed files
- [ ] Error states handled (proper HTTP error responses)

## Stack-Specific Checks
- [ ] All endpoints return proper HTTP status codes
- [ ] Pydantic models used for request/response validation
- [ ] Database migrations applied and tested locally
- [ ] API docs accessible at \`/docs\`
- [ ] Tests pass with \`pytest\``;

/**
 * Definition of Done criteria for the Go stack.
 */
const GO_DOD = `## Universal Checks
- [ ] Code compiles with \`go build\`
- [ ] \`go vet\` passes with no warnings
- [ ] No \`fmt.Println\` in committed code
- [ ] No commented-out code in committed files
- [ ] Error states handled (no ignored error returns)

## Stack-Specific Checks
- [ ] \`golangci-lint\` passes
- [ ] Error values always checked
- [ ] Context propagated through handlers
- [ ] Tests pass with \`go test ./...\``;

/**
 * Definition of Done criteria for the Vite + React stack.
 */
const VITE_REACT_DOD = `## Universal Checks
- [ ] TypeScript compiles with no errors (\`npx tsc --noEmit\`)
- [ ] No \`any\` types in changed files
- [ ] No \`console.log\` in committed code
- [ ] No commented-out code in committed files
- [ ] Error states handled (loading, empty, error UI)

## Stack-Specific Checks
- [ ] No layout shifts on load
- [ ] Responsive at 375px minimum
- [ ] Route transitions work
- [ ] Build succeeds with \`npm run build\`
- [ ] No runtime errors in browser console`;

/**
 * Definition of Done criteria for the Flutter stack.
 */
const FLUTTER_DOD = `## Universal Checks
- [ ] \`dart analyze\` passes with no errors
- [ ] No \`print()\` in committed code
- [ ] No commented-out code in committed files
- [ ] Error states handled (loading, empty, error UI)

## Stack-Specific Checks
- [ ] Runs on iOS simulator without crash
- [ ] Runs on Android emulator without crash
- [ ] No hardcoded dimensions (use responsive sizing)
- [ ] Widget tests pass with \`flutter test\`
- [ ] Responsive across screen sizes`;

const STACK_DODS: Record<Exclude<TechStack, "custom">, string> = {
  "nextjs-supabase": NEXTJS_SUPABASE_DOD,
  "react-native": REACT_NATIVE_DOD,
  "nodejs-cli": NODEJS_CLI_DOD,
  "python-fastapi": PYTHON_FASTAPI_DOD,
  "go": GO_DOD,
  "vite-react": VITE_REACT_DOD,
  "flutter": FLUTTER_DOD,
};

/** The Gate commands per preset stack, in the order they run. Custom has none: `meto gate` suggests them. */
const STACK_GATES: Record<Exclude<TechStack, "custom">, string[]> = {
  "nextjs-supabase": ["npx tsc --noEmit", "npm run build", "npm test"],
  "react-native": ["npx tsc --noEmit", "npm test"],
  "nodejs-cli": ["npx tsc --noEmit", "npm run build", "npm test"],
  "python-fastapi": ["mypy .", "pytest"],
  "go": ["go build ./...", "go vet ./...", "go test ./..."],
  "vite-react": ["npx tsc --noEmit", "npm run build", "npm test"],
  "flutter": ["dart analyze", "flutter test"],
};

/** Paths no agent may change while a slice runs: the definition of done itself is always one. */
const PROTECTED_PATHS = ["ai/workflows/definition-of-done.md"];

function gateSections(stack: Exclude<TechStack, "custom">, manager: PackageManager): string {
  return `## Gate\n${STACK_GATES[stack].map((c) => inManager(manager, c)).join("\n")}\n\n## Protected paths\n${PROTECTED_PATHS.join("\n")}`;
}

/**
 * Returns a structured markdown description for the selected tech stack.
 *
 * For preset stacks, returns a detailed table-formatted description with
 * layers, choices, and reasons. For custom stacks, returns the user's
 * free-text input under a "Custom Stack" heading.
 *
 * @param stack - The selected tech stack preset
 * @param customStack - The user's free-text stack description (when stack is "custom")
 * @returns Formatted markdown string describing the stack
 */
export function getStackDescription(
  stack: TechStack,
  customStack?: string,
): string {
  if (stack === "custom") {
    const description = customStack ?? "Custom stack -- details to be defined";
    return `## Custom Stack\n\n${description}`;
  }

  return STACK_DESCRIPTIONS[stack];
}

/**
 * Returns the Definition of Done criteria for the selected tech stack.
 *
 * For preset stacks, returns stack-specific criteria including universal
 * checks and technology-specific quality gates. For custom stacks,
 * returns universal checks with a placeholder for stack-specific items.
 *
 * @param stack - The selected tech stack preset
 * @param customStack - The user's free-text stack description (when stack is "custom")
 * @param manager - The package manager the Gate commands use
 * @returns Formatted markdown string with Definition of Done checklist
 */
export function getDefinitionOfDone(
  stack: TechStack,
  customStack?: string,
  manager: PackageManager = "npm",
): string {
  if (stack === "custom") {
    return customStack !== undefined
      ? `${CUSTOM_STACK_DOD}\n\n> Custom stack: ${customStack}`
      : CUSTOM_STACK_DOD;
  }

  return `${gateSections(stack, manager)}\n\n${STACK_DODS[stack]}`;
}

/**
 * Returns stack-specific code guidelines for the selected tech stack.
 *
 * For preset stacks, returns guidelines tailored to the technology.
 * For custom stacks, returns a placeholder to be filled by the user.
 *
 * @param stack - The selected tech stack preset
 * @param customStack - The user's free-text stack description (when stack is "custom")
 * @returns Formatted markdown string with stack-specific code guidelines
 */
export function getCodeGuidelines(
  stack: TechStack,
  customStack?: string,
): string {
  if (stack === "custom") {
    return customStack !== undefined
      ? `${CUSTOM_STACK_GUIDELINES}\n\n> Custom stack: ${customStack}. Add your technology-specific rules above.`
      : CUSTOM_STACK_GUIDELINES;
  }

  return STACK_RULES_POINTER;
}

/**
 * Returns the stack's rules as a bullet list, without a heading.
 * They are written to `.claude/rules/stack.md` (see scaffold/stack-rules.ts).
 */
export function getStackRuleLines(stack: Exclude<TechStack, "custom">): string {
  return STACK_GUIDELINES[stack].replace(/^## .*\n+/, "").trim();
}
