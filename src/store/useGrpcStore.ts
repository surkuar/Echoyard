"use client";

import { create } from "zustand";
import type { GrpcServiceInfo } from "@/lib/grpc/types";
import type { RequestDraft } from "@/lib/types";
import { useAppStore } from "./useAppStore";

/** The services each server or .proto file offers (#98). Not saved. */
export interface GrpcSchema {
  loading?: boolean;
  services?: GrpcServiceInfo[];
  error?: string;
}

/** A schema belongs to a URL and .proto file as written, per environment. */
export const grpcSchemaKey = (
  draft: RequestDraft,
  environmentId: string | null,
) => `${environmentId ?? ""}\n${draft.url}\n${draft.grpc?.protoFile ?? ""}`;

interface GrpcState {
  schemas: Record<string, GrpcSchema>;
  load: (draft: RequestDraft) => Promise<void>;
}

export const useGrpcStore = create<GrpcState>()((set, get) => ({
  schemas: {},
  load: async (draft) => {
    const key = grpcSchemaKey(
      draft,
      useAppStore.getState().activeEnvironmentId,
    );
    const put = (schema: GrpcSchema) =>
      set((s) => ({ schemas: { ...s.schemas, [key]: schema } }));
    const known = get().schemas[key];
    if (known?.loading) return;
    put({ ...known, loading: true, error: undefined });
    try {
      const res = await fetch("/api/grpc/describe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(useAppStore.getState().grpcRequest(draft)),
      });
      const body = (await res.json()) as {
        services?: GrpcServiceInfo[];
        error?: string;
      };
      if (!body.services) throw new Error(body.error ?? `HTTP ${res.status}`);
      put({ services: body.services });
    } catch (err) {
      put({ services: known?.services, error: (err as Error).message });
    }
  },
}));
