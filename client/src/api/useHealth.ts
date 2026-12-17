import { useQuery } from "@tanstack/react-query";
import { apiGet, type HealthResponse } from "./client.js";

export function useHealth() {
  return useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => apiGet<HealthResponse>("/api/health", signal),
    refetchInterval: 30_000
  });
}

export interface PublicStats {
  schools: number;
  submissions: number;
}

export function usePublicStats() {
  return useQuery({
    queryKey: ["public-stats"],
    queryFn: ({ signal }) => apiGet<PublicStats>("/api/stats", signal),
    staleTime: 60_000
  });
}

import type { PlatformBadgeRule } from "../app/platformBadge.js";

export function usePlatformBadgeRules() {
  return useQuery({
    queryKey: ["platform-badge-rules"],
    queryFn: ({ signal }) => apiGet<{ rules: PlatformBadgeRule[] }>("/api/appearance/platform-badge", signal),
    staleTime: 60_000
  });
}