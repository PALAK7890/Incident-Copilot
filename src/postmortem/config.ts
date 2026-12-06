export function validDailyLimit(value: string) {
  return /^\d+$/.test(value) && Number.isSafeInteger(Number(value));
}
export function postmortemLimit(env = process.env) {
  const value = env.PM_DAILY_LIMIT;
  return value !== undefined && validDailyLimit(value) ? Number(value) : 20;
}
export const issuesWarning = 'GITHUB_ISSUES_TOKEN is unset. GitHub issue creation is disabled.';
