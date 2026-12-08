import { useEffect, useRef, useState } from "react";
import { useWebPobStore } from "../store/useWebPobStore";
import { bindReferenceInvalidation } from "./referenceComparison";

/** Monotonic even when store values return to their old identity before React flushes. */
export function useCalculationEpoch(onInvalidate?: () => void) {
  const current = useRef(0);
  const callback = useRef(onInvalidate);
  callback.current = onInvalidate;
  const [epoch, setEpoch] = useState(0);
  useEffect(
    () =>
      bindReferenceInvalidation(useWebPobStore.subscribe, () => {
        current.current++;
        callback.current?.();
        setEpoch(current.current);
      }),
    [],
  );
  return { epoch, current };
}
