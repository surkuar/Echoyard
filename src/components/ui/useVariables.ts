"use client";

import { useMemo } from "react";
import { variableMap, type VariableMap } from "@/lib/variables";
import { selectActiveEnvironment, useAppStore } from "@/store/useAppStore";

/** The active environment's variables, for highlighting {{variables}}. */
export function useVariables(): VariableMap {
  const env = useAppStore(selectActiveEnvironment);
  return useMemo(() => variableMap(env), [env]);
}
