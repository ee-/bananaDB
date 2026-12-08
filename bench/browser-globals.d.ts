import type { ScaleConfig } from "./core/types.js";

declare global {
  interface Window {
    __bananaBench?: (scales?: ScaleConfig[]) => unknown;
    __bananaBenchRetainedBuild?: (rows: number) => void;
    __bananaBenchRetainedRelease?: () => void;
  }
}

export {};
