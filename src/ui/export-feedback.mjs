// Each export owns its announcement only until the next export or input change.
export function createExportFeedback(target) {
  let current;
  let timer;

  function clear() {
    current = undefined;
    clearTimeout(timer);
    target.textContent = '';
  }

  function begin() {
    clear();
    const token = Symbol();
    current = token;
    return (message) => {
      if (token !== current) return;
      target.textContent = message;
      timer = setTimeout(clear, 3000);
    };
  }

  return { begin, clear };
}
