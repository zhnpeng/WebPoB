/// <reference types="vite/client" />

declare const __APP_VERSION__: string;
declare const __GIT_SHA__: string;
declare const __BUILT_AT__: string;
declare const __APP_CHANGELOG__: ReadonlyArray<{
  version: string;
  date?: string;
  notes: Partial<Record<'zh-CN' | 'zh-TW' | 'en', string[]>>;
}>;
