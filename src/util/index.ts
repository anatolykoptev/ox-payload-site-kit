/** Non-empty trimmed string, or null. Keeps `??` fallbacks from firing on ''. */
export const orNull = (value?: string | null): string | null => value?.trim() || null

/**
 * A CMS array row counts only when every listed text field is non-blank: Payload's `required`
 * accepts a string of spaces, which would render an empty element.
 */
export const nonBlank = <T>(rows: readonly T[] | null | undefined, text: (row: T) => (null | string | undefined)[]): T[] =>
  (rows ?? []).filter((row) => text(row).every(orNull))
