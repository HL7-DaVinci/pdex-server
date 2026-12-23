import "@testing-library/jest-dom/vitest";

// Node defines a localStorage global that is undefined without a
// --localstorage-file flag, and it shadows the jsdom one
if (globalThis.localStorage === undefined) {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      key: (index: number) => [...store.keys()][index] ?? null,
      removeItem: (key: string) => {
        store.delete(key);
      },
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
    } satisfies Storage,
  });
}

// jsdom has no scrollIntoView
Element.prototype.scrollIntoView = () => {};
