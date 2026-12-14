"use client";

import { useMemo } from "react";
import {
  layeredVariableMap,
  type SecretMode,
  variableLayers,
  type VariableMap,
} from "@/lib/variables";
import { selectActiveEnvironment, useAppStore } from "@/store/useAppStore";

/**
 * The variables the open request sees, or those a folder's requests see when
 * `folderId` is given, for highlighting {{variables}}. Secret values are
 * masked.
 */
export function useVariables(
  folderId?: string,
  /** "include" only where real values are needed, never for display. */
  secrets: SecretMode = "mask",
): VariableMap {
  const globals = useAppStore((s) => s.globals);
  const collections = useAppStore((s) => s.collections);
  const environment = useAppStore(selectActiveEnvironment);
  const savedId = useAppStore((s) => s.draft.savedId);
  const own = useAppStore((s) => s.draft.variables);
  const runtime = useAppStore((s) => s.runtimeVariables);
  return useMemo(
    () =>
      layeredVariableMap(
        variableLayers({
          globals,
          collections,
          environment,
          nodeId: folderId ?? savedId,
          requestVariables: folderId ? undefined : own,
          runtimeVariables: runtime,
        }),
        secrets,
      ),
    [
      globals,
      collections,
      environment,
      folderId,
      savedId,
      own,
      runtime,
      secrets,
    ],
  );
}
