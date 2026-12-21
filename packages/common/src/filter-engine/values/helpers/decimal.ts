export const unsignedDecimal = String.raw`(?:\d+(?:\.\d*)?|\.\d+)`;
export const signedDecimal = `[+-]?${unsignedDecimal}`;
