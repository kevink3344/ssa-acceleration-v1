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