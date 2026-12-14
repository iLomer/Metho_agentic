import type { TechStack } from "./types.js";

/**
 * Structured description for the Next.js + Supabase stack.
 */
const NEXTJS_SUPABASE_DESCRIPTION = `## Stack Overview

| Layer | Choice | Reason |
|---|---|---|
| UI | Next.js (React) | Server-side rendering, file-based routing, API routes built-in |
| API | Next.js API Routes | Co-located with frontend, serverless-ready |
| Database | Supabase (PostgreSQL) | Managed Postgres with real-time subscriptions and auto-generated APIs |
| Auth | Supabase Auth | Built-in email/password, OAuth providers, row-level security |
| Hosting | Vercel | Zero-config Next.js deploys, edge functions, preview deployments |

## Key Libraries
- **Tailwind CSS** -- utility-first styling
- **TypeScript** -- strict mode throughout`;

/**
 * Structured description for the React Native stack.
 */
const REACT_NATIVE_DESCRIPTION = `## Stack Overview

| Layer | Choice | Reason |
|---|---|---|
| UI | React Native | Cross-platform iOS and Android from a single codebase |
| Navigation | React Navigation | Industry-standard navigation library with native feel |
| State | Zustand or Redux Toolkit | Lightweight state management with TypeScript support |
| Backend | Supabase or custom API | Flexible backend choice depending on project needs |

## Key Libraries
- **Expo** -- managed workflow for faster development
- **TypeScript** -- strict mode throughout`;

/**
 * Structured description for the Node.js CLI stack.
 */
const NODEJS_CLI_DESCRIPTION = `## Stack Overview

| Layer | Choice | Reason |
|---|---|---|
| Runtime | Node.js | Ubiquitous JavaScript runtime with rich ecosystem |
| Language | TypeScript | Type safety and better developer experience |
| Distribution | npm | Standard package distribution, supports npx for zero-install usage |
| Prompts | @clack/prompts | Beautiful terminal UI with spinners, selects, and validation |

## Key Libraries
- **commander or yargs** -- argument parsing (if needed)
- **vitest** -- fast TypeScript-native testing`;

/**
 * Structured description for the Python (FastAPI) stack.
 */
const PYTHON_FASTAPI_DESCRIPTION = `## Stack Overview

| Layer | Choice | Reason |
|---|---|---|
| Runtime | Python 3.11+ | Modern async support, type hints, broad ecosystem |
| Framework | FastAPI | High-performance async framework with auto-generated docs |
| Database | PostgreSQL or SQLite | Robust relational database with strong Python driver support |
| ORM | SQLAlchemy or Tortoise | Mature ORM with migration support and async capabilities |
| Docs | Auto-generated OpenAPI/Swagger | Interactive API docs available at /docs out of the box |

## Key Libraries
- **Pydantic** -- data validation and serialization
- **Alembic** -- database migration management`;

/**
 * Structured description for the Go stack.
 */
const GO_DESCRIPTION = `## Stack Overview

| Layer | Choice | Reason |
|---|---|---|
| Language | Go 1.22+ | Fast compilation, built-in concurrency, single binary output |
| HTTP | net/http or Chi/Gin | Standard library or lightweight router depending on complexity |
| Database | PostgreSQL via pgx or GORM | High-performance driver or full ORM for rapid development |
| Testing | Built-in testing package | No external framework needed, benchmarks included |

## Key Libraries
- **slog** -- structured logging (stdlib)
- **cobra** -- CLI argument parsing (if building a CLI)`;

/**
 * Structured description for the Vite + React stack.
 */
const VITE_REACT_DESCRIPTION = `## Stack Overview

| Layer | Choice | Reason |
|---|---|---|
| Build | Vite | Lightning-fast HMR and optimized production builds |
| UI | React 18+ | Component-based UI with concurrent rendering support |
| Styling | Tailwind CSS or CSS Modules | Utility-first styling or scoped CSS depending on preference |
| Routing | React Router | Declarative routing with nested layouts and data loading |
| State | Zustand or Redux Toolkit | Lightweight or full-featured state management |

## Key Libraries
- **TypeScript** -- strict mode throughout
- **Vitest** -- fast Vite-native testing`;

/**
 * Structured description for the Flutter stack.
 */
const FLUTTER_DESCRIPTION = `## Stack Overview

| Layer | Choice | Reason |
|---|---|---|
| Language | Dart | Optimized for UI development with hot reload |
| UI | Flutter widgets | Rich widget library for iOS, Android, and web |
| State | Riverpod or Bloc | Reactive state management with compile-time safety |
| Backend | Firebase or custom API | Serverless backend or connect to any REST/GraphQL API |
| Testing | Flutter test framework | Widget tests, unit tests, and integration tests built-in |

## Key Libraries
- **GoRouter** -- declarative routing with deep link support
- **freezed** -- immutable data classes with union types`;

export const STACK_DESCRIPTIONS: Record<Exclude<TechStack, "custom">, string> = {
  "nextjs-supabase": NEXTJS_SUPABASE_DESCRIPTION,
  "react-native": REACT_NATIVE_DESCRIPTION,
  "nodejs-cli": NODEJS_CLI_DESCRIPTION,
  "python-fastapi": PYTHON_FASTAPI_DESCRIPTION,
  "go": GO_DESCRIPTION,
  "vite-react": VITE_REACT_DESCRIPTION,
  "flutter": FLUTTER_DESCRIPTION,
};
