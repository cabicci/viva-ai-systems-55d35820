import * as React from "react";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { readAdminLessonMissions } from "./lesson-diagnostics.functions";
import { useLearnerContext } from "@/lib/learner-context";
import { addBuildLog } from "@/lib/build-logs";
import { syncMissionState } from "@/lib/cloud-sync";
import { localLearningOwner, missionStorageKey } from "@/lib/local-learning-owner";

/**
 * Mission Runtime — foundation layer.
 *
 * Two cooperating layers live here:
 *
 *  1. Introspection (existing): extract mission objects from shipped
 *     lessons so dashboards / system-state can render them as
 *     first-class entities. Pure read, no persistence.
 *
 *  2. State machine (new): a lightweight `locked → available → started
 *     → completed` runtime per mission, with localStorage persistence
 *     and Build Log integration. Decoupled from `lesson-progress` so
 *     missions can later evolve into real execution units (with
 *     submissions, AI evaluation, adaptive progression) without
 *     touching lesson routing.
 *
 * Public API for the state machine (`startMission` / `completeMission`
 * / `getMissionState` / `useMissionState`) is intentionally stable so
 * the storage backend can be swapped to Lovable Cloud later without
 * rewriting call sites.
 */

/* ============================================================== */
/*  Layer 1 — introspection (read-only)                            */
/* ============================================================== */

export { getMissionsFromLessons } from "./mission-projection";
export type { MissionRecord, MissionStatus } from "./mission-projection";
import type { MissionRecord } from "./mission-projection";

export interface MissionRuntime {
  missions: MissionRecord[];
  total: number;
  liveMissions: MissionRecord[];
  currentMission: MissionRecord | null;
  isPersisted: false;
  isReady: boolean;
  error: Error | null;
}

export function useMissionRuntime(): MissionRuntime {
  const ctx = useLearnerContext();
  const { user, loading, authGeneration } = useAuth();
  const content = useQuery({
    queryKey: ["admin-lesson-missions", user?.id, authGeneration?.value],
    enabled: !!user && !loading,
    gcTime: 0,
    retry: false,
    queryFn: () => readAdminLessonMissions(),
  });

  return useMemo<MissionRuntime>(() => {
    const missions = content.data ?? [];
    const liveMissions = missions;
    const currentLessonId = ctx.currentLesson?.id ?? null;
    const currentMission = currentLessonId
      ? (missions.find((m) => m.lessonId === currentLessonId) ?? null)
      : null;

    return {
      missions,
      total: missions.length,
      liveMissions,
      currentMission,
      isPersisted: false,
      isReady: !content.isLoading && content.error === null,
      error: content.error,
    };
  }, [ctx.currentLesson?.id, content.data, content.isLoading, content.error]);
}

/* ============================================================== */
/*  Layer 2 — state machine (persisted)                            */
/* ============================================================== */

export type MissionState = "locked" | "available" | "started" | "completed";

export interface MissionPersistedRecord {
  id: string;
  lessonId?: string | null;
  /** Only persisted once started — derived states (locked/available) live in memory. */
  state: Extract<MissionState, "started" | "completed">;
  startedAt?: number;
  completedAt?: number;
  /**
   * Reserved for the next runtime layer (submission text, file ref,
   * AI evaluation result, etc.). Intentionally `unknown` for now.
   */
  submission?: unknown;
}

const EVENT = "mission-runtime:changed";

/**
 * Per-user storage key. Without namespacing, a second user signing into the
 * same browser would inherit the previous user's mission state. The auth
 * listener below updates `currentUserId` and broadcasts the EVENT so any
 * live `useMissionState` re-syncs from the right bucket.
 */
function storageKey(): string {
  return missionStorageKey(localLearningOwner().userId);
}

type Store = Record<string, MissionPersistedRecord>;

function safeRead(): Store {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(storageKey());
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Store) : {};
  } catch {
    return {};
  }
}

function safeWrite(store: Store) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey(), JSON.stringify(store));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* ignore */
  }
}

export interface MissionContext {
  /** Pass `false` when the parent lesson is still locked. */
  unlocked?: boolean;
  /** Linked lesson id (defaults to missionId for lesson-bound missions). */
  lessonId?: string | null;
}

export function getMissionState(missionId: string, ctx: MissionContext = {}): MissionState {
  const record = safeRead()[missionId];
  if (record) return record.state;
  return ctx.unlocked === false ? "locked" : "available";
}

export function getMissionPersistedRecord(missionId: string): MissionPersistedRecord | null {
  return safeRead()[missionId] ?? null;
}

export function startMission(missionId: string, ctx: MissionContext = {}): MissionPersistedRecord {
  const store = safeRead();
  const existing = store[missionId];
  if (existing) return existing;

  const record: MissionPersistedRecord = {
    id: missionId,
    lessonId: ctx.lessonId ?? missionId,
    state: "started",
    startedAt: Date.now(),
  };
  store[missionId] = record;
  safeWrite(store);
  addBuildLog({
    type: "mission_started",
    lessonId: record.lessonId ?? null,
  });
  void syncMissionState(missionId, "started", localLearningOwner().userId);
  return record;
}

export function completeMission(
  missionId: string,
  ctx: MissionContext = {},
): MissionPersistedRecord {
  const store = safeRead();
  const existing = store[missionId];
  if (existing?.state === "completed") return existing;

  const now = Date.now();
  const record: MissionPersistedRecord = {
    id: missionId,
    lessonId: existing?.lessonId ?? ctx.lessonId ?? missionId,
    state: "completed",
    startedAt: existing?.startedAt ?? now,
    completedAt: now,
    submission: existing?.submission,
  };
  store[missionId] = record;
  safeWrite(store);
  addBuildLog({
    type: "mission_completed",
    lessonId: record.lessonId ?? null,
  });
  void syncMissionState(missionId, "completed", localLearningOwner().userId);
  return record;
}

export function resetMission(missionId: string) {
  const store = safeRead();
  if (!(missionId in store)) return;
  delete store[missionId];
  safeWrite(store);
}

export function useMissionState(missionId: string, ctx: MissionContext = {}): MissionState {
  const ctxKey = `${ctx.unlocked === false ? "L" : "U"}|${ctx.lessonId ?? ""}`;
  const [state, setState] = React.useState<MissionState>(() => getMissionState(missionId, ctx));

  React.useEffect(() => {
    const sync = () => setState(getMissionState(missionId, ctx));
    sync();
    if (typeof window === "undefined") return;
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missionId, ctxKey]);

  return state;
}

export const MISSION_STATE_LABEL: Record<MissionState, string> = {
  locked: "مقفلة",
  available: "لم تبدأ بعد",
  started: "بدأت المهمة",
  completed: "تم إكمال المهمة",
};
