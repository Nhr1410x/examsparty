import { api } from "./api";
import type { Attempt } from "./types";

// Only release fullscreen if this attempt requested it.
let fullscreenRequest: Promise<boolean> | undefined;

export function enterAttemptFullscreen() {
  if (
    document.fullscreenElement ||
    !document.documentElement.requestFullscreen ||
    document.fullscreenEnabled === false
  )
    return;
  // The browser needs the original click, before any API calls have been awaited.
  fullscreenRequest = requestFullscreen();
}

async function requestFullscreen() {
  try {
    await document.documentElement.requestFullscreen();
    return true;
  } catch {
    // The focused layout also works when the browser denies fullscreen.
    return false;
  }
}

export async function leaveAttemptFullscreen() {
  if (!fullscreenRequest) return;
  const request = fullscreenRequest;
  fullscreenRequest = undefined;
  const entered = await request;
  if (entered && document.fullscreenElement === document.documentElement) {
    await document.exitFullscreen().catch(() => {});
  }
}

export async function startAttempt(
  examId: string | Promise<string>,
  mode: Attempt["mode"],
) {
  enterAttemptFullscreen();
  try {
    return await api<Attempt>("/attempts", "POST", {
      exam_id: await examId,
      mode,
    });
  } catch (error) {
    void leaveAttemptFullscreen();
    throw error;
  }
}
