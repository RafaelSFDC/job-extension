/**
 * Gate for the content script's learning loop.
 *
 * Learning stores whatever the candidate typed, so it must only run on pages
 * that are really job applications. A known ATS is enough. On a generic page
 * the form must look like an application AND the candidate must have engaged
 * with the widget or uploaded a resume there, otherwise profile, checkout or
 * newsletter pages would be learned from.
 */
export type LearningContext = {
  ats: string;
  applicationRelevantFields: number;
  widgetEngaged: boolean;
  hasResumeUpload: boolean;
};

export const MIN_APPLICATION_FIELDS = 2;

export function shouldLearnFromPage({
  ats,
  applicationRelevantFields,
  widgetEngaged,
  hasResumeUpload,
}: LearningContext): boolean {
  if (ats !== "generic") return true;
  if (applicationRelevantFields < MIN_APPLICATION_FIELDS) return false;
  return widgetEngaged || hasResumeUpload;
}
