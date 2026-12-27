/** The fix for a system that ferrum does not support, or null. */
export function systemProblem(platform: NodeJS.Platform): string | null {
  if (platform === "darwin" || platform === "linux") return null;
  return `Use macOS or Linux. ferrum works only on macOS and Linux, and this system is ${platform}.`;
}
