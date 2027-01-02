/**
 * How the API server names milo's `deny-unapproved-user` policy when the policy
 * refuses a write. The policy sets no reason, so the refusal is a 422 and its
 * text is the only thing that tells it apart from other policies.
 */
const UNAPPROVED_USER_POLICY = "ValidatingAdmissionPolicy 'deny-unapproved-user' ";

/** Shown in place of the policy's own text. */
export const UNAPPROVED_USER_MESSAGE =
  "Your account isn't approved yet, so this change wasn't made. If you just signed up, wait a few minutes and try again.";

/**
 * Does this raw 422 body say the policy refused the write?
 *
 * Reads the cause, whose message the API server writes, rather than searching
 * the body, which can quote what the user typed.
 */
export function isUnapprovedUserDenial(body: string): boolean {
  try {
    const status = JSON.parse(body) as {
      details?: { causes?: Array<{ message?: string }> };
    } | null;
    return (status?.details?.causes ?? []).some((cause) =>
      cause.message?.startsWith(UNAPPROVED_USER_POLICY)
    );
  } catch {
    return false;
  }
}

/** The same refusal, from the message of a K8s Status: `<resource> is forbidden: <policy text>`. */
export function isUnapprovedUserMessage(message: string): boolean {
  return message.includes(`forbidden: ${UNAPPROVED_USER_POLICY}`);
}
