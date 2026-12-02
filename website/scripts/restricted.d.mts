export const RESTRICTED_DIRS: string[];
export const RESTRICTED_FILE: RegExp;
export const RESTRICTED_NAME: RegExp;
export function isRestricted(relPath: string, allowed?: Set<string> | number): boolean;
export function isAllowedParent(relPath: string, allowed?: Set<string> | number): boolean;
export function isRestrictedDir(relPath: string): boolean;
export const FORBIDDEN_TEXT: { re: RegExp; why: string }[];
