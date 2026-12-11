// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The few Node APIs the unit tests, the tools and vite.config.ts use, so
// they type-check without @types/node (the dev dependencies are fixed at
// six; docs/architecture.md, F1a.3). Add a declaration here when a test
// or tool needs another; keep it to what is used.

declare module 'node:test' {
  type Fn = () => void | Promise<void>;
  export function test(name: string, fn: Fn): Promise<void>;
  export default test;
  export function beforeEach(fn: Fn): void;
  export function afterEach(fn: Fn): void;
  /** Node's fake timers: setInterval and Date under the test's hand. */
  export const mock: {
    timers: {
      enable(options: { apis: ('setInterval' | 'setTimeout' | 'Date')[]; now?: number }): void;
      tick(ms: number): void;
      reset(): void;
    };
  };
}

/** The event loop's next turn, after every promise settled now. */
declare function setImmediate(fn: () => void): unknown;

declare module 'node:assert/strict' {
  interface Assert {
    (value: unknown, message?: string): asserts value;
    ok(value: unknown, message?: string): asserts value;
    equal<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    notEqual(actual: unknown, expected: unknown, message?: string): void;
    deepEqual<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    match(value: string, pattern: RegExp, message?: string): void;
    throws(fn: () => unknown, expected?: RegExp, message?: string): void;
  }
  const assert: Assert;
  export default assert;
}

declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function readFileSync(path: string): Uint8Array;
  export function existsSync(path: string): boolean;
  export function readdirSync(path: string, options?: { recursive: true }): string[];
  export function statSync(path: string): { size: number };
}

declare module 'node:path' {
  export function join(...parts: string[]): string;
  export function dirname(path: string): string;
}

declare module 'node:child_process' {
  export function execFileSync(file: string, args: string[], options: { cwd?: string; encoding: 'utf8' }): string;
}

declare module 'node:crypto' {
  export function createHash(algorithm: 'sha256'): { update(data: Uint8Array | string): { digest(encoding: 'hex'): string } };
}

declare module 'node:zlib' {
  export function gzipSync(data: Uint8Array | string, options?: { level?: number }): Uint8Array;
}

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exitCode: number | undefined;
};

interface ImportMeta {
  /** Node: true when this module is the program's entry point. */
  readonly main: boolean;
  /** Node: the folder this module is in. */
  readonly dirname: string;
}
