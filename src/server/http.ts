import { NextResponse } from "next/server";

export function jsonError(code: string, messageFa: string, status: number, details?: unknown) {
  return NextResponse.json(
    { code, messageFa, ...(details ? { details } : {}), requestId: crypto.randomUUID() },
    { status },
  );
}

export async function readJsonBody<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}
