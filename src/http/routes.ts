// Extension point for later batches (B02 workflow commands, B03 trust workspace).
import type { URLSearchParams } from 'node:url';
type Back = (to: string, e?: unknown, ok?: string) => void;
type View = (title: string, body: any, active?: string, status?: number) => void;
export const extraRoutes: {
  get: (c: any, auth: any, view: View) => Promise<boolean>;
  post: (c: any, auth: any, f: URLSearchParams, back: Back) => Promise<boolean>;
} = { get: async () => false, post: async () => false };
