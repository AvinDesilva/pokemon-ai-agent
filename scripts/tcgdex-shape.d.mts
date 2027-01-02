// Types for the parts of tcgdex-shape.mjs (a plain build script) that the tests import. The script works on raw TCGdex
// JSON, so the card shapes stay loose.
/* eslint-disable @typescript-eslint/no-explicit-any */
export declare const TYPE: Record<string, string>;
export declare function text(s: unknown): string | undefined;
export declare const cardKey: (setId: string, localId: string | number) => string;
export declare function prizeValue(c: any): number;
export declare function toCompact(c: any): any;
export declare function legacyKey(id: string): any;
export declare function gaps(o: any): any;
export declare function buildDb(sets: any[], opts?: { fixes?: Record<string, any>; fallback?: any; source?: string }): any;
export declare const contentKey: (c: any) => string;
export declare const ordered: (o: any) => any;
