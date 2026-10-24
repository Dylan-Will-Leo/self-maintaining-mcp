export const errorReason = (error: unknown): string => (error instanceof Error && error.message !== '' ? error.message : String(error));
