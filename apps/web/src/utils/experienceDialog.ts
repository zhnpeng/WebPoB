const dialogs: HTMLElement[] = [];
/** Modal keyboard containment shared by the inspector, mobile stats and More. */
export function containDialog(
  dialog: HTMLElement,
  close: () => void,
): () => void {
  const previous =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const focusable = () =>
    Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
      ),
    ).filter((el) => el.getClientRects().length > 0);
  dialogs.push(dialog);
  (focusable()[0] ?? dialog).focus();
  const onKey = (event: KeyboardEvent) => {
    if (dialogs.at(-1) !== dialog) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
    if (event.key !== "Tab") return;
    const elements = focusable(),
      first = elements[0],
      last = elements.at(-1);
    if (!first) {
      event.preventDefault();
      dialog.focus();
    } else if (
      event.shiftKey &&
      (document.activeElement === first ||
        !dialog.contains(document.activeElement))
    ) {
      event.preventDefault();
      last?.focus();
    } else if (
      !event.shiftKey &&
      (document.activeElement === last ||
        !dialog.contains(document.activeElement))
    ) {
      event.preventDefault();
      first.focus();
    }
  };
  document.addEventListener("keydown", onKey, true);
  const onFocus = (event: FocusEvent) => {
    if (dialogs.at(-1) !== dialog) return;
    if (!dialog.contains(event.target as Node))
      (focusable()[0] ?? dialog).focus();
  };
  document.addEventListener("focusin", onFocus);
  return () => {
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("focusin", onFocus);
    const index = dialogs.lastIndexOf(dialog);
    if (index >= 0) dialogs.splice(index, 1);
    if (previous?.isConnected) previous.focus();
  };
}
