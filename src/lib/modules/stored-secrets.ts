/**
 * Combining a submitted form with stored credentials.
 *
 * A form never receives stored secrets, so an omitted one means "keep it". That
 * is only safe while the secret still goes to the same place.
 */

interface CredentialField {
  name: string;
  label: string;
  secret?: boolean;
}

export type MergeResult =
  | { ok: true; credentials: Record<string, unknown> }
  | { ok: false; errors: Record<string, string> };

const present = (value: unknown) => value !== undefined && value !== null && value !== "";

export function mergeCredentials(input: {
  fields: readonly CredentialField[];
  stored: Record<string, unknown>;
  submitted: Record<string, unknown> | undefined;
  /** The secrets would go to a different address than before. */
  redirected: boolean;
}): MergeResult {
  const { fields, stored, submitted = {}, redirected } = input;
  if (redirected) {
    const errors: Record<string, string> = {};
    for (const field of fields) {
      if (field.secret && present(stored[field.name]) && !(field.name in submitted)) {
        errors[field.name] = `${field.label}: enter it again, because the address changed.`;
      }
    }
    if (Object.keys(errors).length > 0) return { ok: false, errors };
  }
  return { ok: true, credentials: { ...stored, ...submitted } };
}
