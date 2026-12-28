export interface CheckResult {
  name: string;
  ok: boolean;
  fix?: string;
}

export function check(name: string, ok: boolean, fix: string): CheckResult {
  return ok ? { name, ok } : { name, ok, fix };
}

/** Whether a version such as "22.13.0" is `minimum` or later. */
export function atLeast(version: string, minimum: readonly [number, number]): boolean {
  const [major = 0, minor = 0] = version.split(".").map(Number);
  return major > minimum[0] || (major === minimum[0] && minor >= minimum[1]);
}
