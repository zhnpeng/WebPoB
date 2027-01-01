import { beforeEach } from 'vitest';

// Capture Node's real setImmediate before any suite calls vi.useFakeTimers() so
// synchronous multi-test suites yield to libuv IPC between tests without hanging
// fake-timer tests or starving Vitest birpc onTaskUpdate acknowledgements.
const realSetImmediate = globalThis.setImmediate;

beforeEach(() => new Promise<void>((resolve) => {
  realSetImmediate(resolve);
}));
