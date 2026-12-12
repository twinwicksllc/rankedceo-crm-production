// Clipboard copy that never throws. navigator.clipboard is missing in
// non-secure contexts and some private/embedded browsers, and writeText can
// throw synchronously or reject. Callers get a boolean and show a visible
// fallback when it is false.

interface ClipboardLike {
  clipboard?: { writeText?: (text: string) => Promise<void> };
}

export async function copyTextToClipboard(
  text: string,
  nav: ClipboardLike | undefined = typeof navigator === "undefined"
    ? undefined
    : (navigator as ClipboardLike),
): Promise<boolean> {
  try {
    const write = nav?.clipboard?.writeText;
    if (typeof write !== "function") return false;
    await write.call(nav!.clipboard, text);
    return true;
  } catch {
    return false;
  }
}
