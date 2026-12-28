interface ReelhouseStoreBridge {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => boolean;
  migrate: (key: string, value: string) => boolean;
  removeItem: (key: string) => boolean;
}

declare global {
  interface Window {
    reelhouseStore?: ReelhouseStoreBridge;
  }
}

export {};
