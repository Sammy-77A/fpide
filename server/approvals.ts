import { randomUUID } from 'node:crypto';

export type ApprovalRequest = { t: 'approval'; id: string; tool: string; summary: string };

type Pending = {
  id: string;
  tool: string;
  summary: string;
  resolve: (allow: boolean) => void;
  timeout: NodeJS.Timeout;
};

const pending = new Map<string, Pending>();
let emitter: ((event: ApprovalRequest) => void) | null = null;

export const setApprovalEmitter = (fn: ((event: ApprovalRequest) => void) | null): void => {
  emitter = fn;
};

/** Tools that never need a click: they only read. */
export const READ_ONLY_TOOLS = new Set(['read', 'ls', 'grep', 'find']);

export function summarise(tool: string, input: any): string {
  if (!input || typeof input !== 'object') return '';
  if (tool === 'bash') return String(input.command ?? '').slice(0, 300);
  if (tool === 'edit') return `${input.path ?? '?'} · ${Array.isArray(input.edits) ? input.edits.length : 1} edit(s)`;
  if (tool === 'write') return String(input.path ?? '?');
  const first = input.command ?? input.path ?? input.pattern ?? input.query;
  return typeof first === 'string' ? first.slice(0, 200) : JSON.stringify(input).slice(0, 200);
}

/**
 * Ask the panel to allow one tool call. Resolves true on Allow, false on Deny or after ten minutes, so a forgotten
 * prompt cannot wedge the agent forever.
 */
export function requestApproval(tool: string, summary: string): Promise<boolean> {
  if (!emitter) return Promise.resolve(false);
  const id = randomUUID();
  return new Promise<boolean>((resolve) => {
    const finish = (allow: boolean) => {
      const item = pending.get(id);
      if (!item) return;
      clearTimeout(item.timeout);
      pending.delete(id);
      resolve(allow);
    };
    const timeout = setTimeout(() => finish(false), 10 * 60 * 1000);
    pending.set(id, { id, tool, summary, resolve: finish, timeout });
    emitter?.({ t: 'approval', id, tool, summary });
  });
}

export function decideApproval(id: string, allow: boolean): boolean {
  const item = pending.get(id);
  if (!item) return false;
  item.resolve(allow);
  return true;
}

/** Deny everything still waiting, e.g. when the user stops the run. */
export function denyPending(): void {
  for (const item of [...pending.values()]) item.resolve(false);
}
