const HOTKEY_DEBOUNCE_MS = 350;

function createDebounceGuard(windowMs = HOTKEY_DEBOUNCE_MS) {
  let lastAt = -Infinity;
  return function shouldAllow(now) {
    if (typeof now !== "number" || !Number.isFinite(now)) {
      return false;
    }
    if (now < lastAt) {
      return false;
    }
    if (now - lastAt < windowMs) {
      return false;
    }
    lastAt = now;
    return true;
  };
}

module.exports = {
  HOTKEY_DEBOUNCE_MS,
  createDebounceGuard,
};
