/** Strict JSON field readers shared by the candidate and evidence validators. */
export function fieldReaders(scope: string) {
  const fail = (message: string): never => {
    throw new Error(`${scope}: ${message}`);
  };
  const record = (value: unknown, label: string): Record<string, unknown> => {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      fail(`${label} must be an object`);
    return value as Record<string, unknown>;
  };
  const exactKeys = (
    value: Record<string, unknown>,
    label: string,
    required: readonly string[],
    optional: readonly string[] = [],
  ): void => {
    for (const key of Object.keys(value))
      if (!required.includes(key) && !optional.includes(key))
        fail(`${label} has unknown field ${key}`);
    for (const key of required) if (!Object.hasOwn(value, key)) fail(`${label} is missing ${key}`);
  };
  const integer = (
    value: unknown,
    label: string,
    min = 0,
    max = Number.MAX_SAFE_INTEGER,
  ): number => {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
      fail(`${label} is outside its integer range`);
    return value as number;
  };
  return {fail, record, exactKeys, integer};
}
