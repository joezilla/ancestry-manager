import type { AnyOperationDefinition, OperationDefinition } from './types.js';

/**
 * Registry of operations keyed by name. The server owns this concept —
 * `core/staging` is intentionally agnostic about which operations exist.
 *
 * Used at two places:
 *   1. `mcp-tools/register.ts` walks the registry to register one MCP tool
 *      per known operation.
 *   2. `routes/approve-staged-write.ts` looks up the operation by name
 *      (read from the staging row) to find the correct applyFn to pass to
 *      `core/staging.approve()`.
 */
export class OperationRegistry {
  private byName = new Map<string, AnyOperationDefinition>();

  register<TA, TP>(op: OperationDefinition<TA, TP>): void {
    if (this.byName.has(op.name)) {
      throw new Error(`OperationRegistry: operation '${op.name}' already registered`);
    }
    this.byName.set(op.name, op as unknown as AnyOperationDefinition);
  }

  get(name: string): AnyOperationDefinition | undefined {
    return this.byName.get(name);
  }

  list(): AnyOperationDefinition[] {
    return Array.from(this.byName.values());
  }

  names(): string[] {
    return Array.from(this.byName.keys());
  }

  has(name: string): boolean {
    return this.byName.has(name);
  }
}
