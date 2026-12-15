import type { TechStack } from "./types.js";

const NEXTJS_SUPABASE_GUIDELINES = `## Stack-Specific Guidelines (Next.js + Supabase)

- **Components:** Max 200 lines per component. Extract hooks into \`use*.ts\` files
- **API routes:** One route per file. Keep handlers under 50 lines — extract business logic to services
- **Supabase queries:** Never call Supabase directly from components — use a data access layer
- **Server vs Client:** Mark components explicitly with \`"use client"\` only when needed. Default to server components
- **Environment variables:** Never hardcode secrets. Use \`.env.local\` and document in \`.env.example\``;

const REACT_NATIVE_GUIDELINES = `## Stack-Specific Guidelines (React Native)

- **Components:** Max 200 lines. Extract hooks into \`use*.ts\` files
- **Styles:** Co-locate \`StyleSheet.create\` at the bottom of the component file, or extract to \`*.styles.ts\` if large
- **No inline styles** — always use StyleSheet for performance
- **Platform-specific code:** Use \`.ios.ts\` / \`.android.ts\` suffixes, not runtime \`Platform.OS\` checks in render
- **Navigation:** Keep screen components thin — extract business logic to hooks`;

const NODEJS_CLI_GUIDELINES = `## Stack-Specific Guidelines (Node.js CLI)

- **One command per file** — each subcommand gets its own module
- **No process.exit() in library code** — only at the top-level entry point
- **Stderr for errors, stdout for output** — never mix them
- **Graceful shutdown:** Handle SIGINT and SIGTERM for cleanup
- **No synchronous I/O** in hot paths — use async/await`;

const PYTHON_FASTAPI_GUIDELINES = `## Stack-Specific Guidelines (Python / FastAPI)

- **One router per domain** — e.g., \`routers/users.py\`, \`routers/orders.py\`
- **Pydantic models for all I/O** — never return raw dicts from endpoints
- **Type hints on every function** — mypy strict mode enforced
- **No business logic in route handlers** — extract to service layer
- **Max function length:** 30 lines (Python functions tend shorter than TS)`;

const GO_GUIDELINES = `## Stack-Specific Guidelines (Go)

- **Accept interfaces, return structs** — keep function signatures flexible
- **Error wrapping:** Use \`fmt.Errorf("context: %w", err)\` — never discard errors
- **No \`init()\` functions** unless absolutely necessary — prefer explicit initialization
- **Package naming:** Short, lowercase, no underscores. The package name is part of the API (\`http.Client\`, not \`httppackage.HTTPClient\`)
- **Test files:** \`*_test.go\` next to the source, same package for white-box tests`;

const VITE_REACT_GUIDELINES = `## Stack-Specific Guidelines (Vite + React)

- **Components:** Max 200 lines. Extract hooks into \`use*.ts\` files
- **State management:** Keep state as close to where it's used as possible. Lift only when shared
- **No prop drilling past 2 levels** — use context or a state library
- **CSS:** One stylesheet per component (\`*.module.css\`) or co-located Tailwind classes
- **Bundle awareness:** Lazy-load routes with \`React.lazy\` — never load everything upfront`;

const FLUTTER_GUIDELINES = `## Stack-Specific Guidelines (Flutter)

- **Widgets:** Max 200 lines per widget. Extract sub-widgets into separate files
- **No build method over 50 lines** — decompose into smaller widgets or extract methods
- **State management:** Use Riverpod/Bloc consistently — never mix \`setState\` with state management in the same feature
- **Const constructors:** Use \`const\` wherever possible for widget performance
- **No magic strings** — extract routes, asset paths, and keys to constants`;

export const CUSTOM_STACK_GUIDELINES = `## Stack-Specific Guidelines

*Add guidelines specific to your chosen technology stack here.*`;

/** What code-guidelines.md says about a preset stack: the rules themselves are path-scoped. */
export const STACK_RULES_POINTER = `## Stack rules

The rules for this stack live in \`.claude/rules/stack.md\`. Claude Code loads them by itself when an agent reads or edits a matching file, so they don't need to be opened by hand.`;

export const STACK_GUIDELINES: Record<Exclude<TechStack, "custom">, string> = {
  "nextjs-supabase": NEXTJS_SUPABASE_GUIDELINES,
  "react-native": REACT_NATIVE_GUIDELINES,
  "nodejs-cli": NODEJS_CLI_GUIDELINES,
  "python-fastapi": PYTHON_FASTAPI_GUIDELINES,
  "go": GO_GUIDELINES,
  "vite-react": VITE_REACT_GUIDELINES,
  "flutter": FLUTTER_GUIDELINES,
};
