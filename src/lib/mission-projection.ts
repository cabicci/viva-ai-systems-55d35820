import { PATHS } from "./curriculum-data";
import type { LessonContent, MissionBlock } from "./lesson-catalog";
export type MissionStatus = "not-started" | "in-progress" | "completed";

export interface MissionRecord {
  /** stable derived id — `${lessonId}::mission` */
  missionId: string;
  lessonId: string;
  lessonTitle: string;
  moduleTitle: string;
  missionTitle: string;
  missionDescription: string;
  /** parsed bullet/numbered steps if the mission text contains them */
  missionSteps: string[];
  /** runtime default — mission completion is not persisted yet */
  status: MissionStatus;
}

const MODULE_INDEX: Record<string, string> = (() => {
  const out: Record<string, string> = {};
  for (const p of PATHS) {
    for (const m of p.modules) {
      for (const l of m.lessons) {
        if (!out[l.id]) out[l.id] = m.title;
      }
    }
  }
  return out;
})();

function extractSteps(mission: MissionBlock): string[] {
  const candidates = [mission.intro, mission.prompt, mission.outro].filter(Boolean) as string[];

  for (const text of candidates) {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const bulletLines = lines.filter((l) => /^(?:[-*•·◦]|▪\uFE0F?|\d+[.)-])\s+/.test(l));
    if (bulletLines.length >= 2) {
      return bulletLines.map((l) => l.replace(/^(?:[-*•·◦]|▪\uFE0F?|\d+[.)-])\s+/, "").trim());
    }
  }
  return [];
}

function buildMission(l: LessonContent): MissionRecord | null {
  if (!l.mission) return null;
  const m = l.mission;
  const description = [m.intro, m.prompt, m.outro].filter(Boolean).join("\n\n").trim();
  return {
    missionId: `${l.id}::mission`,
    lessonId: l.id,
    lessonTitle: l.title,
    moduleTitle: MODULE_INDEX[l.id] ?? l.stage,
    missionTitle: m.title?.trim() || `مهمة درس: ${l.title}`,
    missionDescription: description,
    missionSteps: extractSteps(m),
    status: "not-started",
  };
}

export function getMissionsFromLessons(lessons: readonly LessonContent[]): MissionRecord[] {
  const out: MissionRecord[] = [];
  for (const l of lessons) {
    const r = buildMission(l);
    if (r) out.push(r);
  }
  return out;
}
