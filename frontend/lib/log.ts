export enum LogLevel {
  Warn = "warn",
  Error = "error",
  Success = "success",
  Info = "info",
}

export interface Log {
  level?: LogLevel;
  message: string;
  isProgress?: boolean;
}

// Sync direction driving the LogBox traffic-light animation:
//   pending = triggered, direction not yet resolved
//   in      = server -> local device (pull)
//   out     = local device -> server (push)
export type SyncDirection = "pending" | "in" | "out" | null;

export const RECOMMENDED_BROWSERS: ReadonlyArray<{
  osName: string;
  browsers: string[];
}> = [
  { osName: "Windows", browsers: ["Chrome", "Edge", "Opera"] },
  { osName: "iOS", browsers: ["Mobile Safari"] },
  { osName: "Android", browsers: ["Chrome", "Edge"] },
  { osName: "Mac OS", browsers: ["Chrome", "Opera", "Safari"] },
];
