import type { Build } from "@webpob/core";
import { frozenBuild } from "./buildExperience";

export interface CompareHandoffPayload {
  build: Build;
  label?: string;
  nonce: number;
}

let nonce = 0;
let pending: CompareHandoffPayload | null = null;
const listeners = new Set<(payload: CompareHandoffPayload) => void>();

export function handoffBuildToCompare(build: Build, label?: string): CompareHandoffPayload {
  const payload = { build: frozenBuild(build), label, nonce: ++nonce };
  pending = payload;
  listeners.forEach(listener => listener(payload));
  return payload;
}

export function consumePendingCompareHandoff(): CompareHandoffPayload | null {
  const payload = pending;
  pending = null;
  return payload;
}

export function subscribeCompareHandoff(listener: (payload: CompareHandoffPayload) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function resetCompareHandoffForTests(): void {
  listeners.clear();
  pending = null;
  nonce = 0;
}
