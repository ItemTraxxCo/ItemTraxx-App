export class PasswordSignInRateLimitError extends Error {
  constructor() {
    super("Too many sign-in attempts. Please wait a moment and try again.");
    this.name = "PasswordSignInRateLimitError";
  }
}

export const passwordSignInError = (error: { status: number; message?: string }, fallback: string) => {
  // The edge may report a temporary sign-in lock as 423 or a rate limit as 429.
  if (error.status === 423 || error.status === 429) {
    return new PasswordSignInRateLimitError();
  }
  return new Error(error.message || fallback);
};
