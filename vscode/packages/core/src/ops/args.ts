import { ToolError } from '../contracts/errors';
import type { ToolArgs } from './ToolContext';

/**
 * Readers for validated tool arguments. The dispatcher has checked types and filled in defaults, so these
 * only narrow what `unknown` holds; they throw a {@link ToolError} when a handler asks for a name the tool
 * does not declare.
 */
export function str(args: ToolArgs, name: string): string {
  const value = args[name];
  if (typeof value !== 'string') throw new ToolError(`Missing text argument '${name}'.`);
  return value;
}

export function optStr(args: ToolArgs, name: string): string | null {
  const value = args[name];
  return typeof value === 'string' ? value : null;
}

export function int(args: ToolArgs, name: string): number {
  const value = args[name];
  if (typeof value !== 'number') throw new ToolError(`Missing number argument '${name}'.`);
  return value;
}

export function optNum(args: ToolArgs, name: string): number | null {
  const value = args[name];
  return typeof value === 'number' ? value : null;
}

export function bool(args: ToolArgs, name: string): boolean {
  const value = args[name];
  return typeof value === 'boolean' ? value : false;
}

export function strList(args: ToolArgs, name: string): string[] {
  const value = args[name];
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

export function objList<T extends object>(args: ToolArgs, name: string): T[] {
  const value = args[name];
  return Array.isArray(value) ? (value as T[]) : [];
}

export function optStrMap(args: ToolArgs, name: string): Record<string, string> | null {
  const value = args[name];
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, string>;
}
