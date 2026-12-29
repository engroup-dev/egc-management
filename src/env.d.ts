/// <reference types="vite/client" />

/** True in a test build (VITE_TEST_BUILD=1), set by vite.test-build.ts. */
declare const __TEST_BUILD__: boolean;

declare global {
  interface ImportMetaEnv {
    readonly VITE_SUPABASE_URL?: string;
    readonly VITE_SUPABASE_ANON_KEY?: string;
    // add other VITE_ variables here
  }

  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }
}
