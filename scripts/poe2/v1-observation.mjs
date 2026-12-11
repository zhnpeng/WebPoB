import assert from 'node:assert/strict';

// A rejection is valid only for a submitted action and a fresh result. Keeping
// this protocol separate lets deterministic counterexamples exercise its gates.
export async function verifyRejectedSelection({ hasAlert, snapshot, select, rejected, settled }) {
  assert.equal(await hasAlert(), false, 'Rejection case started with an old alert');
  const before = await snapshot();
  const event = await select();
  assert.equal(event?.trusted, true, 'No trusted change event for the requested option');
  assert.equal(event?.requested, true, 'The requested option was not submitted');
  await rejected();
  assert.deepEqual(await snapshot(), before, 'Rejected request mutated build/spec/history');
  await settled(before);
  assert.deepEqual(await snapshot(), before, 'Late rejected request mutated build/spec/history');
}

// Serialized into the browser. Observe frames rather than sleeping before a
// single snapshot: every intermediate state must retain the rejected build.
export function observeUnchangedState(read, expected, ready, nextFrame, now, stableMs = 150, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const started = now();
    let stableSince;
    const frame = () => {
      try {
        if (JSON.stringify(read()) !== JSON.stringify(expected)) throw new Error('Rejected request changed state during settlement');
        const current = now();
        if (ready()) {
          stableSince ??= current;
          if (current - stableSince >= stableMs) return resolve(true);
        } else stableSince = undefined;
        if (current - started >= timeoutMs) throw new Error('Rejected request did not settle');
        nextFrame(frame);
      } catch (error) { reject(error); }
    };
    frame();
  });
}
