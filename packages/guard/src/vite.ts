export interface SynclaneGuardViteOptions {
  /** Enable instrumentation. Defaults to `true` (typically disabled automatically in production builds). */
  enabled?: boolean;
  /**
   * Optional list of package substrings inside `node_modules` to instrument
   * (e.g. `['zustand', 'react-redux']`). By default skips `node_modules`.
   */
  includeNodeModules?: readonly string[];
  /** Import specifier for the guard runtime. Defaults to `'@synclane/guard'`. */
  guardImportPath?: string;
}

export interface ViteLikePlugin {
  readonly name: string;
  readonly enforce?: 'pre' | 'post';
  transform(code: string, id: string): { code: string; map: null } | null;
}

const CODE_FILE_RE = /\.[cm]?[jt]sx?$/;
const REACT_USES_IMPORT_RE =
  /import\s*\{([^}]*\buseSyncExternalStore\b[^}]*)\}\s*from\s*(['"])(react|use-sync-external-store\/shim)\2\s*;?/g;

/**
 * Pure source transform used by `synclaneGuardPlugin` (exported for direct unit testing
 * and custom Rollup/SWC/esbuild integrations).
 */
export function transformSyncExternalStoreImports(
  code: string,
  guardImportPath = '@synclane/guard',
): string | null {
  if (!code.includes('useSyncExternalStore')) {
    return null;
  }

  let transformed = false;
  const injectedAliases: string[] = [];

  const nextCode = code.replace(
    REACT_USES_IMPORT_RE,
    (_match, specifiers: string, quote: string, source: string) => {
      const parts = specifiers
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const remaining: string[] = [];

      for (const part of parts) {
        const aliasMatch = /^useSyncExternalStore(?:\s+as\s+(\w+))?$/.exec(part);
        if (aliasMatch) {
          const localName = aliasMatch[1] ?? 'useSyncExternalStore';
          injectedAliases.push(
            `import { useGuardedSyncExternalStore as ${localName} } from ${quote}${guardImportPath}${quote};`,
          );
          transformed = true;
        } else {
          remaining.push(part);
        }
      }

      if (remaining.length === 0) {
        return '';
      }
      return `import { ${remaining.join(', ')} } from ${quote}${source}${quote};`;
    },
  );

  if (!transformed) {
    return null;
  }

  return `${injectedAliases.join('\n')}\n${nextCode}`;
}

/**
 * Vite plugin that rewrites `useSyncExternalStore` imports to `@synclane/guard`'s
 * instrumented `useGuardedSyncExternalStore` wrapper in dev/CI so fresh-reference
 * `getSnapshot` loops, unstable `subscribe` refs, and cross-MFE sync fallbacks
 * surface automatically.
 */
export function synclaneGuardPlugin(
  options?: SynclaneGuardViteOptions,
): ViteLikePlugin {
  const enabled = options?.enabled ?? true;
  const includeNodeModules = options?.includeNodeModules ?? [];
  const guardImportPath = options?.guardImportPath ?? '@synclane/guard';

  return {
    name: 'synclane-guard',
    enforce: 'pre',
    transform(code: string, id: string) {
      if (!enabled) return null;
      const cleanId = id.split('?')[0] ?? id;
      if (!CODE_FILE_RE.test(cleanId)) return null;

      // Never instrument @synclane/* internal packages (they emit native telemetry)
      if (
        cleanId.includes('@synclane/') ||
        /\/packages\/(core|react|mfe|guard)\//.test(cleanId)
      ) {
        return null;
      }

      if (cleanId.includes('node_modules')) {
        const allowed = includeNodeModules.some((pkg) => cleanId.includes(pkg));
        if (!allowed) return null;
      }

      const rewritten = transformSyncExternalStoreImports(code, guardImportPath);
      if (!rewritten) return null;
      return { code: rewritten, map: null };
    },
  };
}
